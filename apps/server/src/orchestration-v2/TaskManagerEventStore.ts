import {
  type IsoDateTime,
  NodeId,
  RuntimeRequestId,
  type TaskManagerEvent,
  type TaskManagerEventType,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

export const DEFAULT_PROGRESS_COALESCE_WINDOW_MS = 1_500;
export const DEFAULT_TASK_EVENT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1_000;
export const DEFAULT_TASK_EVENT_MAX_ROWS = 5_000;
export const EMERGENCY_TASK_EVENT_MAX_AGE_MS = 24 * 60 * 60 * 1_000;
export const EMERGENCY_TASK_EVENT_MAX_ROWS = 1_000;

export const IMPORTANT_TASK_EVENT_TYPES: ReadonlySet<TaskManagerEventType> = new Set([
  "task.question",
  "task.approval_required",
  "task.completed",
  "task.failed",
  "task.cancelled",
  "task.interrupted",
]);

export class TaskManagerEventStoreError extends Schema.TaggedError<TaskManagerEventStoreError>()(
  "TaskManagerEventStoreError",
  {
    operation: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `TaskManagerEventStore ${this.operation} failed.`;
  }
}

export interface AppendTaskManagerEventInput {
  readonly idempotencyKey: string;
  readonly managerThreadId: ThreadId;
  readonly taskId: NodeId;
  readonly childThreadId?: ThreadId | null;
  readonly type: TaskManagerEventType;
  /** Progress events ALWAYS force triggersManagerTurn=false. */
  readonly triggersManagerTurn?: boolean;
  readonly summary?: string | null;
  readonly progressPercent?: number | null;
  readonly progressLabel?: string | null;
  readonly requestId?: RuntimeRequestId | null;
  readonly occurredAt?: IsoDateTime;
  readonly coalesceWindowMs?: number;
}

export interface AppendTaskManagerEventResult {
  readonly event: TaskManagerEvent;
  readonly deduplicated: boolean;
  readonly coalesced: boolean;
}

export interface PruneTaskManagerEventsInput {
  readonly maxAgeMs?: number;
  readonly maxRows?: number;
  /** When true (e.g., emergency disk-full recovery), also age-prune unacknowledged events past maxAgeMs. */
  readonly includeUnacknowledged?: boolean;
  readonly nowMs?: number;
}

export interface PruneTaskManagerEventsResult {
  readonly deletedEvents: number;
  readonly deletedKeys: number;
  readonly remainingEvents: number;
}

export interface TaskManagerEventStoreShape {
  readonly append: (
    input: AppendTaskManagerEventInput,
  ) => Effect.Effect<AppendTaskManagerEventResult, TaskManagerEventStoreError>;
  readonly listAfter: (input: {
    readonly managerThreadId: ThreadId;
    readonly afterSequence: number;
    readonly limit?: number;
  }) => Effect.Effect<ReadonlyArray<TaskManagerEvent>, TaskManagerEventStoreError>;
  readonly latestSequence: (
    managerThreadId: ThreadId,
  ) => Effect.Effect<number, TaskManagerEventStoreError>;
  readonly unreadCountByTask: (
    managerThreadId: ThreadId,
  ) => Effect.Effect<ReadonlyMap<NodeId, number>, TaskManagerEventStoreError>;
  readonly acknowledge: (input: {
    readonly managerThreadId: ThreadId;
    readonly taskId?: NodeId;
    readonly upToSequence?: number;
  }) => Effect.Effect<number, TaskManagerEventStoreError>;
  readonly pruneRetention: (
    input?: PruneTaskManagerEventsInput,
  ) => Effect.Effect<PruneTaskManagerEventsResult, TaskManagerEventStoreError>;
  readonly subscribeLive: (managerThreadId: ThreadId) => Stream.Stream<TaskManagerEvent>;
}

export class TaskManagerEventStore extends Context.Service<
  TaskManagerEventStore,
  TaskManagerEventStoreShape
>()("t3/orchestration-v2/TaskManagerEventStore") {}

interface EventRow {
  readonly sequence: number;
  readonly event_id: string;
  readonly idempotency_key: string;
  readonly manager_thread_id: string;
  readonly task_id: string;
  readonly child_thread_id: string | null;
  readonly event_type: string;
  readonly coalesced_count: number;
  readonly triggers_manager_turn: number;
  readonly summary: string | null;
  readonly progress_percent: number | null;
  readonly progress_label: string | null;
  readonly request_id: string | null;
  readonly occurred_at: string;
  readonly acknowledged_at: string | null;
}

function rowToEvent(row: EventRow): TaskManagerEvent {
  return {
    sequence: row.sequence,
    eventId: row.event_id,
    idempotencyKey: row.idempotency_key,
    managerThreadId: ThreadId.make(row.manager_thread_id),
    taskId: NodeId.make(row.task_id),
    childThreadId: row.child_thread_id === null ? null : ThreadId.make(row.child_thread_id),
    type: row.event_type as TaskManagerEventType,
    coalescedCount: row.coalesced_count,
    triggersManagerTurn: row.triggers_manager_turn === 1,
    summary: row.summary,
    progressPercent: row.progress_percent,
    progressLabel: row.progress_label,
    requestId: row.request_id === null ? null : RuntimeRequestId.make(row.request_id),
    occurredAt: row.occurred_at,
    acknowledgedAt: row.acknowledged_at,
  };
}

function mapStoreError(operation: string) {
  return (cause: unknown) => new TaskManagerEventStoreError({ operation, cause });
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const writeMutex = yield* Semaphore.make(1);
  const livePubSub = yield* PubSub.sliding<TaskManagerEvent>(512);

  // Initialize durable inbox tables idempotently without perturbing schema migration heads.
  yield* sql`
    CREATE TABLE IF NOT EXISTS task_manager_events (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL UNIQUE,
      idempotency_key TEXT NOT NULL UNIQUE,
      manager_thread_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      child_thread_id TEXT,
      event_type TEXT NOT NULL,
      coalesced_count INTEGER NOT NULL DEFAULT 1,
      triggers_manager_turn INTEGER NOT NULL DEFAULT 0,
      summary TEXT,
      progress_percent REAL,
      progress_label TEXT,
      request_id TEXT,
      occurred_at TEXT NOT NULL,
      acknowledged_at TEXT
    )
  `.pipe(Effect.mapError(mapStoreError("init")));

  yield* sql`
    CREATE TABLE IF NOT EXISTS task_manager_event_keys (
      idempotency_key TEXT PRIMARY KEY,
      event_sequence INTEGER NOT NULL
    )
  `.pipe(Effect.mapError(mapStoreError("init-keys")));

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_task_manager_events_manager_seq
    ON task_manager_events (manager_thread_id, sequence)
  `.pipe(Effect.mapError(mapStoreError("init-index-manager")));

  yield* sql`
    CREATE INDEX IF NOT EXISTS idx_task_manager_events_task_type
    ON task_manager_events (manager_thread_id, task_id, event_type, sequence DESC)
  `.pipe(Effect.mapError(mapStoreError("init-index-task")));

  const readEventBySequence = (sequence: number) =>
    sql<EventRow>`
      SELECT * FROM task_manager_events WHERE sequence = ${sequence} LIMIT 1
    `.pipe(NodeSqliteClient.readOnly);

  const append: TaskManagerEventStoreShape["append"] = (input) =>
    writeMutex.withPermits(1)(
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        const occurredAt = input.occurredAt ?? DateTime.formatIso(now);
        const triggersManagerTurn =
          input.type === "task.progress" ? false : (input.triggersManagerTurn ?? false);
        const coalesceWindowMs = input.coalesceWindowMs ?? DEFAULT_PROGRESS_COALESCE_WINDOW_MS;

        // 1. Check idempotency key (handles both direct inserts and previously coalesced keys).
        const existingKeyRows = yield* sql<{ readonly event_sequence: number }>`
          SELECT event_sequence FROM task_manager_event_keys
          WHERE idempotency_key = ${input.idempotencyKey}
          LIMIT 1
        `.pipe(NodeSqliteClient.readOnly);
        if (existingKeyRows[0] !== undefined) {
          const rows = yield* readEventBySequence(existingKeyRows[0].event_sequence);
          if (rows[0] !== undefined) {
            return { event: rowToEvent(rows[0]), deduplicated: true, coalesced: false };
          }
        }

        const existingDirect = yield* sql<EventRow>`
          SELECT * FROM task_manager_events
          WHERE idempotency_key = ${input.idempotencyKey}
          LIMIT 1
        `.pipe(NodeSqliteClient.readOnly);
        if (existingDirect[0] !== undefined) {
          return { event: rowToEvent(existingDirect[0]), deduplicated: true, coalesced: false };
        }

        // 2. Progress coalescing: merge rapid progress ticks within coalesceWindowMs in-place.
        if (input.type === "task.progress" && coalesceWindowMs > 0) {
          const latestRows = yield* sql<EventRow>`
            SELECT * FROM task_manager_events
            WHERE manager_thread_id = ${input.managerThreadId}
              AND task_id = ${input.taskId}
            ORDER BY sequence DESC
            LIMIT 1
          `.pipe(NodeSqliteClient.readOnly);
          const latest = latestRows[0];
          if (
            latest !== undefined &&
            latest.event_type === "task.progress" &&
            latest.acknowledged_at === null
          ) {
            const latestMs = Date.parse(latest.occurred_at);
            const nextMs = Date.parse(occurredAt);
            if (
              !Number.isNaN(latestMs) &&
              !Number.isNaN(nextMs) &&
              nextMs >= latestMs &&
              nextMs - latestMs <= coalesceWindowMs
            ) {
              const nextSummary = input.summary ?? latest.summary;
              const nextPercent =
                input.progressPercent === undefined
                  ? latest.progress_percent
                  : input.progressPercent;
              const nextLabel = input.progressLabel ?? latest.progress_label;
              const nextCount = latest.coalesced_count + 1;
              yield* sql`
                UPDATE task_manager_events
                SET coalesced_count = ${nextCount},
                    summary = ${nextSummary},
                    progress_percent = ${nextPercent},
                    progress_label = ${nextLabel},
                    occurred_at = ${occurredAt}
                WHERE sequence = ${latest.sequence}
              `;
              yield* sql`
                INSERT OR IGNORE INTO task_manager_event_keys (idempotency_key, event_sequence)
                VALUES (${input.idempotencyKey}, ${latest.sequence})
              `;
              const updatedRows = yield* readEventBySequence(latest.sequence);
              const coalescedEvent = rowToEvent(updatedRows[0]!);
              yield* PubSub.publish(livePubSub, coalescedEvent);
              return { event: coalescedEvent, deduplicated: false, coalesced: true };
            }
          }
        }

        // 3. Insert durable event.
        const eventId = `task-event:${yield* random.uuidV4()}`;
        const inserted = yield* sql<EventRow>`
          INSERT INTO task_manager_events (
            event_id,
            idempotency_key,
            manager_thread_id,
            task_id,
            child_thread_id,
            event_type,
            coalesced_count,
            triggers_manager_turn,
            summary,
            progress_percent,
            progress_label,
            request_id,
            occurred_at,
            acknowledged_at
          ) VALUES (
            ${eventId},
            ${input.idempotencyKey},
            ${input.managerThreadId},
            ${input.taskId},
            ${input.childThreadId ?? null},
            ${input.type},
            1,
            ${triggersManagerTurn ? 1 : 0},
            ${input.summary ?? null},
            ${input.progressPercent ?? null},
            ${input.progressLabel ?? null},
            ${input.requestId ?? null},
            ${occurredAt},
            NULL
          )
          RETURNING *
        `;
        const row = inserted[0]!;
        yield* sql`
          INSERT OR IGNORE INTO task_manager_event_keys (idempotency_key, event_sequence)
          VALUES (${input.idempotencyKey}, ${row.sequence})
        `;
        const event = rowToEvent(row);
        yield* PubSub.publish(livePubSub, event);
        return { event, deduplicated: false, coalesced: false };
      }).pipe(Effect.mapError(mapStoreError("append"))),
    );

  const listAfter: TaskManagerEventStoreShape["listAfter"] = Effect.fn(
    "TaskManagerEventStore.listAfter",
  )(
    function* (input) {
      const limit = Math.max(1, Math.min(500, input.limit ?? 200));
      const rows = yield* sql<EventRow>`
        SELECT * FROM task_manager_events
        WHERE manager_thread_id = ${input.managerThreadId}
          AND sequence > ${input.afterSequence}
        ORDER BY sequence ASC
        LIMIT ${limit}
      `.pipe(NodeSqliteClient.readOnly);
      return rows.map(rowToEvent);
    },
    (effect) => effect.pipe(Effect.mapError(mapStoreError("listAfter"))),
  );

  const latestSequence: TaskManagerEventStoreShape["latestSequence"] = (managerThreadId) =>
    sql<{ readonly seq: number | null }>`
      SELECT MAX(sequence) AS seq FROM task_manager_events
      WHERE manager_thread_id = ${managerThreadId}
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.map((rows) => rows[0]?.seq ?? 0),
      Effect.mapError(mapStoreError("latestSequence")),
    );

  const unreadCountByTask: TaskManagerEventStoreShape["unreadCountByTask"] = (managerThreadId) =>
    sql<{ readonly task_id: string; readonly count: number }>`
      SELECT task_id, COUNT(*) AS count
      FROM task_manager_events
      WHERE manager_thread_id = ${managerThreadId}
        AND acknowledged_at IS NULL
        AND event_type IN (
          'task.question',
          'task.approval_required',
          'task.completed',
          'task.failed',
          'task.cancelled',
          'task.interrupted'
        )
      GROUP BY task_id
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.map((rows) => {
        const map = new Map<NodeId, number>();
        for (const row of rows) {
          map.set(NodeId.make(row.task_id), row.count);
        }
        return map;
      }),
      Effect.mapError(mapStoreError("unreadCountByTask")),
    );

  const acknowledge: TaskManagerEventStoreShape["acknowledge"] = (input) =>
    writeMutex.withPermits(1)(
      Effect.gen(function* () {
        const nowIso = DateTime.formatIso(yield* DateTime.now);
        const rows =
          input.taskId !== undefined && input.upToSequence !== undefined
            ? yield* sql<{ readonly sequence: number }>`
                UPDATE task_manager_events
                SET acknowledged_at = ${nowIso}
                WHERE manager_thread_id = ${input.managerThreadId}
                  AND task_id = ${input.taskId}
                  AND sequence <= ${input.upToSequence}
                  AND acknowledged_at IS NULL
                RETURNING sequence
              `
            : input.taskId !== undefined
              ? yield* sql<{ readonly sequence: number }>`
                  UPDATE task_manager_events
                  SET acknowledged_at = ${nowIso}
                  WHERE manager_thread_id = ${input.managerThreadId}
                    AND task_id = ${input.taskId}
                    AND acknowledged_at IS NULL
                  RETURNING sequence
                `
              : input.upToSequence !== undefined
                ? yield* sql<{ readonly sequence: number }>`
                    UPDATE task_manager_events
                    SET acknowledged_at = ${nowIso}
                    WHERE manager_thread_id = ${input.managerThreadId}
                      AND sequence <= ${input.upToSequence}
                      AND acknowledged_at IS NULL
                    RETURNING sequence
                  `
                : yield* sql<{ readonly sequence: number }>`
                    UPDATE task_manager_events
                    SET acknowledged_at = ${nowIso}
                    WHERE manager_thread_id = ${input.managerThreadId}
                      AND acknowledged_at IS NULL
                    RETURNING sequence
                  `;
        return rows.length;
      }).pipe(Effect.mapError(mapStoreError("acknowledge"))),
    );

  const pruneRetention: TaskManagerEventStoreShape["pruneRetention"] = (input) =>
    writeMutex.withPermits(1)(
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        const nowMs = input?.nowMs ?? DateTime.toEpochMillis(now);
        const maxAgeMs = Math.max(0, input?.maxAgeMs ?? DEFAULT_TASK_EVENT_MAX_AGE_MS);
        const maxRows = Math.max(0, Math.floor(input?.maxRows ?? DEFAULT_TASK_EVENT_MAX_ROWS));
        const includeUnacknowledged = input?.includeUnacknowledged ?? false;
        const cutoffIso = DateTime.formatIso(DateTime.makeUnsafe(Math.max(0, nowMs - maxAgeMs)));

        let deletedEvents = 0;

        if (maxAgeMs > 0) {
          const aged = includeUnacknowledged
            ? yield* sql<{ readonly sequence: number }>`
                DELETE FROM task_manager_events
                WHERE occurred_at < ${cutoffIso}
                RETURNING sequence
              `
            : yield* sql<{ readonly sequence: number }>`
                DELETE FROM task_manager_events
                WHERE occurred_at < ${cutoffIso}
                  AND (
                    acknowledged_at IS NOT NULL
                    OR event_type NOT IN (
                      'task.question',
                      'task.approval_required',
                      'task.completed',
                      'task.failed',
                      'task.cancelled',
                      'task.interrupted'
                    )
                  )
                RETURNING sequence
              `;
          deletedEvents += aged.length;
        }

        const countRows = yield* sql<{ readonly count: number }>`
          SELECT COUNT(*) AS count FROM task_manager_events
        `.pipe(NodeSqliteClient.readOnly);
        const currentCount = countRows[0]?.count ?? 0;

        if (currentCount > maxRows) {
          const overflow = currentCount - maxRows;
          // Prefer removing acknowledged and non-important events first, then oldest rows overall.
          const trimmed = yield* sql<{ readonly sequence: number }>`
            DELETE FROM task_manager_events
            WHERE sequence IN (
              SELECT sequence FROM task_manager_events
              ORDER BY
                CASE
                  WHEN acknowledged_at IS NULL AND event_type IN (
                    'task.question',
                    'task.approval_required',
                    'task.completed',
                    'task.failed',
                    'task.cancelled',
                    'task.interrupted'
                  ) THEN 1
                  ELSE 0
                END ASC,
                sequence ASC
              LIMIT ${overflow}
            )
            RETURNING sequence
          `;
          deletedEvents += trimmed.length;
        }

        const orphanedKeys = yield* sql<{ readonly idempotency_key: string }>`
          DELETE FROM task_manager_event_keys
          WHERE event_sequence NOT IN (SELECT sequence FROM task_manager_events)
          RETURNING idempotency_key
        `;

        const remainingRows = yield* sql<{ readonly count: number }>`
          SELECT COUNT(*) AS count FROM task_manager_events
        `.pipe(NodeSqliteClient.readOnly);

        return {
          deletedEvents,
          deletedKeys: orphanedKeys.length,
          remainingEvents: remainingRows[0]?.count ?? 0,
        };
      }).pipe(Effect.mapError(mapStoreError("pruneRetention"))),
    );

  const subscribeLive: TaskManagerEventStoreShape["subscribeLive"] = (managerThreadId) =>
    Stream.fromPubSub(livePubSub).pipe(
      Stream.filter((event) => event.managerThreadId === managerThreadId),
    );

  return TaskManagerEventStore.of({
    append,
    listAfter,
    latestSequence,
    unreadCountByTask,
    acknowledge,
    pruneRetention,
    subscribeLive,
  });
});

export const layer: Layer.Layer<
  TaskManagerEventStore,
  TaskManagerEventStoreError,
  SqlClient.SqlClient | SecureRandom.SecureRandom
> = Layer.effect(TaskManagerEventStore, make);
