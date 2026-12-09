import {
  createInitialTaskManagerState,
  reduceTaskManagerState,
} from "@t3tools/client-runtime/state/task-manager";
import type {
  EnvironmentId,
  IsoDateTime,
  NodeId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  closeTaskManager,
  filterTasks,
  formatCompactTaskConfirmationLine,
  formatTaskSummaryHeadline,
  INITIAL_TASK_MANAGER_UI_STATE,
  openTaskManager,
  resolveEffectiveTaskDetail,
  resolveEffectiveTasks,
  resolveOutputAvailability,
  resolveTaskMotionDurationMs,
  resolveTaskReplyTarget,
  returnToTaskList,
  selectTaskForDetail,
  setTaskDetailTab,
  setTaskFilter,
  setTaskListScrollOffset,
  setTaskSearchQuery,
  sortTasksByPriority,
  summarizeTaskCounts,
  type TaskDetail,
  type TaskItem,
  type TaskOutputItem,
} from "./taskManagerModel";
import {
  getDesignatedManagerThreadId,
  getTaskManagerUiState,
  setDesignatedManagerThreadId,
  taskManagerStore,
} from "./taskManagerStore";

const ENV_ID = "env-1" as EnvironmentId;
const MANAGER_THREAD_ID = "thread-manager" as ThreadId;
const UPDATED_OLD = "2026-12-09T06:00:00.000Z" as IsoDateTime;
const UPDATED_NEW = "2026-12-09T06:15:00.000Z" as IsoDateTime;

function makeTask(id: string, overrides: Partial<Omit<TaskItem, "taskId">> = {}): TaskItem {
  return {
    taskId: id as NodeId,
    managerThreadId: MANAGER_THREAD_ID,
    childThreadId: `thread-${id}` as ThreadId,
    title: `Task ${id}`,
    status: "running",
    progressPercent: null,
    progressLabel: null,
    latestActivity: null,
    summary: null,
    errorMessage: null,
    providerInstanceId: "provider-1" as ProviderInstanceId,
    model: "claude-sonnet",
    executedModel: null,
    outputCount: 0,
    pendingQuestionCount: 0,
    pendingApprovalCount: 0,
    unreadCount: 0,
    startedAt: UPDATED_OLD,
    completedAt: null,
    updatedAt: UPDATED_OLD,
    stale: false,
    ...overrides,
  };
}

describe("Task Manager single-panel state transitions", () => {
  it("opens, switches exclusively from list to one task detail, and restores list + scroll position on back", () => {
    let state = INITIAL_TASK_MANAGER_UI_STATE;
    expect(state.open).toBe(false);
    expect(state.view.kind).toBe("list");

    state = openTaskManager(state);
    state = setTaskListScrollOffset(state, 184);
    state = setTaskFilter(state, "running");
    state = setTaskSearchQuery(state, "trailer");
    expect(state.open).toBe(true);
    expect(state.view.kind).toBe("list");

    const taskId = "task-trailer" as NodeId;
    state = selectTaskForDetail(state, taskId, "output");
    expect(state.view).toEqual({ kind: "detail", taskId, tab: "output" });

    state = setTaskDetailTab(state, "question");
    expect(state.view).toEqual({ kind: "detail", taskId, tab: "question" });

    // Closing and reopening preserves selected view, filter, and scroll offset.
    state = closeTaskManager(state);
    expect(state.open).toBe(false);
    state = openTaskManager(state);
    expect(state.view).toEqual({ kind: "detail", taskId, tab: "question" });
    expect(state.listScrollOffset).toBe(184);

    // Back transitions back to list-only view and keeps saved scroll offset.
    state = returnToTaskList(state);
    expect(state.view).toEqual({ kind: "list" });
    expect(state.listScrollOffset).toBe(184);
    expect(state.filter).toBe("running");
    expect(state.searchQuery).toBe("trailer");
  });

  it("persists designated manager thread id per environment and UI state in store", () => {
    taskManagerStore.resetForTests();
    expect(getDesignatedManagerThreadId(ENV_ID)).toBeNull();

    setDesignatedManagerThreadId(ENV_ID, MANAGER_THREAD_ID);
    expect(getDesignatedManagerThreadId(ENV_ID)).toBe(MANAGER_THREAD_ID);

    taskManagerStore.selectTask(ENV_ID, "task-a" as NodeId, "logs");
    expect(getTaskManagerUiState(ENV_ID)).toMatchObject({
      open: true,
      view: { kind: "detail", taskId: "task-a", tab: "logs" },
    });

    taskManagerStore.backToList(ENV_ID);
    expect(getTaskManagerUiState(ENV_ID).view).toEqual({ kind: "list" });

    setDesignatedManagerThreadId(ENV_ID, null);
    expect(getDesignatedManagerThreadId(ENV_ID)).toBeNull();
  });
});

