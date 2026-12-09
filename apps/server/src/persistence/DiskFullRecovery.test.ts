// @effect-diagnostics-next-line nodeBuiltinImport:off -- test sets deterministic file mtimes
import * as NodeFS from "node:fs";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { CALM_HOST_PRESSURE, NodeId, ThreadId, type HostPressure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import { createPendingAttachmentId } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as TaskManagerEventStore from "../orchestration-v2/TaskManagerEventStore.ts";
import * as HostResources from "../resourceTelemetry/HostResources.ts";
import * as DiskFullRecovery from "./DiskFullRecovery.ts";
import * as SqlitePersistence from "./Sqlite.ts";

function setFileAgeMs(filePath: string, nowMs: number, ageMs: number): void {
  const mtimeSec = (nowMs - ageMs) / 1_000;
  NodeFS.utimesSync(filePath, mtimeSec, mtimeSec);
}

it.effect(
  "classifies ENOSPC, EDQUOT, and SQLITE_FULL across nested error causes while ignoring unrelated errors",
  () =>
    Effect.sync(() => {
      assert.isTrue(DiskFullRecovery.isDiskFullError({ code: "ENOSPC" }));
      assert.isTrue(DiskFullRecovery.isDiskFullError({ code: "EDQUOT" }));
      assert.isTrue(DiskFullRecovery.isDiskFullError({ errcode: 13 }));
      assert.isTrue(DiskFullRecovery.isDiskFullError({ errcode: 13 | (2 << 8) }));
      assert.isTrue(
        DiskFullRecovery.isDiskFullError({
          message: "Failed to write event",
          cause: { reason: new Error("SQLITE_FULL: database or disk is full") },
        }),
      );
      assert.isTrue(
        DiskFullRecovery.isDiskFullError(new Error("write failed: no space left on device")),
      );
      assert.isFalse(DiskFullRecovery.isDiskFullError({ code: "ENOENT", message: "not found" }));
      assert.isFalse(DiskFullRecovery.isDiskFullError({ errcode: 5, message: "SQLITE_BUSY" }));
      assert.isFalse(DiskFullRecovery.isDiskFullError(null));
    }),
);

it.effect(
  "reclaims temp/cache/rotated logs, prunes task_manager_events, checkpoints SQLite WAL, preserves protected files, and respects cooldown",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempRoot = yield* fs.makeTempDirectoryScoped({ prefix: "t3-disk-recovery-" });
        const pressureRef = yield* Ref.make<HostPressure>({
          ...CALM_HOST_PRESSURE,
          disk: "none",
        });

        const hostResourcesLayer = Layer.mock(HostResources.HostResources)({
          readPressure: Ref.get(pressureRef),
          pressure: Stream.empty,
        });

        const configLayer = ServerConfig.layerTest(tempRoot, tempRoot);
        const dbLayer = SqlitePersistence.layerConfig.pipe(Layer.provide(configLayer));
        const taskEventStoreLayer = TaskManagerEventStore.layer.pipe(
          Layer.provideMerge(dbLayer),
          Layer.provide(NodeCrypto.layer),
        );
        const testLayer = DiskFullRecovery.layer.pipe(
          Layer.provideMerge(configLayer),
          Layer.provideMerge(taskEventStoreLayer),
          Layer.provideMerge(hostResourcesLayer),
        );

        yield* Effect.gen(function* () {
          const config = yield* ServerConfig.ServerConfig;
          const eventStore = yield* TaskManagerEventStore.TaskManagerEventStore;
          const recovery = yield* DiskFullRecovery.DiskFullRecovery;
          const nowMs = Date.parse("2026-12-09T10:00:00.000Z");

          // Ensure target directories exist.
          for (const dir of [
            config.attachmentsDir,
            config.browserArtifactsDir,
            config.worktreeCheckoutCacheDir,
            config.providerStatusCacheDir,
            config.logsDir,
            config.providerLogsDir,
            config.terminalLogsDir,
          ]) {
            yield* fs.makeDirectory(dir, { recursive: true });
          }

          // Reclaimable files:
          const stalePartialPath = path.join(config.attachmentsDir, "upload-stale.part");
          const stalePendingPath = path.join(
            config.attachmentsDir,
            `${createPendingAttachmentId(".png")}.png`,
          );
          const staleCachePath = path.join(config.browserArtifactsDir, "trace-old.zip");
          const rotatedLogPath = path.join(config.logsDir, "server.ndjson.1");
          const oldTerminalLogPath = path.join(config.terminalLogsDir, "term-old.log");

          // Protected / fresh files that MUST survive:
          const recentPendingPath = path.join(
            config.attachmentsDir,
            `${createPendingAttachmentId(".png")}.png`,
          );
          const committedAttachmentPath = path.join(config.attachmentsDir, "thread1-keep.png");
          const activeTracePath = config.serverTracePath;

          yield* fs.writeFileString(stalePartialPath, "x".repeat(4096));
          yield* fs.writeFileString(stalePendingPath, "y".repeat(2048));
          yield* fs.writeFileString(staleCachePath, "z".repeat(8192));
          yield* fs.writeFileString(rotatedLogPath, "r".repeat(1024));
          yield* fs.writeFileString(oldTerminalLogPath, "t".repeat(1536));
          yield* fs.writeFileString(recentPendingPath, "fresh-pending");
          yield* fs.writeFileString(committedAttachmentPath, "committed-image");
          yield* fs.writeFileString(activeTracePath, "active-trace");

          setFileAgeMs(stalePartialPath, nowMs, 20 * 60 * 1_000);
          setFileAgeMs(stalePendingPath, nowMs, 60 * 60 * 1_000);
          setFileAgeMs(staleCachePath, nowMs, 30 * 60 * 1_000);
          setFileAgeMs(oldTerminalLogPath, nowMs, 3 * 60 * 60 * 1_000);
          setFileAgeMs(recentPendingPath, nowMs, 30 * 1_000);

          // Seed old acknowledged task event + recent event so recovery prunes the old one.
          const managerThreadId = ThreadId.make("thread:mgr-disk-1");
          const taskId = NodeId.make("task:disk-1");
          const oldEvent = yield* eventStore.append({
            idempotencyKey: "disk:old-1",
            managerThreadId,
            taskId,
            type: "task.dispatched",
            summary: "Old task",
            occurredAt: "2026-12-01T00:00:00.000Z",
          });
          const recentEvent = yield* eventStore.append({
            idempotencyKey: "disk:recent-1",
            managerThreadId,
            taskId,
            type: "task.progress",
            summary: "Recent progress",
            occurredAt: "2026-12-09T09:59:00.000Z",
            coalesceWindowMs: 0,
          });

          // Non-disk error must not trigger recovery.
          const ignored = yield* recovery.recoverIfDiskFull(new Error("ENOENT: file missing"));
          assert.isNull(ignored);

          // Calm disk pressure must not trigger recovery.
          assert.isNull(yield* recovery.checkDiskSpaceAndRecover());

          // SQLITE_FULL triggers full emergency recovery.
          const report = yield* recovery.recover({
            triggeredBy: "disk_full_error",
            reason: "SQLITE_FULL",
            nowMs,
          });
          assert.isFalse(report.skippedByCooldown);
          assert.equal(report.triggeredBy, "disk_full_error");
          assert.isAtLeast(report.deletedFiles, 5);
          assert.isAtLeast(report.reclaimedBytes, 4096 + 2048 + 8192 + 1024 + 1536);
          assert.equal(report.prunedTaskEvents, 1);
          assert.equal(report.prunedTaskEventKeys, 1);
          assert.isTrue(report.walCheckpointed);

          // Verify reclaimable files were deleted and protected/fresh files survived.
          assert.isFalse(yield* fs.exists(stalePartialPath));
          assert.isFalse(yield* fs.exists(stalePendingPath));
          assert.isFalse(yield* fs.exists(staleCachePath));
          assert.isFalse(yield* fs.exists(rotatedLogPath));
          assert.isFalse(yield* fs.exists(oldTerminalLogPath));

          assert.isTrue(yield* fs.exists(recentPendingPath));
          assert.isTrue(yield* fs.exists(committedAttachmentPath));
          assert.isTrue(yield* fs.exists(activeTracePath));
          assert.isTrue(yield* fs.exists(config.dbPath));

          // Verify old task event was pruned and recent event remained.
          const kept = yield* eventStore.listAfter({ managerThreadId, afterSequence: 0 });
          assert.deepEqual(
            kept.map((event) => event.sequence),
            [recentEvent.event.sequence],
          );
          assert.notEqual(oldEvent.event.sequence, recentEvent.event.sequence);

          // Immediate repeat within cooldown is skipped cleanly.
          const throttled = yield* recovery.recover({
            triggeredBy: "disk_full_error",
            nowMs: nowMs + 10_000,
          });
          assert.isTrue(throttled.skippedByCooldown);

          // Severe host disk pressure triggers recovery once cooldown elapses.
          const severePressure: HostPressure = { ...CALM_HOST_PRESSURE, disk: "severe" };
          yield* Ref.set(pressureRef, severePressure);
          const forced = yield* recovery.checkDiskSpaceAndRecover();
          assert.isNotNull(forced);
          assert.isTrue(forced.skippedByCooldown);
          const recovered = yield* recovery.recover({
            triggeredBy: "low_disk_space",
            nowMs: nowMs + DiskFullRecovery.DEFAULT_DISK_FULL_RECOVERY_COOLDOWN_MS + 1,
          });
          assert.isFalse(recovered.skippedByCooldown);
          assert.isTrue(recovered.walCheckpointed);
        }).pipe(Effect.provide(testLayer));
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
);
