import {
  type IsoDateTime,
  type NodeId,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadProjection,
  type TaskDetail,
  type TaskItem,
  type TaskManagerEvent,
  type TaskManagerStreamItem,
  type TaskStaleReason,
  type TaskStatus,
  type ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export type TaskManagerFilter = "all" | "active" | "needs_input" | "completed" | "failed";

export interface TaskManagerPanelState {
  readonly managerThreadId: ThreadId | null;
  readonly tasksById: Readonly<Record<string, TaskItem>>;
  readonly detailsById: Readonly<Record<string, TaskDetail>>;
  readonly seenEventIds: Readonly<Record<string, true>>;
  readonly seenIdempotencyKeys: Readonly<Record<string, true>>;
  readonly lastEventSequence: number;
  readonly lastUpdatedAt: IsoDateTime | null;
  readonly stale: boolean;
  readonly staleReason?: TaskStaleReason;
  readonly selectedTaskId: NodeId | null;
  readonly listScrollOffset: number;
  readonly filter: TaskManagerFilter;
  readonly searchQuery: string;
}

export interface TaskManagerCounts {
  readonly total: number;
  readonly running: number;
  readonly queued: number;
  readonly needsInput: number;
  readonly completed: number;
  readonly failed: number;
  readonly unread: number;
  readonly active: number;
}

const STATUS_PRIORITY: Record<TaskStatus, number> = {
  needs_input: 0,
  running: 1,
  queued: 2,
  failed: 3,
  completed: 4,
  interrupted: 5,
  cancelled: 6,
};

export function createInitialTaskManagerState(
  managerThreadId: ThreadId | null = null,
): TaskManagerPanelState {
  return {
    managerThreadId,
    tasksById: {},
    detailsById: {},
    seenEventIds: {},
    seenIdempotencyKeys: {},
    lastEventSequence: 0,
    lastUpdatedAt: null,
    stale: false,
    selectedTaskId: null,
    listScrollOffset: 0,
    filter: "all",
    searchQuery: "",
  };
}

export type TaskManagerAction =
  | { readonly type: "set-manager"; readonly managerThreadId: ThreadId | null }
  | {
      readonly type: "apply-snapshot";
      readonly tasks: ReadonlyArray<TaskItem>;
      readonly lastEventSequence: number;
      readonly updatedAt: IsoDateTime;
    }
  | { readonly type: "apply-detail"; readonly detail: TaskDetail }
  | { readonly type: "apply-event"; readonly event: TaskManagerEvent }
  | { readonly type: "apply-stream-item"; readonly item: TaskManagerStreamItem }
  | { readonly type: "select-task"; readonly taskId: NodeId | null }
  | { readonly type: "set-scroll-offset"; readonly offset: number }
  | { readonly type: "set-filter"; readonly filter: TaskManagerFilter }
  | { readonly type: "set-search"; readonly query: string }
  | { readonly type: "acknowledge-task"; readonly taskId?: NodeId }
  | {
      readonly type: "connection-changed";
      readonly stale: boolean;
      readonly staleReason?: TaskStaleReason;
    };

function mapEventTypeToStatus(type: TaskManagerEvent["type"], previous: TaskStatus): TaskStatus {
  switch (type) {
    case "task.dispatched":
      return previous === "completed" || previous === "failed" ? previous : "running";
    case "task.progress":
      return previous === "needs_input" ? "needs_input" : "running";
    case "task.question":
    case "task.approval_required":
      return "needs_input";
    case "task.completed":
      return "completed";
    case "task.failed":
      return "failed";
    case "task.cancelled":
      return "cancelled";
    case "task.interrupted":
      return "interrupted";
    case "task.acknowledged":
      return previous;
  }
}

export function applyTaskManagerEvent(
  state: TaskManagerPanelState,
  event: TaskManagerEvent,
): TaskManagerPanelState {
  if (state.managerThreadId !== null && event.managerThreadId !== state.managerThreadId) {
    return state;
  }
  const isCoalescedProgressUpdate =
    event.type === "task.progress" &&
    state.seenEventIds[event.eventId] === true &&
    event.coalescedCount > 1;
  if (
    !isCoalescedProgressUpdate &&
    (state.seenEventIds[event.eventId] === true ||
      state.seenIdempotencyKeys[event.idempotencyKey] === true)
  ) {
    return state;
  }

  const existing = state.tasksById[event.taskId];
  const nextStatus = mapEventTypeToStatus(event.type, existing?.status ?? "running");
  const isImportant =
    event.type === "task.question" ||
    event.type === "task.approval_required" ||
    event.type === "task.completed" ||
    event.type === "task.failed" ||
    event.type === "task.cancelled" ||
    event.type === "task.interrupted";

  const nextUnread =
    event.type === "task.acknowledged"
      ? 0
      : (existing?.unreadCount ?? 0) + (isImportant && event.acknowledgedAt === null ? 1 : 0);

  const nextTask: TaskItem = existing
    ? {
        ...existing,
        childThreadId: event.childThreadId ?? existing.childThreadId,
        status: nextStatus,
        progressPercent:
          event.progressPercent !== null ? event.progressPercent : existing.progressPercent,
        progressLabel: event.progressLabel ?? existing.progressLabel,
        latestActivity: event.summary ?? existing.latestActivity,
        summary:
          event.type === "task.completed" && event.summary !== null
            ? event.summary
            : existing.summary,
        errorMessage:
          event.type === "task.failed"
            ? (event.summary ?? existing.errorMessage)
            : existing.errorMessage,
        pendingQuestionCount:
          event.type === "task.question"
            ? existing.pendingQuestionCount + 1
            : event.type === "task.completed" ||
                event.type === "task.failed" ||
                event.type === "task.cancelled" ||
                event.type === "task.interrupted"
              ? 0
              : existing.pendingQuestionCount,
        pendingApprovalCount:
          event.type === "task.approval_required"
            ? existing.pendingApprovalCount + 1
            : event.type === "task.completed" ||
                event.type === "task.failed" ||
                event.type === "task.cancelled" ||
                event.type === "task.interrupted"
              ? 0
              : existing.pendingApprovalCount,
        unreadCount: nextUnread,
        completedAt:
          event.type === "task.completed" ||
          event.type === "task.failed" ||
          event.type === "task.cancelled" ||
          event.type === "task.interrupted"
            ? event.occurredAt
            : existing.completedAt,
        updatedAt: event.occurredAt,
        stale: false,
      }
    : {
        taskId: event.taskId,
        managerThreadId: event.managerThreadId,
        childThreadId: event.childThreadId,
        title: event.summary ?? event.taskId,
        status: nextStatus,
        progressPercent: event.progressPercent,
        progressLabel: event.progressLabel,
        latestActivity: event.summary,
        summary: event.type === "task.completed" ? event.summary : null,
        errorMessage: event.type === "task.failed" ? event.summary : null,
        providerInstanceId: "" as TaskItem["providerInstanceId"],
        model: null,
        executedModel: null,
        outputCount: 0,
        pendingQuestionCount: event.type === "task.question" ? 1 : 0,
        pendingApprovalCount: event.type === "task.approval_required" ? 1 : 0,
        unreadCount: nextUnread,
        startedAt: event.occurredAt,
        completedAt:
          event.type === "task.completed" ||
          event.type === "task.failed" ||
          event.type === "task.cancelled" ||
          event.type === "task.interrupted"
            ? event.occurredAt
            : null,
        updatedAt: event.occurredAt,
        stale: false,
      };

  const existingDetail = state.detailsById[event.taskId];
  return {
    ...state,
    tasksById: {
      ...state.tasksById,
      [event.taskId]: nextTask,
    },
    detailsById:
      existingDetail === undefined
        ? state.detailsById
        : {
            ...state.detailsById,
            [event.taskId]: {
              ...existingDetail,
              task: nextTask,
              lastEventSequence: Math.max(existingDetail.lastEventSequence, event.sequence),
            },
          },
    seenEventIds: {
      ...state.seenEventIds,
      [event.eventId]: true,
    },
    seenIdempotencyKeys: {
      ...state.seenIdempotencyKeys,
      [event.idempotencyKey]: true,
    },
    lastEventSequence: Math.max(state.lastEventSequence, event.sequence),
    lastUpdatedAt: event.occurredAt,
    stale: false,
  };
}

export function reduceTaskManagerState(
  state: TaskManagerPanelState,
  action: TaskManagerAction,
): TaskManagerPanelState {
  switch (action.type) {
    case "set-manager":
      if (state.managerThreadId === action.managerThreadId) return state;
      return createInitialTaskManagerState(action.managerThreadId);
    case "apply-snapshot": {
      const tasksById: Record<string, TaskItem> = {};
      for (const task of action.tasks) {
        tasksById[task.taskId] = task;
      }
      return {
        ...state,
        tasksById,
        lastEventSequence: Math.max(state.lastEventSequence, action.lastEventSequence),
        lastUpdatedAt: action.updatedAt,
        stale: false,
      };
    }
    case "apply-detail":
      return {
        ...state,
        tasksById: {
          ...state.tasksById,
          [action.detail.task.taskId]: action.detail.task,
        },
        detailsById: {
          ...state.detailsById,
          [action.detail.task.taskId]: action.detail,
        },
        lastEventSequence: Math.max(state.lastEventSequence, action.detail.lastEventSequence),
        lastUpdatedAt: action.detail.task.updatedAt,
      };
    case "apply-event":
      return applyTaskManagerEvent(state, action.event);
    case "apply-stream-item":
      switch (action.item.kind) {
        case "snapshot":
          return reduceTaskManagerState(state, {
            type: "apply-snapshot",
            tasks: action.item.tasks,
            lastEventSequence: action.item.lastEventSequence,
            updatedAt: action.item.updatedAt,
          });
        case "event":
          return applyTaskManagerEvent(state, action.item.event);
        case "synchronized":
          return {
            ...state,
            lastEventSequence: Math.max(state.lastEventSequence, action.item.lastEventSequence),
            stale: false,
          };
      }
    case "select-task":
      return {
        ...state,
        selectedTaskId: action.taskId,
      };
    case "set-scroll-offset":
      return {
        ...state,
        listScrollOffset: Math.max(0, action.offset),
      };
    case "set-filter":
      return {
        ...state,
        filter: action.filter,
      };
    case "set-search":
      return {
        ...state,
        searchQuery: action.query,
      };
    case "acknowledge-task": {
      const nextTasks: Record<string, TaskItem> = {};
      for (const [id, task] of Object.entries(state.tasksById)) {
        nextTasks[id] =
          action.taskId === undefined || action.taskId === task.taskId
            ? { ...task, unreadCount: 0 }
            : task;
      }
      return {
        ...state,
        tasksById: nextTasks,
      };
    }
    case "connection-changed": {
      const nextTasks: Record<string, TaskItem> = {};
      for (const [id, task] of Object.entries(state.tasksById)) {
        nextTasks[id] = action.stale
          ? {
              ...task,
              stale: true,
              ...(action.staleReason === undefined ? {} : { staleReason: action.staleReason }),
            }
          : { ...task, stale: false };
      }
      return {
        ...state,
        tasksById: nextTasks,
        stale: action.stale,
        ...(action.stale && action.staleReason !== undefined
          ? { staleReason: action.staleReason }
          : {}),
      };
    }
  }
}

export function selectSortedTasks(state: TaskManagerPanelState): ReadonlyArray<TaskItem> {
  return Object.values(state.tasksById).sort(
    (left, right) =>
      STATUS_PRIORITY[left.status] - STATUS_PRIORITY[right.status] ||
      Date.parse(right.updatedAt) - Date.parse(left.updatedAt) ||
      left.taskId.localeCompare(right.taskId),
  );
}

export function selectFilteredTasks(state: TaskManagerPanelState): ReadonlyArray<TaskItem> {
  const query = state.searchQuery.trim().toLowerCase();
  return selectSortedTasks(state).filter((task) => {
    switch (state.filter) {
      case "active":
        if (
          task.status !== "running" &&
          task.status !== "queued" &&
          task.status !== "needs_input"
        ) {
          return false;
        }
        break;
      case "needs_input":
        if (task.status !== "needs_input") return false;
        break;
      case "completed":
        if (task.status !== "completed") return false;
        break;
      case "failed":
        if (
          task.status !== "failed" &&
          task.status !== "interrupted" &&
          task.status !== "cancelled"
        ) {
          return false;
        }
        break;
      case "all":
        break;
    }
    if (query.length === 0) return true;
    const haystack = [
      task.title,
      task.latestActivity ?? "",
      task.progressLabel ?? "",
      task.model ?? "",
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(query);
  });
}

export function selectTaskCounts(state: TaskManagerPanelState): TaskManagerCounts {
  let running = 0;
  let queued = 0;
  let needsInput = 0;
  let completed = 0;
  let failed = 0;
  let unread = 0;
  const tasks = Object.values(state.tasksById);
  for (const task of tasks) {
    if (task.status === "running") running += 1;
    else if (task.status === "queued") queued += 1;
    else if (task.status === "needs_input") needsInput += 1;
    else if (task.status === "completed") completed += 1;
    else if (
      task.status === "failed" ||
      task.status === "interrupted" ||
      task.status === "cancelled"
    ) {
      failed += 1;
    }
    unread += task.unreadCount;
  }
  return {
    total: tasks.length,
    running,
    queued,
    needsInput,
    completed,
    failed,
    unread,
    active: running + queued + needsInput,
  };
}

export function selectTaskById(
  state: TaskManagerPanelState,
  taskId: NodeId | null,
): TaskItem | null {
  if (taskId === null) return null;
  return state.tasksById[taskId] ?? null;
}

export function selectTaskDetailById(
  state: TaskManagerPanelState,
  taskId: NodeId | null,
): TaskDetail | null {
  if (taskId === null) return null;
  return state.detailsById[taskId] ?? null;
}

function subagentStatusToTaskStatus(status: OrchestrationV2Subagent["status"]): TaskStatus {
  switch (status) {
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "cancelled":
      return "cancelled";
    case "interrupted":
      return "interrupted";
    case "pending":
    case "idle":
      return "queued";
    case "running":
    case "waiting":
      return "running";
  }
}

/**
 * Fallback projection builder for offline / pre-RPC hydration directly from a manager thread's
 * existing `OrchestrationV2ThreadProjection`. Progress stays `null` (indeterminate) unless real.
 */
export function deriveTaskItemsFromProjection(
  projection: Pick<OrchestrationV2ThreadProjection, "thread" | "subagents">,
  options?: { readonly stale?: boolean; readonly staleReason?: TaskStaleReason },
): ReadonlyArray<TaskItem> {
  const stale = options?.stale ?? false;
  return projection.subagents
    .filter((subagent) => subagent.origin === "app_owned" || subagent.childThreadId !== null)
    .map((subagent): TaskItem => {
      const status = subagentStatusToTaskStatus(subagent.status);
      return {
        taskId: subagent.id,
        managerThreadId: projection.thread.id,
        childThreadId: subagent.childThreadId,
        ...(subagent.remoteChild === undefined ? {} : { remoteChild: subagent.remoteChild }),
        title:
          subagent.title?.trim() ||
          subagent.prompt.split(/[\r\n]+/, 1)[0]?.slice(0, 80) ||
          subagent.id,
        status,
        progressPercent: null,
        progressLabel: subagent.progress ?? null,
        latestActivity: subagent.progress ?? subagent.result ?? null,
        summary: subagent.result,
        errorMessage: status === "failed" ? subagent.result : null,
        providerInstanceId: subagent.providerInstanceId,
        model: subagent.model,
        executedModel: subagent.executedModel ?? null,
        outputCount: 0,
        pendingQuestionCount: 0,
        pendingApprovalCount: 0,
        unreadCount: 0,
        startedAt: subagent.startedAt === null ? null : DateTime.formatIso(subagent.startedAt),
        completedAt:
          subagent.completedAt === null ? null : DateTime.formatIso(subagent.completedAt),
        updatedAt: DateTime.formatIso(subagent.updatedAt),
        stale,
        ...(stale && options?.staleReason !== undefined
          ? { staleReason: options.staleReason }
          : {}),
      };
    })
    .sort(
      (left, right) =>
        STATUS_PRIORITY[left.status] - STATUS_PRIORITY[right.status] ||
        Date.parse(right.updatedAt) - Date.parse(left.updatedAt) ||
        left.taskId.localeCompare(right.taskId),
    );
}