describe("Task ordering, counts, and honest progress", () => {
  it("prioritizes needs_input, running, queued, failed, then completed", () => {
    const sorted = sortTasksByPriority([
      makeTask("done", { status: "completed", progressPercent: 100, updatedAt: UPDATED_NEW }),
      makeTask("failed", { status: "failed", updatedAt: UPDATED_NEW }),
      makeTask("queued", { status: "queued", updatedAt: UPDATED_NEW }),
      makeTask("running", { status: "running", updatedAt: UPDATED_OLD }),
      makeTask("input", {
        status: "needs_input",
        pendingApprovalCount: 1,
        updatedAt: UPDATED_OLD,
      }),
    ]);

    expect(sorted.map((task) => task.taskId)).toEqual([
      "input",
      "running",
      "queued",
      "failed",
      "done",
    ]);
  });

  it("never invents percentages when progressPercent is null and filters accurately", () => {
    const tasks = [
      makeTask("a", { title: "Render Trailer v3", status: "running", progressPercent: null }),
      makeTask("b", { title: "Archive Envato ZIPs", status: "completed", progressPercent: null }),
    ];
    const counts = summarizeTaskCounts(tasks);
    expect(counts.aggregateProgressPercent).toBeNull();
    expect(formatTaskSummaryHeadline(counts)).toBe("1 Running · 1 Done");
    expect(filterTasks(tasks, "running", "trailer").map((task) => task.taskId)).toEqual(["a"]);
  });
});

describe("Exact taskId reply routing", () => {
  it("routes replies strictly to childThreadId and refuses fallback to manager thread", () => {
    const addressableRunning = makeTask("worker-1", {
      childThreadId: "thread-worker-1" as ThreadId,
      status: "running",
    });
    expect(resolveTaskReplyTarget(addressableRunning)).toEqual({
      addressable: true,
      taskId: "worker-1",
      targetThreadId: "thread-worker-1",
      dispatchMode: "steer",
    });

    const addressableDone = makeTask("worker-2", {
      childThreadId: "thread-worker-2" as ThreadId,
      status: "completed",
    });
    expect(resolveTaskReplyTarget(addressableDone)).toEqual({
      addressable: true,
      taskId: "worker-2",
      targetThreadId: "thread-worker-2",
      dispatchMode: "auto",
    });

    const readOnlySubagent = makeTask("native-only", {
      childThreadId: null,
      status: "running",
    });
    const blocked = resolveTaskReplyTarget(readOnlySubagent);
    expect(blocked.addressable).toBe(false);
    if (!blocked.addressable) {
      expect(blocked.taskId).toBe("native-only");
    }
  });
});

