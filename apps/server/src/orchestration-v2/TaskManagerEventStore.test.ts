import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import { NodeId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as TaskManagerEventStore from "./TaskManagerEventStore.ts";

const layerTest = TaskManagerEventStore.layer.pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provide(NodeCrypto.layer),
);
const layer = it.layer(layerTest);

layer("TaskManagerEventStore", (it) => {
  it.effect(
    "deduplicates by idempotencyKey, coalesces rapid progress ticks without triggering manager turns, and replays missed events after reconnect",
    () =>
      Effect.gen(function* () {
        const store = yield* TaskManagerEventStore.TaskManagerEventStore;
        const managerThreadId = ThreadId.make("thread:mgr-store-1");
        const childThreadId = ThreadId.make("thread:worker-store-1");
        const taskId = NodeId.make("task:store-1");

        const dispatched = yield* store.append({
          idempotencyKey: "dispatched:task:store-1",
          managerThreadId,
          taskId,
          childThreadId,
          type: "task.dispatched",
          summary: "Build Android bundle",
          occurredAt: "2026-12-09T02:00:00.000Z",
        });
        assert.isFalse(dispatched.deduplicated);
        assert.isFalse(dispatched.coalesced);

        // Duplicate dispatch event with same idempotencyKey is ignored cleanly.
        const duplicate = yield* store.append({
          idempotencyKey: "dispatched:task:store-1",
          managerThreadId,
          taskId,
          childThreadId,
          type: "task.dispatched",
          summary: "Build Android bundle",
          occurredAt: "2026-12-09T02:00:00.500Z",
        });
        assert.isTrue(duplicate.deduplicated);
        assert.equal(duplicate.event.sequence, dispatched.event.sequence);

        // Rapid progress ticks within coalesce window merge into one row and never trigger a manager LLM turn.
        const p1 = yield* store.append({
          idempotencyKey: "progress:store-1:1",
          managerThreadId,
          taskId,
          childThreadId,
          type: "task.progress",
          triggersManagerTurn: true, // store must force false for progress events
          summary: "Step 1/4",
          progressPercent: 25,
          progressLabel: "Step 1/4",
          occurredAt: "2026-12-09T02:00:01.000Z",
          coalesceWindowMs: 2_000,
        });
        assert.isFalse(p1.event.triggersManagerTurn);
        assert.equal(p1.event.coalescedCount, 1);

        const p2 = yield* store.append({
          idempotencyKey: "progress:store-1:2",
          managerThreadId,
          taskId,
          childThreadId,
          type: "task.progress",
          summary: "Step 2/4",
          progressPercent: 50,
          progressLabel: "Step 2/4",
          occurredAt: "2026-12-09T02:00:01.800Z",
          coalesceWindowMs: 2_000,
        });
        assert.isTrue(p2.coalesced);
        assert.equal(p2.event.sequence, p1.event.sequence);
        assert.equal(p2.event.coalescedCount, 2);
        assert.equal(p2.event.progressPercent, 50);
        assert.isFalse(p2.event.triggersManagerTurn);

        // Replaying the coalesced key still deduplicates instead of creating a new row.
        const p2Replay = yield* store.append({
          idempotencyKey: "progress:store-1:2",
          managerThreadId,
          taskId,
          childThreadId,
          type: "task.progress",
          summary: "Step 2/4",
          occurredAt: "2026-12-09T02:00:05.000Z",
        });
        assert.isTrue(p2Replay.deduplicated);
        assert.equal(p2Replay.event.sequence, p1.event.sequence);

        // Important question & completion events remain visible and unacknowledged until acknowledged.
        const question = yield* store.append({
          idempotencyKey: "question:store-1:req-1",
          managerThreadId,
          taskId,
          childThreadId,
          type: "task.question",
          summary: "Confirm target branch?",
          requestId: RuntimeRequestId.make("req-1"),
          occurredAt: "2026-12-09T02:00:03.000Z",
        });
        const completed = yield* store.append({
          idempotencyKey: "terminal:store-1:completed",
          managerThreadId,
          taskId,
          childThreadId,
          type: "task.completed",
          triggersManagerTurn: true,
          summary: "Build finished",
          occurredAt: "2026-12-09T02:00:04.000Z",
        });

        const unreadBefore = yield* store.unreadCountByTask(managerThreadId);
        assert.equal(unreadBefore.get(taskId), 2);

        // Replay after sequence of dispatched returns coalesced progress + question + completed in order.
        const replayed = yield* store.listAfter({
          managerThreadId,
          afterSequence: dispatched.event.sequence,
        });
        assert.deepEqual(
          replayed.map((e) => e.sequence),
          [p1.event.sequence, question.event.sequence, completed.event.sequence],
        );

        const acked = yield* store.acknowledge({ managerThreadId, taskId });
        assert.isAbove(acked, 0);
        const unreadAfter = yield* store.unreadCountByTask(managerThreadId);
        assert.equal(unreadAfter.get(taskId), undefined);
      }),
  );
});
