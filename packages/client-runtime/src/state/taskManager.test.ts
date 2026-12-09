import {
  NodeId,
  ProviderInstanceId,
  RuntimeRequestId,
  ThreadId,
  type TaskItem,
  type TaskManagerEvent,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  createInitialTaskManagerState,
  reduceTaskManagerState,
  selectFilteredTasks,
  selectSortedTasks,
  selectTaskCounts,
} from "./taskManager.ts";

const managerThreadId = ThreadId.make("thread:manager-1");
const childA = ThreadId.make("thread:worker-a");
const childB = ThreadId.make("thread:worker-b");
const taskA = NodeId.make("task:a");
const taskB = NodeId.make("task:b");
const taskC = NodeId.make("task:c");

function makeTask(overrides: Partial<TaskItem> & { readonly taskId: NodeId }): TaskItem {
  return {
    managerThreadId,
    childThreadId: childA,
    title: "Worker task",
    status: "running",
    progressPercent: null,
    progressLabel: null,
    latestActivity: null,
    summary: null,
    errorMessage: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    model: "gpt-5.4",
    executedModel: null,
    outputCount: 0,
    pendingQuestionCount: 0,
    pendingApprovalCount: 0,
    unreadCount: 0,
    startedAt: "2026-12-09T01:00:00.000Z",
    completedAt: null,
    updatedAt: "2026-12-09T01:00:00.000Z",
    stale: false,
    ...overrides,
  };
}

