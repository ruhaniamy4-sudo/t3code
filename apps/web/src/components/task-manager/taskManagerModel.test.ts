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
  setTaskListScrollOffset,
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

const ENV_ID = "env-web-1" as EnvironmentId;
const MANAGER_THREAD_ID = "thread-manager-web" as ThreadId;
const UPDATED_AT = "2026-12-09T06:30:00.000Z" as IsoDateTime;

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
    startedAt: UPDATED_AT,
    completedAt: null,
    updatedAt: UPDATED_AT,
    stale: false,
    ...overrides,
  };
}

describe("Web Task Manager single-panel switcher and persistence", () => {
  it("switches cleanly between list and one selected detail panel while preserving scroll", () => {
    let state = openTaskManager(INITIAL_TASK_MANAGER_UI_STATE);
    state = setTaskListScrollOffset(state, 240);
    state = selectTaskForDetail(state, "task-render" as NodeId, "output");
    expect(state.view).toEqual({ kind: "detail", taskId: "task-render", tab: "output" });

    state = setTaskDetailTab(state, "logs");
    expect(state.view).toEqual({ kind: "detail", taskId: "task-render", tab: "logs" });

    state = closeTaskManager(state);
    state = openTaskManager(state);
    expect(state.view).toEqual({ kind: "detail", taskId: "task-render", tab: "logs" });

    state = returnToTaskList(state);
    expect(state.view).toEqual({ kind: "list" });
    expect(state.listScrollOffset).toBe(240);
  });

  it("tracks designated manager per environment in store", () => {
    taskManagerStore.resetForTests();
    setDesignatedManagerThreadId(ENV_ID, MANAGER_THREAD_ID);
    expect(getDesignatedManagerThreadId(ENV_ID)).toBe(MANAGER_THREAD_ID);

    taskManagerStore.selectTask(ENV_ID, "task-x" as NodeId);
    expect(getTaskManagerUiState(ENV_ID).view).toEqual({
      kind: "detail",
      taskId: "task-x",
      tab: "output",
    });

    setDesignatedManagerThreadId(ENV_ID, null);
    expect(getDesignatedManagerThreadId(ENV_ID)).toBeNull();
  });
});

describe("Web Task Manager reply routing, output availability, and reduced motion", () => {
  it("targets exact childThreadId and blocks non-addressable read-only subagents", () => {
    expect(
      resolveTaskReplyTarget(
        makeTask("task-1", {
          childThreadId: "child-thread-1" as ThreadId,
          status: "needs_input",
        }),
      ),
    ).toEqual({
      addressable: true,
      taskId: "task-1",
      targetThreadId: "child-thread-1",
      dispatchMode: "steer",
    });

    expect(resolveTaskReplyTarget(makeTask("task-ro", { childThreadId: null })).addressable).toBe(
      false,
    );
  });

  it("reports honest availability when outputs lack host permission or are missing", () => {
    const fileOutput: TaskOutputItem = {
      id: "file:out.mp4",
      taskId: "task-1" as NodeId,
      threadId: "child-thread-1" as ThreadId,
      kind: "video",
      name: "out.mp4",
      mimeType: "video/mp4",
      sizeBytes: 1024,
      exists: true,
      previewable: true,
      relativePath: "renders/out.mp4",
      createdAt: UPDATED_AT,
    };

    expect(
      resolveOutputAvailability(fileOutput, {
        offline: false,
        canReadHostFiles: false,
        canShare: true,
      }),
    ).toEqual({
      canDownload: false,
      canShare: false,
      canOpen: false,
      reason: "Host file access not permitted",
    });

    expect(
      resolveOutputAvailability(
        { ...fileOutput, exists: false, unavailableReason: "missing" },
        { offline: false, canReadHostFiles: true, canShare: true },
      ).canDownload,
    ).toBe(false);
  });

  it("enforces priority sorting, reduced motion duration, and compact confirmations", () => {
    const ordered = sortTasksByPriority([
      makeTask("done", { status: "completed", progressPercent: 100 }),
      makeTask("run", { status: "running", progressPercent: 45 }),
      makeTask("ask", { status: "needs_input" }),
    ]);
    expect(ordered.map((task) => task.taskId)).toEqual(["ask", "run", "done"]);
    expect(formatTaskSummaryHeadline(summarizeTaskCounts(ordered))).toBe(
      "1 Needs Input · 1 Running · 1 Done",
    );
    expect(filterTasks(ordered, "done", "").map((task) => task.taskId)).toEqual(["done"]);
    expect(resolveTaskMotionDurationMs(true)).toBe(0);
    expect(resolveTaskMotionDurationMs(false)).toBe(200);
    expect(
      formatCompactTaskConfirmationLine({
        title: "Trailer rendering",
        status: "completed",
      }),
    ).toBe("Trailer rendering completed.");
  });

  it("prefers live RPC task state and detail while falling back to local projection when offline/pre-RPC", () => {
    const fallbackTask = makeTask("task-1", {
      status: "queued",
      progressPercent: null,
      title: "Fallback title",
    });
    const liveTask = makeTask("task-1", {
      status: "running",
      progressPercent: 60,
      title: "Live RPC title",
    });

    const emptyLiveState = createInitialTaskManagerState("manager-thread" as ThreadId);
    expect(resolveEffectiveTasks(emptyLiveState, [fallbackTask], false)).toEqual([fallbackTask]);

    const hydratedLiveState = reduceTaskManagerState(emptyLiveState, {
      type: "apply-stream-item",
      item: {
        kind: "snapshot",
        tasks: [liveTask],
        lastEventSequence: 5,
        updatedAt: UPDATED_AT,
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
      task: { ...liveTask, progressPercent: 30 },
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
      liveLastEventSequence: 5,
    });
    expect(merged?.task.progressPercent).toBe(60);
    expect(merged?.lastEventSequence).toBe(5);
  });
});