describe("Honest output availability and reduced-motion safety", () => {
  const baseOutput: TaskOutputItem = {
    id: "att-1",
    taskId: "worker-1" as NodeId,
    threadId: "thread-worker-1" as ThreadId,
    kind: "video",
    name: "opening_title_v3.mp4",
    mimeType: "video/mp4",
    sizeBytes: 87_031_808,
    exists: true,
    assetResource: {
      _tag: "attachment",
      attachmentId: "att-1",
      fileName: "opening_title_v3.mp4",
      mimeType: "video/mp4",
      disposition: "inline",
    },
    previewable: true,
    attachmentId: "att-1",
    createdAt: UPDATED_NEW,
  };

  it("enables download/share/open only when output exists, is referenced, and environment is online", () => {
    expect(
      resolveOutputAvailability(baseOutput, {
        offline: false,
        canReadHostFiles: true,
        canShare: true,
      }),
    ).toEqual({
      canDownload: true,
      canShare: true,
      canOpen: true,
      reason: null,
    });

    expect(
      resolveOutputAvailability(
        { ...baseOutput, exists: false, unavailableReason: "deleted" },
        { offline: false, canReadHostFiles: true, canShare: true },
      ),
    ).toEqual({
      canDownload: false,
      canShare: false,
      canOpen: false,
      reason: "File was deleted",
    });

    expect(
      resolveOutputAvailability(baseOutput, {
        offline: true,
        canReadHostFiles: true,
        canShare: true,
      }),
    ).toEqual({
      canDownload: false,
      canShare: false,
      canOpen: false,
      reason: "Offline. Reconnect to download.",
    });
  });

  it("honors reduced-motion preference and formats compact timeline confirmations", () => {
    expect(resolveTaskMotionDurationMs(true, 200)).toBe(0);
    expect(resolveTaskMotionDurationMs(false, 200)).toBe(200);
    expect(resolveTaskMotionDurationMs(false, 400)).toBe(250);
    expect(resolveTaskMotionDurationMs(false, 80)).toBe(150);

    expect(
      formatCompactTaskConfirmationLine({
        title: "Trailer v3 render",
        status: "running",
      }),
    ).toBe("Trailer v3 render started.");
  });

  it("prefers live RPC task state and detail while falling back to local projection when offline/pre-RPC", () => {
    const fallbackTask = makeTask("task-1", {
      status: "queued",
      progressPercent: null,
      title: "Fallback title",
    });
    const liveTask = makeTask("task-1", {
      status: "running",
      progressPercent: 42,
      title: "Live RPC title",
    });

    const emptyLiveState = createInitialTaskManagerState("thread-manager" as ThreadId);
    expect(resolveEffectiveTasks(emptyLiveState, [fallbackTask], false)).toEqual([fallbackTask]);

    const hydratedLiveState = reduceTaskManagerState(emptyLiveState, {
      type: "apply-stream-item",
      item: {
        kind: "snapshot",
        tasks: [liveTask],
        lastEventSequence: 4,
        updatedAt: UPDATED_NEW,
      },
    });
    expect(resolveEffectiveTasks(hydratedLiveState, [fallbackTask], false)).toEqual([liveTask]);
    expect(resolveEffectiveTasks(hydratedLiveState, [fallbackTask], true)[0]).toMatchObject({
      taskId: "task-1",
      stale: true,
      staleReason: "offline",
    });

    const fallbackDetail: TaskDetail = {
      task: fallbackTask,
      outputs: [],
      logs: [],
      questions: [],
      approvals: [],
      lastEventSequence: 0,
    };
    const liveDetail: TaskDetail = {
      task: { ...liveTask, progressPercent: 25 },
      outputs: [],
      logs: [],
      questions: [],
      approvals: [],
      lastEventSequence: 2,
    };

    expect(
      resolveEffectiveTaskDetail({
        liveDetail: null,
        fallbackDetail,
        selectedTask: fallbackTask,
        liveLastEventSequence: 0,
      }),
    ).toEqual(fallbackDetail);

    const merged = resolveEffectiveTaskDetail({
      liveDetail,
      fallbackDetail,
      selectedTask: liveTask,
      liveLastEventSequence: 4,
    });
    expect(merged?.task.progressPercent).toBe(42);
    expect(merged?.lastEventSequence).toBe(4);
  });
});