describe("TaskManager client-runtime state", () => {
  it("prioritizes needs_input, running, queued, failed, then completed tasks and preserves panel state", () => {
    let state = createInitialTaskManagerState(managerThreadId);
    state = reduceTaskManagerState(state, {
      type: "apply-snapshot",
      lastEventSequence: 4,
      updatedAt: "2026-12-09T01:05:00.000Z",
      tasks: [
        makeTask({
          taskId: taskA,
          title: "Done build",
          status: "completed",
          updatedAt: "2026-12-09T01:04:00.000Z",
        }),
        makeTask({
          taskId: taskB,
          title: "Active render",
          status: "running",
          progressPercent: null,
          updatedAt: "2026-12-09T01:03:00.000Z",
        }),
        makeTask({
          taskId: taskC,
          title: "Approval needed",
          status: "needs_input",
          pendingApprovalCount: 1,
          unreadCount: 1,
          updatedAt: "2026-12-09T01:02:00.000Z",
        }),
      ],
    });
    state = reduceTaskManagerState(state, { type: "select-task", taskId: taskB });
    state = reduceTaskManagerState(state, { type: "set-scroll-offset", offset: 140 });

    const sorted = selectSortedTasks(state);
    expect(sorted.map((item) => item.taskId)).toEqual([taskC, taskB, taskA]);
    expect(sorted[1]?.progressPercent).toBeNull();
    expect(state.selectedTaskId).toBe(taskB);
    expect(state.listScrollOffset).toBe(140);

    const counts = selectTaskCounts(state);
    expect(counts).toEqual({
      total: 3,
      running: 1,
      queued: 0,
      needsInput: 1,
      completed: 1,
      failed: 0,
      unread: 1,
      active: 2,
    });
  });

  it("deduplicates replayed events, accepts coalesced progress updates, and surfaces unseen worker completions without a user message", () => {
    let state = createInitialTaskManagerState(managerThreadId);
    const dispatched: TaskManagerEvent = {
      sequence: 1,
      eventId: "evt-1",
      idempotencyKey: "dispatched:task:a",
      managerThreadId,
      taskId: taskA,
      childThreadId: childA,
      type: "task.dispatched",
      coalescedCount: 1,
      triggersManagerTurn: false,
      summary: "Render trailer v3",
      progressPercent: null,
      progressLabel: null,
      requestId: null,
      occurredAt: "2026-12-09T01:01:00.000Z",
      acknowledgedAt: null,
    };
    const progress1: TaskManagerEvent = {
      sequence: 2,
      eventId: "evt-2",
      idempotencyKey: "progress:task:a:1",
      managerThreadId,
      taskId: taskA,
      childThreadId: childA,
      type: "task.progress",
      coalescedCount: 1,
      triggersManagerTurn: false,
      summary: "Encoding pass 1/2",
      progressPercent: 50,
      progressLabel: "Encoding pass 1/2",
      requestId: null,
      occurredAt: "2026-12-09T01:01:01.000Z",
      acknowledgedAt: null,
    };
    const progressCoalesced: TaskManagerEvent = {
      ...progress1,
      coalescedCount: 3,
      summary: "Encoding pass 2/2",
      progressPercent: 90,
      progressLabel: "Encoding pass 2/2",
      occurredAt: "2026-12-09T01:01:02.000Z",
    };
    const completed: TaskManagerEvent = {
      sequence: 3,
      eventId: "evt-3",
      idempotencyKey: "terminal:task:a:completed",
      managerThreadId,
      taskId: taskA,
      childThreadId: childA,
      type: "task.completed",
      coalescedCount: 1,
      triggersManagerTurn: true,
      summary: "Trailer v3 rendered cleanly to outputs/trailer_v3.mp4",
      progressPercent: 100,
      progressLabel: "Done",
      requestId: null,
      occurredAt: "2026-12-09T01:02:00.000Z",
      acknowledgedAt: null,
    };

    state = reduceTaskManagerState(state, { type: "apply-event", event: dispatched });
    state = reduceTaskManagerState(state, { type: "apply-event", event: progress1 });
    state = reduceTaskManagerState(state, { type: "apply-event", event: progressCoalesced });
    expect(state.tasksById[taskA]?.progressPercent).toBe(90);
    expect(state.tasksById[taskA]?.unreadCount).toBe(0);

    // Durable completion event immediately surfaces unseen worker output without requiring a new user prompt.
    state = reduceTaskManagerState(state, { type: "apply-event", event: completed });
    // Duplicate replay must not double-count unread.
    state = reduceTaskManagerState(state, { type: "apply-event", event: completed });
    expect(state.tasksById[taskA]?.status).toBe("completed");
    expect(state.tasksById[taskA]?.summary).toBe(
      "Trailer v3 rendered cleanly to outputs/trailer_v3.mp4",
    );
    expect(state.tasksById[taskA]?.unreadCount).toBe(1);
    expect(state.lastEventSequence).toBe(3);

    state = reduceTaskManagerState(state, { type: "acknowledge-task", taskId: taskA });
    expect(state.tasksById[taskA]?.unreadCount).toBe(0);
  });

  it("marks tasks stale when offline and filters cleanly by status and search query", () => {
    let state = createInitialTaskManagerState(managerThreadId);
    state = reduceTaskManagerState(state, {
      type: "apply-stream-item",
      item: {
        kind: "event",
        event: {
          sequence: 10,
          eventId: "evt-q",
          idempotencyKey: "question:task:b:req-1",
          managerThreadId,
          taskId: taskB,
          childThreadId: childB,
          type: "task.question",
          coalescedCount: 1,
          triggersManagerTurn: false,
          summary: "Which resolution should be exported?",
          progressPercent: null,
          progressLabel: null,
          requestId: RuntimeRequestId.make("req-1"),
          occurredAt: "2026-12-09T01:10:00.000Z",
          acknowledgedAt: null,
        },
      },
    });
    state = reduceTaskManagerState(state, {
      type: "connection-changed",
      stale: true,
      staleReason: "offline",
    });
    expect(state.stale).toBe(true);
    expect(state.tasksById[taskB]?.stale).toBe(true);
    expect(state.tasksById[taskB]?.staleReason).toBe("offline");

    state = reduceTaskManagerState(state, { type: "set-filter", filter: "needs_input" });
    state = reduceTaskManagerState(state, { type: "set-search", query: "resolution" });
    expect(selectFilteredTasks(state).map((item) => item.taskId)).toEqual([taskB]);
  });
});
