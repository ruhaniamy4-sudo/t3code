// @effect-diagnostics-next-line nodeBuiltinImport:off -- Effect has no free-space query.
import * as NodeFSP from "node:fs/promises";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import {
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  parseThreadSegmentFromAttachmentId,
  sweepStalePendingAttachments,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as TaskManagerEventStore from "../orchestration-v2/TaskManagerEventStore.ts";
import * as HostResources from "../resourceTelemetry/HostResources.ts";
import { forkParked } from "../serverActivation.ts";

// SQLite primary result code for SQLITE_FULL (database or disk is full).
const SQLITE_FULL_PRIMARY_CODE = 13;

export const DEFAULT_DISK_FULL_RECOVERY_COOLDOWN_MS = 5 * 60 * 1_000;
export const EMERGENCY_PARTIAL_UPLOAD_MAX_AGE_MS = 5 * 60 * 1_000;
export const EMERGENCY_PENDING_ATTACHMENT_MAX_AGE_MS = 30 * 60 * 1_000;
export const EMERGENCY_CACHE_FILE_MAX_AGE_MS = 10 * 60 * 1_000;
export const EMERGENCY_LOG_FILE_MAX_AGE_MS = 60 * 60 * 1_000;

export type DiskFullRecoveryTrigger = "disk_full_error" | "low_disk_space" | "manual";

export interface DiskFullRecoveryReport {
  readonly triggeredBy: DiskFullRecoveryTrigger;
  readonly skippedByCooldown: boolean;
  readonly freeBytesBefore: number | null;
  readonly freeBytesAfter: number | null;
  readonly reclaimedBytes: number;
  readonly deletedFiles: number;
  readonly prunedTaskEvents: number;
  readonly prunedTaskEventKeys: number;
  readonly walCheckpointed: boolean;
  readonly walBusyFrames: number | null;
  readonly walLogFrames: number | null;
  readonly walCheckpointedFrames: number | null;
  readonly occurredAt: string;
}

export interface DiskFullRecoverInput {
  readonly triggeredBy?: DiskFullRecoveryTrigger;
  readonly force?: boolean;
  readonly reason?: string;
  readonly nowMs?: number;
  readonly cacheMaxAgeMs?: number;
  readonly logMaxAgeMs?: number;
}

export interface DiskFullRecoveryShape {
  readonly recover: (input?: DiskFullRecoverInput) => Effect.Effect<DiskFullRecoveryReport>;
  readonly recoverIfDiskFull: (
    error: unknown,
    context?: string,
  ) => Effect.Effect<DiskFullRecoveryReport | null>;
  readonly checkDiskSpaceAndRecover: () => Effect.Effect<DiskFullRecoveryReport | null>;
  readonly start: () => Effect.Effect<void, never, Scope.Scope>;
}

export class DiskFullRecovery extends Context.Service<DiskFullRecovery, DiskFullRecoveryShape>()(
  "t3/persistence/DiskFullRecovery",
) {}

const DISK_FULL_MESSAGE_PATTERN =
  /\b(?:ENOSPC|EDQUOT|SQLITE_FULL)\b|no space left on device|database or disk is full|disk quota exceeded/i;

/**
 * Detects ENOSPC, EDQUOT, or SQLITE_FULL anywhere in an error/cause chain.
 */
export function isDiskFullError(error: unknown): boolean {
  const queue: Array<unknown> = [error];
  const seen = new Set<unknown>();
  while (queue.length > 0) {
    const current = queue.shift();
    if (current === null || current === undefined) continue;
    if (typeof current === "string") {
      if (DISK_FULL_MESSAGE_PATTERN.test(current)) return true;
      continue;
    }
    if (!Predicate.isObject(current) || seen.has(current)) continue;
    seen.add(current);

    const record = current as Record<string, unknown>;
    if (record.code === "ENOSPC" || record.code === "EDQUOT" || record.code === "SQLITE_FULL") {
      return true;
    }
    if (
      typeof record.errcode === "number" &&
      (record.errcode & 0xff) === SQLITE_FULL_PRIMARY_CODE
    ) {
      return true;
    }
    if (typeof record.message === "string" && DISK_FULL_MESSAGE_PATTERN.test(record.message)) {
      return true;
    }
    if ("cause" in record) queue.push(record.cause);
    if ("reason" in record) queue.push(record.reason);
    if ("error" in record) queue.push(record.error);
    if (Array.isArray(record.errors)) {
      for (const nested of record.errors) {
        queue.push(nested);
      }
    }
  }
  return false;
}

async function readFreeDiskBytes(targetDir: string): Promise<number | null> {
  try {
    const stats = await NodeFSP.statfs(targetDir);
    const bytes = Number(stats.bavail) * Number(stats.bsize);
    return Number.isFinite(bytes) && bytes >= 0 ? bytes : null;
  } catch {
    return null;
  }
}

function isRotatedLogFileName(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return (
    lower.endsWith(".gz") ||
    lower.endsWith(".old") ||
    lower.endsWith(".bak") ||
    /\.(?:log|ndjson)\.\d+$/.test(lower) ||
    /\.(?:log|ndjson)\.[a-z0-9_-]+$/.test(lower)
  );
}

interface PruneCounters {
  reclaimedBytes: number;
  deletedFiles: number;
}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const hostResourcesOption = yield* Effect.serviceOption(HostResources.HostResources);
  const taskEventStoreOption = yield* Effect.serviceOption(
    TaskManagerEventStore.TaskManagerEventStore,
  );
  const recoveryMutex = yield* Semaphore.make(1);
  const lastRecoveryAtMsRef = yield* Ref.make<number | null>(null);

  const protectedFiles = new Set([
    path.resolve(config.dbPath),
    path.resolve(`${config.dbPath}-wal`),
    path.resolve(`${config.dbPath}-shm`),
    path.resolve(config.settingsPath),
    path.resolve(config.keybindingsConfigPath),
    path.resolve(config.serverTracePath),
    path.resolve(config.providerEventLogPath),
    path.resolve(config.serverRuntimeStatePath),
  ]);

  const pruneDirectoryFiles = Effect.fn("DiskFullRecovery.pruneDirectoryFiles")(function* (input: {
    readonly dirPath: string;
    readonly nowMs: number;
    readonly maxAgeMs: number;
    readonly predicate?: (fileName: string, fullPath: string) => boolean;
    readonly recursive?: boolean;
    readonly counters: PruneCounters;
  }) {
    const exists = yield* fs.exists(input.dirPath).pipe(Effect.orElseSucceed(() => false));
    if (!exists) return;

    const visit = Effect.fn("DiskFullRecovery.pruneDirectoryFiles.visit")(function* (
      currentDir: string,
    ): Effect.fn.Return<void> {
      const entries = yield* fs
        .readDirectory(currentDir)
        .pipe(Effect.orElseSucceed(() => [] as Array<string>));
      for (const entry of entries) {
        const fullPath = path.join(currentDir, entry);
        const resolved = path.resolve(fullPath);
        if (protectedFiles.has(resolved)) continue;

        const stat = yield* fs.stat(fullPath).pipe(Effect.orElseSucceed(() => null));
        if (stat === null) continue;

        if (stat.type === "Directory") {
          if (input.recursive === true) {
            yield* visit(fullPath);
            const remaining = yield* fs
              .readDirectory(fullPath)
              .pipe(Effect.orElseSucceed(() => [entry]));
            if (remaining.length === 0) {
              yield* fs.remove(fullPath, { recursive: false }).pipe(Effect.ignore);
            }
          }
          continue;
        }

        if (stat.type !== "File") continue;
        if (input.predicate !== undefined && !input.predicate(entry, resolved)) continue;

        const mtimeMs = Option.isSome(stat.mtime) ? stat.mtime.value.getTime() : 0;
        if (input.nowMs - mtimeMs < input.maxAgeMs) continue;

        const sizeBytes = Number(stat.size);
        const removed = yield* fs.remove(fullPath).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
        if (removed) {
          input.counters.deletedFiles += 1;
          if (Number.isFinite(sizeBytes) && sizeBytes > 0) {
            input.counters.reclaimedBytes += sizeBytes;
          }
        }
      }
    });

    yield* visit(input.dirPath);
  });

  const pruneEmergencyPendingAttachments = Effect.fn(
    "DiskFullRecovery.pruneEmergencyPendingAttachments",
  )(function* (nowMs: number, counters: PruneCounters) {
    // 1. Standard stale upload sweep first.
    const swept = sweepStalePendingAttachments({
      attachmentsDir: config.attachmentsDir,
      nowMs,
    });
    counters.deletedFiles += swept.deleted;

    // 2. Under emergency disk pressure, tighten age window for partial (.part) and pending-* files.
    const exists = yield* fs.exists(config.attachmentsDir).pipe(Effect.orElseSucceed(() => false));
    if (!exists) return;

    const entries = yield* fs
      .readDirectory(config.attachmentsDir)
      .pipe(Effect.orElseSucceed(() => [] as Array<string>));
    for (const entry of entries) {
      const isPartial = entry.endsWith(".part");
      const baseId = entry.replace(/\.[^.]+$/, "");
      const isPending =
        !isPartial &&
        parseThreadSegmentFromAttachmentId(baseId) === PENDING_ATTACHMENT_THREAD_SEGMENT;
      if (!isPartial && !isPending) continue;

      const fullPath = path.join(config.attachmentsDir, entry);
      const stat = yield* fs.stat(fullPath).pipe(Effect.orElseSucceed(() => null));
      if (stat === null || stat.type !== "File") continue;

      const mtimeMs = Option.isSome(stat.mtime) ? stat.mtime.value.getTime() : 0;
      const maxAgeMs = isPartial
        ? EMERGENCY_PARTIAL_UPLOAD_MAX_AGE_MS
        : EMERGENCY_PENDING_ATTACHMENT_MAX_AGE_MS;
      if (nowMs - mtimeMs < maxAgeMs) continue;

      const sizeBytes = Number(stat.size);
      const removed = yield* fs.remove(fullPath).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );
      if (removed) {
        counters.deletedFiles += 1;
        if (Number.isFinite(sizeBytes) && sizeBytes > 0) {
          counters.reclaimedBytes += sizeBytes;
        }
      }
    }
  });

  const runWalCheckpointTruncate = Effect.fn("DiskFullRecovery.runWalCheckpointTruncate")(
    function* () {
      const checkpoint = yield* sql<{
        readonly busy: number;
        readonly log: number;
        readonly checkpointed: number;
      }>`PRAGMA wal_checkpoint(TRUNCATE)`.pipe(
        Effect.map((rows) => rows[0] ?? null),
        Effect.catchCause(() => Effect.succeed(null)),
      );
      // Best-effort incremental vacuum if auto_vacuum=INCREMENTAL is active.
      yield* sql`PRAGMA incremental_vacuum(256)`.pipe(Effect.catchCause(() => Effect.void));
      return checkpoint;
    },
  );

  const recover: DiskFullRecoveryShape["recover"] = (input) =>
    recoveryMutex.withPermits(1)(
      Effect.gen(function* () {
        const triggeredBy = input?.triggeredBy ?? "manual";
        const nowMs = input?.nowMs ?? (yield* Clock.currentTimeMillis);
        const occurredAt = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
        const lastAtMs = yield* Ref.get(lastRecoveryAtMsRef);

        if (
          input?.force !== true &&
          lastAtMs !== null &&
          nowMs - lastAtMs < DEFAULT_DISK_FULL_RECOVERY_COOLDOWN_MS
        ) {
          return {
            triggeredBy,
            skippedByCooldown: true,
            freeBytesBefore: null,
            freeBytesAfter: null,
            reclaimedBytes: 0,
            deletedFiles: 0,
            prunedTaskEvents: 0,
            prunedTaskEventKeys: 0,
            walCheckpointed: false,
            walBusyFrames: null,
            walLogFrames: null,
            walCheckpointedFrames: null,
            occurredAt,
          } satisfies DiskFullRecoveryReport;
        }

        const freeBytesBefore = yield* Effect.promise(() => readFreeDiskBytes(config.stateDir));
        const counters: PruneCounters = { reclaimedBytes: 0, deletedFiles: 0 };
        const cacheMaxAgeMs = input?.cacheMaxAgeMs ?? EMERGENCY_CACHE_FILE_MAX_AGE_MS;
        const logMaxAgeMs = input?.logMaxAgeMs ?? EMERGENCY_LOG_FILE_MAX_AGE_MS;

        // 1. Reclaim partial/pending uploads.
        yield* pruneEmergencyPendingAttachments(nowMs, counters);

        // 2. Reclaim transient cache directories (never touching user workspaces or active DB).
        for (const cacheDir of [
          config.browserArtifactsDir,
          config.worktreeCheckoutCacheDir,
          config.providerStatusCacheDir,
        ]) {
          yield* pruneDirectoryFiles({
            dirPath: cacheDir,
            nowMs,
            maxAgeMs: cacheMaxAgeMs,
            recursive: true,
            counters,
          });
        }

        // 3. Reclaim rotated and stale log files while preserving active open logs.
        yield* pruneDirectoryFiles({
          dirPath: config.logsDir,
          nowMs,
          maxAgeMs: 0,
          predicate: (name) => isRotatedLogFileName(name),
          recursive: true,
          counters,
        });
        for (const logDir of [config.providerLogsDir, config.terminalLogsDir]) {
          yield* pruneDirectoryFiles({
            dirPath: logDir,
            nowMs,
            maxAgeMs: logMaxAgeMs,
            recursive: true,
            counters,
          });
        }

        // 4. Prune task_manager_events aggressively to free SQLite pages.
        let prunedTaskEvents = 0;
        let prunedTaskEventKeys = 0;
        if (Option.isSome(taskEventStoreOption)) {
          const pruned = yield* taskEventStoreOption.value
            .pruneRetention({
              maxAgeMs: TaskManagerEventStore.EMERGENCY_TASK_EVENT_MAX_AGE_MS,
              maxRows: TaskManagerEventStore.EMERGENCY_TASK_EVENT_MAX_ROWS,
              includeUnacknowledged: false,
              nowMs,
            })
            .pipe(Effect.catchCause(() => Effect.succeed(null)));
          if (pruned !== null) {
            prunedTaskEvents = pruned.deletedEvents;
            prunedTaskEventKeys = pruned.deletedKeys;
          }
        }

        // 5. Truncate SQLite WAL file and incrementally vacuum free pages.
        const wal = yield* runWalCheckpointTruncate();

        yield* Ref.set(lastRecoveryAtMsRef, nowMs);
        const freeBytesAfter = yield* Effect.promise(() => readFreeDiskBytes(config.stateDir));

        const report: DiskFullRecoveryReport = {
          triggeredBy,
          skippedByCooldown: false,
          freeBytesBefore,
          freeBytesAfter,
          reclaimedBytes: counters.reclaimedBytes,
          deletedFiles: counters.deletedFiles,
          prunedTaskEvents,
          prunedTaskEventKeys,
          walCheckpointed: wal !== null,
          walBusyFrames: wal?.busy ?? null,
          walLogFrames: wal?.log ?? null,
          walCheckpointedFrames: wal?.checkpointed ?? null,
          occurredAt,
        };

        yield* Effect.logWarning("Emergency disk-full recovery completed.", {
          triggeredBy,
          reason: input?.reason,
          reclaimedBytes: report.reclaimedBytes,
          deletedFiles: report.deletedFiles,
          prunedTaskEvents: report.prunedTaskEvents,
          walCheckpointed: report.walCheckpointed,
          freeBytesBefore: report.freeBytesBefore,
          freeBytesAfter: report.freeBytesAfter,
        });

        return report;
      }),
    );

  const recoverIfDiskFull: DiskFullRecoveryShape["recoverIfDiskFull"] = (error, context) =>
    isDiskFullError(error)
      ? recover({
          triggeredBy: "disk_full_error",
          ...(context === undefined ? {} : { reason: context }),
        })
      : Effect.succeed(null);

  const checkDiskSpaceAndRecover: DiskFullRecoveryShape["checkDiskSpaceAndRecover"] = Effect.fn(
    "DiskFullRecovery.checkDiskSpaceAndRecover",
  )(function* () {
    if (Option.isNone(hostResourcesOption)) return null;
    const pressure = yield* hostResourcesOption.value.readPressure.pipe(
      Effect.catchCause(() => Effect.succeed(null)),
    );
    if (pressure?.disk !== "severe") return null;
    return yield* recover({
      triggeredBy: "low_disk_space",
      reason: "host-pressure-severe-disk",
    });
  });

  const start: DiskFullRecoveryShape["start"] = Effect.fn("DiskFullRecovery.start")(function* () {
    if (Option.isNone(hostResourcesOption)) return;
    yield* forkParked(
      hostResourcesOption.value.pressure.pipe(
        Stream.filter((pressure) => pressure.disk === "severe"),
        Stream.runForEach(() =>
          recover({
            triggeredBy: "low_disk_space",
            reason: "host-pressure-severe-disk",
          }).pipe(Effect.asVoid),
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("DiskFullRecovery pressure watcher stopped.", { cause }),
        ),
      ),
    );
  });

  return DiskFullRecovery.of({
    recover,
    recoverIfDiskFull,
    checkDiskSpaceAndRecover,
    start,
  });
});

export const layer: Layer.Layer<
  DiskFullRecovery,
  never,
  ServerConfig.ServerConfig | FileSystem.FileSystem | Path.Path | SqlClient.SqlClient
> = Layer.effect(DiskFullRecovery, make);
