import type {
  AssetResource,
  ChatAttachment,
  IsoDateTime,
  NodeId,
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2PlanArtifact,
  OrchestrationV2Run,
  OrchestrationV2Subagent,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
  OrchestrationV2TurnItem,
  ProviderInstanceId,
  RuntimeRequestId,
  TaskApprovalItem,
  TaskDetail,
  TaskItem,
  TaskLogEntry,
  TaskOutputItem,
  TaskOutputKind,
  TaskQuestionItem,
  TaskStatus,
  ThreadId,
} from "@t3tools/contracts";
import { htmlRenderFileName } from "@t3tools/shared/htmlRender";
import { htmlRenderFromToolItem } from "@t3tools/shared/toolOutput";
import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import {
  selectSortedTasks,
  type TaskManagerPanelState,
} from "@t3tools/client-runtime/state/task-manager";
import {
  derivePendingThreadRequests,
  type ChildThreadApproval,
} from "@t3tools/client-runtime/state/thread-requests";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

export type {
  TaskApprovalItem,
  TaskDetail,
  TaskItem,
  TaskLogEntry,
  TaskOutputItem,
  TaskOutputKind,
  TaskQuestionItem,
  TaskStatus,
};

export type TaskManagerFilter = "all" | "needs_input" | "running" | "done" | "failed";
export type TaskManagerDetailTab = "output" | "logs" | "question";

export type TaskManagerPanelView =
  | { readonly kind: "list" }
  | {
      readonly kind: "detail";
      readonly taskId: NodeId;
      readonly tab: TaskManagerDetailTab;
    };

export interface TaskManagerUiState {
  readonly open: boolean;
  readonly view: TaskManagerPanelView;
  readonly filter: TaskManagerFilter;
  readonly searchQuery: string;
  readonly listScrollOffset: number;
  readonly showEarlierDone?: boolean;
}

export const INITIAL_TASK_MANAGER_UI_STATE: TaskManagerUiState = {
  open: false,
  view: { kind: "list" },
  filter: "all",
  searchQuery: "",
  listScrollOffset: 0,
  showEarlierDone: false,
};

export function openTaskManager(state: TaskManagerUiState): TaskManagerUiState {
  return state.open ? state : { ...state, open: true };
}

export function closeTaskManager(state: TaskManagerUiState): TaskManagerUiState {
  return !state.open ? state : { ...state, open: false };
}

export function toggleTaskManager(state: TaskManagerUiState): TaskManagerUiState {
  return { ...state, open: !state.open };
}

export function selectTaskForDetail(
  state: TaskManagerUiState,
  taskId: NodeId,
  tab: TaskManagerDetailTab = "output",
): TaskManagerUiState {
  return {
    ...state,
    open: true,
    view: { kind: "detail", taskId, tab },
  };
}

export function returnToTaskList(state: TaskManagerUiState): TaskManagerUiState {
  if (state.view.kind === "list") return state;
  return {
    ...state,
    view: { kind: "list" },
  };
}

export function setTaskDetailTab(
  state: TaskManagerUiState,
  tab: TaskManagerDetailTab,
): TaskManagerUiState {
  if (state.view.kind !== "detail" || state.view.tab === tab) return state;
  return {
    ...state,
    view: { ...state.view, tab },
  };
}

export function setTaskFilter(
  state: TaskManagerUiState,
  filter: TaskManagerFilter,
): TaskManagerUiState {
  return state.filter === filter ? state : { ...state, filter };
}

export function setTaskSearchQuery(
  state: TaskManagerUiState,
  searchQuery: string,
): TaskManagerUiState {
  return state.searchQuery === searchQuery ? state : { ...state, searchQuery };
}

export function setTaskListScrollOffset(
  state: TaskManagerUiState,
  listScrollOffset: number,
): TaskManagerUiState {
  const clamped = Math.max(0, listScrollOffset);
  return state.listScrollOffset === clamped ? state : { ...state, listScrollOffset: clamped };
}

export function setTaskShowEarlierDone(
  state: TaskManagerUiState,
  showEarlierDone: boolean,
): TaskManagerUiState {
  return Boolean(state.showEarlierDone) === showEarlierDone ? state : { ...state, showEarlierDone };
}

export const MAIN_THREAD_TASK_PREFIX = "main-turn:";

export function makeMainThreadTaskId(threadId: ThreadId): NodeId {
  return `${MAIN_THREAD_TASK_PREFIX}${String(threadId)}` as NodeId;
}

export function isMainThreadTaskId(taskId: NodeId | string): boolean {
  return String(taskId).startsWith(MAIN_THREAD_TASK_PREFIX);
}

export const TASK_MANAGER_ANIMATION_MS = 200;

export function resolveTaskMotionDurationMs(
  reducedMotion: boolean,
  normalMs: number = TASK_MANAGER_ANIMATION_MS,
): number {
  if (reducedMotion) return 0;
  return Math.min(250, Math.max(150, Math.round(normalMs)));
}

const STATUS_PRIORITY: Readonly<Record<TaskStatus, number>> = {
  needs_input: 0,
  running: 1,
  queued: 2,
  failed: 3,
  interrupted: 4,
  cancelled: 5,
  completed: 6,
};

export function sortTasksByPriority(tasks: ReadonlyArray<TaskItem>): ReadonlyArray<TaskItem> {
  return [...tasks].sort((left, right) => {
    const priorityDelta = STATUS_PRIORITY[left.status] - STATUS_PRIORITY[right.status];
    if (priorityDelta !== 0) return priorityDelta;
    const rightTime = Date.parse(right.updatedAt);
    const leftTime = Date.parse(left.updatedAt);
    if (Number.isFinite(rightTime) && Number.isFinite(leftTime) && rightTime !== leftTime) {
      return rightTime - leftTime;
    }
    return String(left.taskId).localeCompare(String(right.taskId));
  });
}

export function isTaskDoneStatus(status: TaskStatus): boolean {
  return status === "completed" || status === "cancelled" || status === "interrupted";
}

export const DEFAULT_STALE_DONE_AGE_MS = 30 * 60 * 1000;

export interface TaskDoneCleanupContext {
  /** Start time of the latest/current run on the manager thread; Done tasks from earlier runs are stale. */
  readonly latestRunStartedAtMs?: number | null | undefined;
  /** User "Clear done" cutoff timestamp; Done tasks updated/completed at or before this time are hidden. */
  readonly clearedDoneBeforeMs?: number | null | undefined;
  /** Task IDs explicitly dismissed via "Clear done". */
  readonly dismissedTaskIds?: ReadonlySet<string> | undefined;
  /** Current clock epoch ms (used to detect stale Done tasks from earlier sessions). */
  readonly nowMs?: number | undefined;
  /** Age threshold for considering an idle Done task stale (default 30 min). */
  readonly staleAgeMs?: number | undefined;
}

function taskFinishedEpochMs(task: TaskItem): number {
  const completedMs = task.completedAt ? Date.parse(task.completedAt) : NaN;
  if (Number.isFinite(completedMs)) return completedMs;
  const updatedMs = Date.parse(task.updatedAt);
  return Number.isFinite(updatedMs) ? updatedMs : 0;
}

export function isTaskDismissedByUser(task: TaskItem, context: TaskDoneCleanupContext): boolean {
  if (!isTaskDoneStatus(task.status)) return false;
  if (context.dismissedTaskIds?.has(String(task.taskId))) return true;
  if (
    typeof context.clearedDoneBeforeMs === "number" &&
    Number.isFinite(context.clearedDoneBeforeMs)
  ) {
    const finishedMs = taskFinishedEpochMs(task);
    if (finishedMs > 0 && finishedMs <= context.clearedDoneBeforeMs) {
      return true;
    }
  }
  return false;
}

export function isStaleDoneTask(task: TaskItem, context: TaskDoneCleanupContext): boolean {
  if (!isTaskDoneStatus(task.status)) return false;
  if (isTaskDismissedByUser(task, context)) return true;
  const finishedMs = taskFinishedEpochMs(task);
  if (finishedMs <= 0) return false;
  if (
    typeof context.latestRunStartedAtMs === "number" &&
    Number.isFinite(context.latestRunStartedAtMs) &&
    finishedMs < context.latestRunStartedAtMs - 2_000
  ) {
    return true;
  }
  const staleAgeMs = context.staleAgeMs ?? DEFAULT_STALE_DONE_AGE_MS;
  if (
    typeof context.nowMs === "number" &&
    Number.isFinite(context.nowMs) &&
    staleAgeMs > 0 &&
    context.nowMs - finishedMs > staleAgeMs
  ) {
    return true;
  }
  return false;
}

export interface PartitionedTaskList {
  /** Tasks excluding explicitly cleared Done tasks and excluding stale previous-run Done tasks. */
  readonly currentTasks: ReadonlyArray<TaskItem>;
  /** Tasks excluding explicitly cleared Done tasks, but retaining previous-run Done tasks. */
  readonly allUnclearTasks: ReadonlyArray<TaskItem>;
  /** Count of previous-run stale Done tasks automatically hidden from the default view. */
  readonly hiddenStaleDoneCount: number;
  /** IDs of all Done tasks currently clearable by the user. */
  readonly clearableDoneIds: ReadonlyArray<string>;
}

export function partitionStaleDoneTasks(
  tasks: ReadonlyArray<TaskItem>,
  context: TaskDoneCleanupContext,
): PartitionedTaskList {
  const currentTasks: TaskItem[] = [];
  const allUnclearTasks: TaskItem[] = [];
  const clearableDoneIds: string[] = [];
  let hiddenStaleDoneCount = 0;

  for (const task of tasks) {
    if (isTaskDismissedByUser(task, context)) {
      continue;
    }
    allUnclearTasks.push(task);
    if (isTaskDoneStatus(task.status)) {
      clearableDoneIds.push(String(task.taskId));
      if (isStaleDoneTask(task, context)) {
        hiddenStaleDoneCount += 1;
        continue;
      }
    }
    currentTasks.push(task);
  }

  return {
    currentTasks,
    allUnclearTasks,
    hiddenStaleDoneCount,
    clearableDoneIds,
  };
}

export function filterTasks(
  tasks: ReadonlyArray<TaskItem>,
  filter: TaskManagerFilter,
  searchQuery: string,
): ReadonlyArray<TaskItem> {
  const query = searchQuery.trim().toLowerCase();
  return tasks.filter((task) => {
    if (filter === "needs_input" && task.status !== "needs_input") return false;
    if (filter === "running" && task.status !== "running" && task.status !== "queued") {
      return false;
    }
    if (filter === "done" && !isTaskDoneStatus(task.status)) return false;
    if (filter === "failed" && task.status !== "failed") return false;
    if (query.length === 0) return true;
    const haystack = [
      task.title,
      task.latestActivity ?? "",
      task.summary ?? "",
      task.errorMessage ?? "",
      task.model ?? "",
      task.status,
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(query);
  });
}

export interface TaskSummaryCounts {
  readonly total: number;
  readonly running: number;
  readonly queued: number;
  readonly needsInput: number;
  readonly done: number;
  readonly failed: number;
  readonly activeCount: number;
  readonly unreadCount: number;
  readonly badgeCount: number;
  /** Aggregate percentage only when tasks expose measured progress; null means indeterminate. */
  readonly aggregateProgressPercent: number | null;
}

export function summarizeTaskCounts(tasks: ReadonlyArray<TaskItem>): TaskSummaryCounts {
  let running = 0;
  let queued = 0;
  let needsInput = 0;
  let done = 0;
  let failed = 0;
  let unreadCount = 0;
  let progressSum = 0;
  let measuredCount = 0;

  for (const task of tasks) {
    unreadCount += task.unreadCount;
    switch (task.status) {
      case "needs_input":
        needsInput += 1;
        break;
      case "running":
        running += 1;
        break;
      case "queued":
        queued += 1;
        break;
      case "failed":
        failed += 1;
        break;
      case "completed":
      case "cancelled":
      case "interrupted":
        done += 1;
        break;
    }
    if (typeof task.progressPercent === "number" && Number.isFinite(task.progressPercent)) {
      progressSum += Math.min(100, Math.max(0, task.progressPercent));
      measuredCount += 1;
    }
  }

  const activeCount = running + queued + needsInput;
  const badgeCount = needsInput > 0 ? needsInput : activeCount > 0 ? activeCount : unreadCount;
  return {
    total: tasks.length,
    running,
    queued,
    needsInput,
    done,
    failed,
    activeCount,
    unreadCount,
    badgeCount,
    aggregateProgressPercent: measuredCount > 0 ? Math.round(progressSum / measuredCount) : null,
  };
}

export function formatTaskSummaryHeadline(
  counts: TaskSummaryCounts,
  resolve: MessageResolver = m,
): string {
  const parts: string[] = [];
  if (counts.needsInput > 0) {
    parts.push(resolve(msg`${{ count: counts.needsInput }} Needs Input`));
  }
  if (counts.running > 0 || parts.length === 0) {
    parts.push(resolve(msg`${{ count: counts.running }} Running`));
  }
  if (counts.queued > 0) {
    parts.push(resolve(msg`${{ count: counts.queued }} Queued`));
  }
  parts.push(resolve(msg`${{ count: counts.done }} Done`));
  if (counts.failed > 0) {
    parts.push(resolve(msg`${{ count: counts.failed }} Failed`));
  }
  return parts.join(" · ");
}

export function taskStatusLabel(status: TaskStatus, resolve: MessageResolver = m): string {
  switch (status) {
    case "needs_input":
      return resolve(msg("Needs Input"));
    case "running":
      return resolve(msg("Running"));
    case "queued":
      return resolve(msg("Queued"));
    case "completed":
      return resolve(msg("Done"));
    case "failed":
      return resolve(msg("Failed"));
    case "cancelled":
      return resolve(msg("Cancelled"));
    case "interrupted":
      return resolve(msg("Stopped"));
  }
}

export interface TaskOutputAvailability {
  readonly canDownload: boolean;
  readonly canShare: boolean;
  readonly canOpen: boolean;
  readonly reason: string | null;
}

export function resolveOutputAvailability(
  output: TaskOutputItem,
  options: {
    readonly offline: boolean;
    readonly canReadHostFiles: boolean;
    readonly canShare: boolean;
  },
  resolve: MessageResolver = m,
): TaskOutputAvailability {
  if (!output.exists) {
    const reason =
      output.unavailableReason === "deleted"
        ? resolve(msg("File was deleted"))
        : output.unavailableReason === "offline"
          ? resolve(msg("Offline. Reconnect to load."))
          : output.unavailableReason === "unsupported"
            ? resolve(msg("Preview unsupported"))
            : resolve(msg("File unavailable"));
    return { canDownload: false, canShare: false, canOpen: false, reason };
  }
  const hasResource = Boolean(output.assetResource || output.attachmentId || output.relativePath);
  if (!hasResource) {
    return {
      canDownload: false,
      canShare: false,
      canOpen: false,
      reason: resolve(msg("No artifact reference available")),
    };
  }
  const needsHostFilePermission =
    output.assetResource?._tag === "workspace-file" ||
    output.assetResource?._tag === "media-file" ||
    (!output.attachmentId && Boolean(output.relativePath));
  if (needsHostFilePermission && !options.canReadHostFiles) {
    return {
      canDownload: false,
      canShare: false,
      canOpen: false,
      reason: resolve(msg("Host file access not permitted")),
    };
  }
  if (options.offline) {
    return {
      canDownload: false,
      canShare: false,
      canOpen: false,
      reason: resolve(msg("Offline. Reconnect to download.")),
    };
  }
  return {
    canDownload: true,
    canShare: options.canShare,
    canOpen: output.previewable || Boolean(output.attachmentId || output.relativePath),
    reason: null,
  };
}

export type TaskReplyTarget =
  | {
      readonly addressable: true;
      readonly taskId: NodeId;
      readonly targetThreadId: ThreadId;
      readonly dispatchMode: "steer" | "auto";
    }
  | {
      readonly addressable: false;
      readonly taskId: NodeId;
      readonly reason: string;
    };

/**
 * Strictly routes task replies by the selected task's own childThreadId.
 * Never falls back to managerThreadId or another thread.
 */
export function resolveTaskReplyTarget(
  task: TaskItem,
  resolve: MessageResolver = m,
): TaskReplyTarget {
  if (task.childThreadId === null) {
    return {
      addressable: false,
      taskId: task.taskId,
      reason: resolve(msg("Read-only provider subagent cannot receive direct replies.")),
    };
  }
  return {
    addressable: true,
    taskId: task.taskId,
    targetThreadId: task.childThreadId,
    dispatchMode: task.status === "running" || task.status === "needs_input" ? "steer" : "auto",
  };
}

export function formatTaskBytes(sizeBytes: number | null): string | null {
  if (sizeBytes === null || !Number.isFinite(sizeBytes) || sizeBytes < 0) return null;
  if (sizeBytes < 1024) return `${Math.round(sizeBytes)} B`;
  const kb = sizeBytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(1)} GB`;
}

export function formatCompactTaskConfirmationLine(
  input: {
    readonly title: string;
    readonly status: TaskStatus;
    readonly detail?: string | null | undefined;
  },
  resolve: MessageResolver = m,
): string {
  const cleanTitle = input.title.trim() || resolve(msg("Delegated task"));
  const cleanDetail = input.detail?.replace(/\s+/gu, " ").trim() || null;
  switch (input.status) {
    case "completed":
      return cleanDetail
        ? `${cleanTitle}: ${cleanDetail}`
        : resolve(msg`${{ title: cleanTitle }} completed.`);
    case "failed":
      return cleanDetail
        ? resolve(msg`${{ title: cleanTitle }} failed: ${{ detail: cleanDetail }}`)
        : resolve(msg`${{ title: cleanTitle }} failed.`);
    case "needs_input":
      return resolve(msg`${{ title: cleanTitle }} needs your input.`);
    case "queued":
      return resolve(msg`${{ title: cleanTitle }} queued.`);
    case "running":
      return cleanDetail
        ? `${cleanTitle}: ${cleanDetail}`
        : resolve(msg`${{ title: cleanTitle }} started.`);
    case "cancelled":
    case "interrupted":
      return resolve(msg`${{ title: cleanTitle }} stopped.`);
  }
}

function connectionStaleReason(
  phase: EnvironmentConnectionPhase | null | undefined,
): "offline" | "disconnected" | "reconnecting" | undefined {
  if (phase === undefined || phase === null || phase === "connected") return undefined;
  if (phase === "reconnecting" || phase === "connecting") return "reconnecting";
  return "disconnected";
}

function mapSubagentStatusToTaskStatus(
  subagent: OrchestrationV2Subagent,
  childShell: OrchestrationV2ThreadShell | undefined,
  hasPendingInput: boolean,
): TaskStatus {
  if (hasPendingInput) return "needs_input";
  const live: string = childShell?.activityRunStatus ?? subagent.status;
  switch (live) {
    case "pending":
    case "preparing":
    case "queued":
    case "starting":
      return "queued";
    case "running":
    case "waiting":
      return "running";
    case "completed":
    case "idle":
      return "completed";
    case "failed":
      return "failed";
    case "cancelled":
      return "cancelled";
    case "interrupted":
    case "rolled_back":
      return "interrupted";
    default:
      return "running";
  }
}

function deriveMeasuredWorkflowProgress(
  subagent: OrchestrationV2Subagent,
  status: TaskStatus,
  resolve: MessageResolver = m,
): { readonly percent: number | null; readonly label: string | null } {
  if (status === "completed") {
    return { percent: 100, label: resolve(msg("Completed")) };
  }
  const agents = subagent.workflow?.agents;
  if (agents && agents.length > 0) {
    const doneCount = agents.filter(
      (agent) => agent.state === "completed" || agent.state === "failed",
    ).length;
    const percent = Math.round((doneCount / agents.length) * 100);
    return {
      percent,
      label: resolve(msg`${{ done: doneCount }}/${{ total: agents.length }} steps`),
    };
  }
  return { percent: null, label: subagent.progress ?? null };
}

function firstLine(text: string | null | undefined): string | null {
  if (!text) return null;
  const line = text
    .split(/\r?\n/u)
    .map((part) => part.trim())
    .find((part) => part.length > 0);
  return line ?? null;
}

function toIsoDateTime(value: DateTime.Utc | null | undefined, fallback: IsoDateTime): IsoDateTime {
  if (value === null || value === undefined) return fallback;
  return DateTime.formatIso(value) as IsoDateTime;
}

function shellPendingRequestCounts(shell: OrchestrationV2ThreadShell | undefined): {
  readonly questionCount: number;
  readonly approvalCount: number;
} {
  const kind = shell?.pendingRuntimeRequest?.kind;
  if (kind === undefined) return { questionCount: 0, approvalCount: 0 };
  if (kind === "user_input") return { questionCount: 1, approvalCount: 0 };
  if (kind === "auth_refresh" || kind === "dynamic_tool_call") {
    return { questionCount: 0, approvalCount: 0 };
  }
  return { questionCount: 0, approvalCount: 1 };
}

export function deriveTasksFromThreadProjection(
  input: {
    readonly managerThreadId: ThreadId;
    readonly projection: Pick<OrchestrationV2ThreadProjection, "thread" | "subagents"> | null;
    readonly pendingBackgroundTasks?:
      | ReadonlyArray<OrchestrationV2PendingBackgroundTask>
      | undefined;
    readonly childShellsById?: ReadonlyMap<ThreadId, OrchestrationV2ThreadShell> | undefined;
    readonly childApprovals?: ReadonlyArray<ChildThreadApproval> | undefined;
    readonly connectionPhase?: EnvironmentConnectionPhase | null | undefined;
    readonly fallbackUpdatedAt?: IsoDateTime | undefined;
  },
  resolve: MessageResolver = m,
): ReadonlyArray<TaskItem> {
  const staleReason = connectionStaleReason(input.connectionPhase);
  const stale = staleReason !== undefined;
  const fallbackIso = (input.fallbackUpdatedAt ?? "1970-01-01T00:00:00.000Z") as IsoDateTime;
  const approvalsByThreadId = new Map<ThreadId, number>();
  for (const entry of input.childApprovals ?? []) {
    approvalsByThreadId.set(
      entry.thread.threadId,
      (approvalsByThreadId.get(entry.thread.threadId) ?? 0) + 1,
    );
  }

  const tasksById = new Map<string, TaskItem>();
  for (const subagent of input.projection?.subagents ?? []) {
    const childShell =
      subagent.childThreadId !== null
        ? input.childShellsById?.get(subagent.childThreadId)
        : undefined;
    const approvalCount =
      subagent.childThreadId !== null ? (approvalsByThreadId.get(subagent.childThreadId) ?? 0) : 0;
    const shellPending = shellPendingRequestCounts(childShell);
    const questionCount = shellPending.questionCount;
    const shellApprovalCount = Math.max(approvalCount, shellPending.approvalCount);
    const hasPendingInput = shellApprovalCount > 0 || questionCount > 0;
    const status = mapSubagentStatusToTaskStatus(subagent, childShell, hasPendingInput);
    const { percent, label } = deriveMeasuredWorkflowProgress(subagent, status, resolve);
    const title =
      subagent.title?.trim() ||
      childShell?.title?.trim() ||
      firstLine(subagent.prompt)?.slice(0, 80) ||
      resolve(msg("Delegated task"));
    const latestActivity =
      status === "failed"
        ? firstLine(subagent.result)
        : (firstLine(subagent.progress) ?? firstLine(subagent.result));

    tasksById.set(String(subagent.id), {
      taskId: subagent.id,
      managerThreadId: input.managerThreadId,
      childThreadId: subagent.childThreadId,
      remoteChild: subagent.remoteChild,
      title,
      status,
      progressPercent: percent,
      progressLabel: label,
      latestActivity,
      summary: subagent.result,
      errorMessage: status === "failed" ? (subagent.result ?? resolve(msg("Task failed"))) : null,
      providerInstanceId: subagent.providerInstanceId,
      model: subagent.modelSelection?.model ?? subagent.model,
      executedModel: subagent.model,
      outputCount: 0,
      pendingQuestionCount: questionCount,
      pendingApprovalCount: shellApprovalCount,
      unreadCount: hasPendingInput ? shellApprovalCount + questionCount : 0,
      startedAt: subagent.startedAt
        ? (DateTime.formatIso(subagent.startedAt) as IsoDateTime)
        : null,
      completedAt: subagent.completedAt
        ? (DateTime.formatIso(subagent.completedAt) as IsoDateTime)
        : null,
      updatedAt: toIsoDateTime(subagent.updatedAt, fallbackIso),
      stale,
      staleReason,
    });
  }

  for (const bg of input.pendingBackgroundTasks ?? []) {
    const key = String(bg.taskId);
    if (tasksById.has(key)) continue;
    const childThreadId = bg.kind === "subagent" ? (bg.childThreadId ?? null) : null;
    const childShell = childThreadId ? input.childShellsById?.get(childThreadId) : undefined;
    const shellPending = shellPendingRequestCounts(childShell);
    const hasPendingInput = shellPending.questionCount > 0 || shellPending.approvalCount > 0;
    tasksById.set(key, {
      taskId: bg.taskId as unknown as NodeId,
      managerThreadId: input.managerThreadId,
      childThreadId,
      title: bg.description?.trim() || bg.kind.replaceAll("_", " "),
      status: hasPendingInput ? "needs_input" : "running",
      progressPercent: null,
      progressLabel: null,
      latestActivity: bg.description?.trim() ?? null,
      summary: null,
      errorMessage: null,
      providerInstanceId: (childShell?.modelSelection.instanceId ??
        input.projection?.thread.modelSelection.instanceId ??
        "default") as ProviderInstanceId,
      model: childShell?.modelSelection.model ?? null,
      executedModel: null,
      outputCount: 0,
      pendingQuestionCount: shellPending.questionCount,
      pendingApprovalCount: shellPending.approvalCount,
      unreadCount: hasPendingInput ? shellPending.questionCount + shellPending.approvalCount : 0,
      startedAt: null,
      completedAt: null,
      updatedAt: fallbackIso,
      stale,
      staleReason,
    });
  }

  return sortTasksByPriority([...tasksById.values()]);
}

function classifyOutputKind(mimeType: string | null, name: string): TaskOutputKind {
  const mime = (mimeType ?? "").toLowerCase();
  if (mime.startsWith("image/") || /\.(png|jpe?g|webp|gif|svg|avif)$/iu.test(name)) {
    return "image";
  }
  if (mime.startsWith("video/") || /\.(mp4|mov|webm|mkv|m4v)$/iu.test(name)) {
    return "video";
  }
  if (mime === "text/html" || /\.html?$/iu.test(name)) {
    return "artifact";
  }
  if (
    mime === "application/pdf" ||
    mime.startsWith("text/") ||
    /\.(pdf|md|txt|docx?|csv|json)$/iu.test(name)
  ) {
    return "document";
  }
  return "file";
}

function attachmentToOutputItem(
  task: TaskItem,
  threadId: ThreadId,
  attachment: ChatAttachment,
  createdAt: IsoDateTime,
  offline: boolean,
): TaskOutputItem {
  const mimeType = attachment.mimeType ?? null;
  const kind = classifyOutputKind(mimeType, attachment.name);
  const sizeBytes = typeof attachment.sizeBytes === "number" ? attachment.sizeBytes : null;
  const attachmentId = attachment.id;
  const assetResource: AssetResource = {
    _tag: "attachment",
    attachmentId,
    fileName: attachment.name,
    mimeType: mimeType ?? "application/octet-stream",
    disposition: "inline",
  };
  return {
    id: `attachment:${attachmentId}`,
    taskId: task.taskId,
    threadId,
    kind,
    name: attachment.name,
    mimeType,
    sizeBytes,
    exists: !offline,
    unavailableReason: offline ? "offline" : undefined,
    assetResource,
    previewable: kind === "image" || kind === "video" || kind === "artifact" || kind === "document",
    attachmentId,
    createdAt,
  };
}

function isActiveRunStatus(status: string | null | undefined): boolean {
  return (
    status === "preparing" ||
    status === "queued" ||
    status === "starting" ||
    status === "running" ||
    status === "waiting"
  );
}

function isActiveTurnItemStatus(status: string | null | undefined): boolean {
  return status === "pending" || status === "running" || status === "in_progress";
}

function deriveMeasuredPlanProgress(
  plans: ReadonlyArray<OrchestrationV2PlanArtifact> | undefined,
  resolve: MessageResolver = m,
): { readonly percent: number | null; readonly label: string | null } {
  if (!plans || plans.length === 0) return { percent: null, label: null };
  const todos = plans.filter(
    (plan): plan is Extract<OrchestrationV2PlanArtifact, { readonly kind: "todo_list" }> =>
      plan.kind === "todo_list" && plan.steps.length > 0 && plan.status !== "superseded",
  );
  const latest = todos.at(-1);
  if (!latest) return { percent: null, label: null };
  const total = latest.steps.length;
  const completed = latest.steps.filter((step) => step.status === "completed").length;
  const activeStep = latest.steps.find((step) => step.status === "running");
  return {
    percent: Math.round((completed / total) * 100),
    label: activeStep?.text ?? resolve(msg`${{ done: completed }}/${{ total }} steps`),
  };
}

function describeActiveTurnItem(
  item: OrchestrationV2TurnItem,
  resolve: MessageResolver = m,
): string | null {
  switch (item.type) {
    case "command_execution": {
      const cmd = firstLine(item.input)?.slice(0, 80);
      return cmd ? resolve(msg`Running ${{ command: cmd }}`) : resolve(msg("Running command…"));
    }
    case "dynamic_tool": {
      const name = item.toolName?.trim();
      if (name === "html_render") return resolve(msg("Rendering interactive view…"));
      return name ? resolve(msg`Using ${{ tool: name }}…`) : resolve(msg("Running tool…"));
    }
    case "file_change":
      return resolve(msg`Editing ${{ file: item.fileName }}…`);
    case "file_search":
      return item.pattern
        ? resolve(msg`Searching ${{ pattern: item.pattern.slice(0, 60) }}…`)
        : resolve(msg("Searching files…"));
    case "web_search": {
      const q = item.patterns?.[0]?.trim().slice(0, 60);
      return q ? resolve(msg`Searching web: ${{ query: q }}…`) : resolve(msg("Searching web…"));
    }
    case "reasoning": {
      const line = firstLine(item.text)?.slice(0, 80);
      return line ? resolve(msg`Thinking: ${{ detail: line }}`) : resolve(msg("Thinking…"));
    }
    case "assistant_message": {
      const line = firstLine(item.text)?.slice(0, 80);
      return line ? line : resolve(msg("Responding…"));
    }
    case "compaction":
      return resolve(msg("Compacting context…"));
    default:
      return null;
  }
}

function findLatestActiveMainTurnItem(
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
  activeRunId: OrchestrationV2Run["id"] | null,
): OrchestrationV2TurnItem | null {
  for (let index = turnItems.length - 1; index >= 0; index -= 1) {
    const item = turnItems[index]!;
    if (activeRunId !== null && item.runId !== null && item.runId !== activeRunId) {
      continue;
    }
    if (
      item.type === "subagent" ||
      item.type === "user_message" ||
      item.type === "checkpoint" ||
      item.type === "system_notice"
    ) {
      continue;
    }
    const streaming =
      (item.type === "reasoning" || item.type === "assistant_message") && item.streaming === true;
    if (streaming || isActiveTurnItemStatus(item.status)) {
      return item;
    }
  }
  return null;
}

/**
 * Synthesizes an honest live `TaskItem` for an active main-thread turn (Working / Thinking /
 * executing tools / awaiting approval or question) so main-thread work always appears as
 * Running (or Needs Input) in FloatingTaskManager alongside any delegated subagent tasks.
 */
export function deriveMainThreadActiveTask(
  input: {
    readonly managerThreadId: ThreadId;
    readonly managerShell: OrchestrationV2ThreadShell | null | undefined;
    readonly projection:
      | Pick<
          OrchestrationV2ThreadProjection,
          "thread" | "runs" | "turnItems" | "messages" | "runtimeRequests" | "plans"
        >
      | null
      | undefined;
    readonly fallbackTitle?: string | null | undefined;
    readonly activeThreadBusy?: boolean | undefined;
    readonly isCompacting?: boolean | undefined;
    readonly hasActiveDelegatedTasks?: boolean | undefined;
    readonly connectionPhase?: EnvironmentConnectionPhase | null | undefined;
    readonly fallbackUpdatedAt?: IsoDateTime | undefined;
  },
  resolve: MessageResolver = m,
): TaskItem | null {
  const { managerShell, projection } = input;
  const staleReason = connectionStaleReason(input.connectionPhase);
  const stale = staleReason !== undefined;
  const fallbackIso = (input.fallbackUpdatedAt ?? new Date().toISOString()) as IsoDateTime;

  const pendingRequests = projection ? derivePendingThreadRequests(projection) : null;
  const shellPending = shellPendingRequestCounts(managerShell ?? undefined);
  const pendingApprovalCount = Math.max(
    pendingRequests?.approvals.length ?? 0,
    shellPending.approvalCount,
  );
  const pendingQuestionCount = Math.max(
    pendingRequests?.userInputs.length ?? 0,
    shellPending.questionCount,
  );
  const hasPendingInput = pendingApprovalCount > 0 || pendingQuestionCount > 0;

  const activeRun = projection?.runs.findLast((run) => isActiveRunStatus(run.status)) ?? null;
  const shellLiveStatus = managerShell?.activityRunStatus ?? managerShell?.status ?? null;
  const shellActive =
    isActiveRunStatus(shellLiveStatus) ||
    (managerShell?.activeRunId !== null &&
      managerShell?.activeRunId !== undefined &&
      shellLiveStatus !== "completed" &&
      shellLiveStatus !== "failed" &&
      shellLiveStatus !== "cancelled" &&
      shellLiveStatus !== "interrupted" &&
      shellLiveStatus !== "rolled_back");

  const activeTurnItem = projection
    ? findLatestActiveMainTurnItem(
        projection.turnItems,
        activeRun?.id ?? managerShell?.activeRunId ?? null,
      )
    : null;

  const mainThreadIsActive =
    hasPendingInput ||
    activeRun !== null ||
    shellActive ||
    activeTurnItem !== null ||
    input.activeThreadBusy === true ||
    input.isCompacting === true;

  if (!mainThreadIsActive) {
    return null;
  }

  // If the manager thread is purely blocked waiting on already-visible delegated child tasks
  // and has no active tool/thinking/streaming turn item or direct user request of its own,
  // avoid showing a redundant "waiting" row.
  if (
    managerShell?.blockedOnThreadWait === true &&
    input.hasActiveDelegatedTasks === true &&
    !hasPendingInput &&
    activeTurnItem === null &&
    input.isCompacting !== true
  ) {
    return null;
  }

  const effectiveRawStatus = activeRun?.status ?? shellLiveStatus ?? "running";
  const status: TaskStatus = hasPendingInput
    ? "needs_input"
    : effectiveRawStatus === "queued" && activeTurnItem === null && !input.isCompacting
      ? "queued"
      : "running";

  const planProgress = deriveMeasuredPlanProgress(projection?.plans, resolve);
  const latestApproval = pendingRequests?.approvals[0];
  const latestQuestion = pendingRequests?.userInputs[0];
  const itemActivity = activeTurnItem ? describeActiveTurnItem(activeTurnItem, resolve) : null;
  const latestActivity = hasPendingInput
    ? (latestApproval?.reason ??
      latestApproval?.detail ??
      latestQuestion?.questions[0]?.question ??
      resolve(msg("Waiting for your input")))
    : input.isCompacting
      ? resolve(msg("Compacting context…"))
      : (itemActivity ??
        planProgress.label ??
        (effectiveRawStatus === "preparing"
          ? resolve(msg("Preparing workspace…"))
          : effectiveRawStatus === "queued"
            ? resolve(msg("Queued…"))
            : resolve(msg("Working…"))));

  const title =
    managerShell?.title?.trim() ||
    projection?.thread.title?.trim() ||
    input.fallbackTitle?.trim() ||
    resolve(msg("Current thread"));

  const startedAt = activeRun?.startedAt
    ? (DateTime.formatIso(activeRun.startedAt) as IsoDateTime)
    : managerShell?.activityRunStartedAt
      ? (DateTime.formatIso(managerShell.activityRunStartedAt) as IsoDateTime)
      : managerShell?.latestRunStartedAt
        ? (DateTime.formatIso(managerShell.latestRunStartedAt) as IsoDateTime)
        : null;

  const updatedAt = activeTurnItem
    ? (DateTime.formatIso(activeTurnItem.updatedAt) as IsoDateTime)
    : managerShell?.updatedAt
      ? (DateTime.formatIso(managerShell.updatedAt) as IsoDateTime)
      : fallbackIso;

  return {
    taskId: makeMainThreadTaskId(input.managerThreadId),
    managerThreadId: input.managerThreadId,
    childThreadId: input.managerThreadId,
    title,
    status,
    progressPercent: planProgress.percent,
    progressLabel: planProgress.label,
    latestActivity,
    summary: null,
    errorMessage: null,
    providerInstanceId: (activeRun?.providerInstanceId ??
      managerShell?.modelSelection.instanceId ??
      projection?.thread.modelSelection.instanceId ??
      "default") as ProviderInstanceId,
    model:
      activeRun?.modelSelection.model ??
      managerShell?.modelSelection.model ??
      projection?.thread.modelSelection.model ??
      null,
    executedModel: null,
    outputCount: 0,
    pendingQuestionCount,
    pendingApprovalCount,
    unreadCount: hasPendingInput ? pendingApprovalCount + pendingQuestionCount : 0,
    startedAt,
    completedAt: null,
    updatedAt,
    stale,
    staleReason,
  };
}

export function deriveLatestRunStartedAtMs(input: {
  readonly managerShell: OrchestrationV2ThreadShell | null | undefined;
  readonly projection: Pick<OrchestrationV2ThreadProjection, "runs"> | null | undefined;
}): number | null {
  const latestRun = input.projection?.runs.at(-1);
  if (latestRun) {
    const dt = latestRun.startedAt ?? latestRun.requestedAt;
    if (dt) {
      const ms = DateTime.toEpochMillis(dt);
      if (Number.isFinite(ms)) return ms;
    }
  }
  const shellDt =
    input.managerShell?.activityRunStartedAt ??
    input.managerShell?.latestRunStartedAt ??
    input.managerShell?.latestRunRequestedAt ??
    null;
  if (shellDt) {
    const ms = DateTime.toEpochMillis(shellDt);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

function summarizeTurnItemLog(
  item: OrchestrationV2TurnItem,
  resolve: MessageResolver = m,
): {
  readonly level: TaskLogEntry["level"];
  readonly summary: string;
  readonly detail: string | null;
} | null {
  switch (item.type) {
    case "command_execution":
      return {
        level: item.status === "failed" ? "error" : "info",
        summary: item.input.trim().slice(0, 140) || resolve(msg("Command execution")),
        detail: item.output ? firstLine(item.output) : null,
      };
    case "file_change": {
      const changedPaths =
        item.changes && item.changes.length > 0
          ? item.changes.map((change) => change.path)
          : [item.fileName];
      return {
        level: item.status === "failed" ? "error" : "info",
        summary: resolve(msg`Updated ${{ file: item.fileName }}`),
        detail: changedPaths.slice(0, 3).join(", ") || null,
      };
    }
    case "dynamic_tool":
      return {
        level: item.status === "failed" ? "error" : "info",
        summary: item.toolName ?? resolve(msg("Tool call")),
        detail: item.status === "failed" ? resolve(msg("Tool call failed")) : null,
      };
    case "file_search":
      return {
        level: item.status === "failed" ? "error" : "info",
        summary: item.pattern
          ? resolve(msg`Searched files: ${{ pattern: item.pattern.slice(0, 80) }}`)
          : resolve(msg("Searched files")),
        detail: null,
      };
    case "web_search":
      return {
        level: item.status === "failed" ? "error" : "info",
        summary: item.patterns?.[0]
          ? resolve(msg`Web search: ${{ query: item.patterns[0].slice(0, 80) }}`)
          : resolve(msg("Web search")),
        detail: null,
      };
    case "reasoning": {
      const line = firstLine(item.text);
      return {
        level: "progress",
        summary: line
          ? resolve(msg`Thinking: ${{ detail: line.slice(0, 120) }}`)
          : resolve(msg("Thinking…")),
        detail: null,
      };
    }
    case "compaction":
      return {
        level: "progress",
        summary: resolve(msg("Compacting context")),
        detail: item.summary ? firstLine(item.summary) : null,
      };
    case "assistant_message": {
      const line = firstLine(item.text);
      if (!line) return null;
      return {
        level: "progress",
        summary: line.slice(0, 160),
        detail: null,
      };
    }
    case "error":
      return {
        level: "error",
        summary: item.failure.message,
        detail: null,
      };
    default:
      return null;
  }
}

export function deriveTaskDetailFromProjection(
  input: {
    readonly task: TaskItem;
    readonly childProjection: Pick<
      OrchestrationV2ThreadProjection,
      "messages" | "turnItems" | "runtimeRequests"
    > | null;
    readonly childApprovals?: ReadonlyArray<ChildThreadApproval> | undefined;
    readonly canOperateThread: boolean;
    readonly offline: boolean;
  },
  resolve: MessageResolver = m,
): TaskDetail {
  const { task, childProjection } = input;
  const targetThreadId = task.childThreadId ?? task.managerThreadId;
  const outputsById = new Map<string, TaskOutputItem>();
  const logs: TaskLogEntry[] = [];

  if (childProjection) {
    for (const message of childProjection.messages) {
      const createdAt = DateTime.formatIso(message.createdAt) as IsoDateTime;
      for (const attachment of message.attachments) {
        const output = attachmentToOutputItem(
          task,
          targetThreadId,
          attachment,
          createdAt,
          input.offline,
        );
        outputsById.set(output.id, output);
      }
    }

    for (const item of childProjection.turnItems) {
      const timestamp = DateTime.formatIso(item.updatedAt) as IsoDateTime;
      if (item.type === "dynamic_tool" && item.status === "completed") {
        const render = htmlRenderFromToolItem(item);
        if (render) {
          const id = `html-render:${render.attachmentId}`;
          const fileName = htmlRenderFileName(render.title);
          outputsById.set(id, {
            id,
            taskId: task.taskId,
            threadId: targetThreadId,
            kind: "artifact",
            name: render.title,
            mimeType: "text/html",
            sizeBytes: null,
            exists: !input.offline,
            unavailableReason: input.offline ? "offline" : undefined,
            assetResource: {
              _tag: "attachment",
              attachmentId: render.attachmentId,
              fileName,
              mimeType: "text/html",
              disposition: "inline",
            },
            previewable: true,
            attachmentId: render.attachmentId,
            createdAt: timestamp,
          });
        }
      }
      if (item.type === "file_change") {
        const paths =
          item.changes && item.changes.length > 0
            ? item.changes.map((change) => change.path)
            : [item.fileName];
        for (const path of paths) {
          const id = `file:${path}`;
          if (!outputsById.has(id)) {
            const name = path.split(/[\\/]/u).pop() ?? path;
            const kind = classifyOutputKind(null, name);
            outputsById.set(id, {
              id,
              taskId: task.taskId,
              threadId: targetThreadId,
              kind,
              name,
              mimeType: null,
              sizeBytes: null,
              exists: !input.offline,
              unavailableReason: input.offline ? "offline" : undefined,
              previewable: kind === "image" || kind === "document" || kind === "artifact",
              relativePath: path,
              createdAt: timestamp,
            });
          }
        }
      }

      const logSummary = summarizeTurnItemLog(item, resolve);
      if (logSummary) {
        logs.push({
          id: `item:${item.id}`,
          taskId: task.taskId,
          timestamp,
          level: logSummary.level,
          summary: logSummary.summary,
          detail: logSummary.detail,
          itemId: item.id,
        });
      }
    }
  }

  if (logs.length === 0 && (task.latestActivity || task.summary || task.errorMessage)) {
    logs.push({
      id: `status:${task.taskId}`,
      taskId: task.taskId,
      timestamp: task.updatedAt,
      level: task.status === "failed" ? "error" : "progress",
      summary:
        task.errorMessage ??
        task.latestActivity ??
        task.summary ??
        taskStatusLabel(task.status, resolve),
      detail: null,
      itemId: null,
    });
  }

  const approvalsById = new Map<RuntimeRequestId, TaskApprovalItem>();
  const pendingRequests = childProjection ? derivePendingThreadRequests(childProjection) : null;
  if (pendingRequests) {
    for (const approval of pendingRequests.approvals) {
      approvalsById.set(approval.requestId, {
        requestId: approval.requestId,
        taskId: task.taskId,
        threadId: targetThreadId,
        runId: null,
        kind: approval.requestKind,
        title: approval.reason ?? approval.detail ?? resolve(msg("Approval required")),
        detail: approval.detail ?? null,
        status: "pending",
        createdAt: approval.createdAt as IsoDateTime,
        canApprove: input.canOperateThread && approval.responseCapability === "live",
      });
    }
  }
  for (const childApproval of input.childApprovals ?? []) {
    if (task.childThreadId === null || childApproval.thread.threadId !== task.childThreadId) {
      continue;
    }
    const { approval } = childApproval;
    if (!approvalsById.has(approval.requestId)) {
      approvalsById.set(approval.requestId, {
        requestId: approval.requestId,
        taskId: task.taskId,
        threadId: childApproval.thread.threadId,
        runId: null,
        kind: approval.requestKind,
        title: approval.reason ?? approval.detail ?? resolve(msg("Approval required")),
        detail: approval.detail ?? null,
        status: "pending",
        createdAt: approval.createdAt as IsoDateTime,
        canApprove: input.canOperateThread && approval.responseCapability === "live",
      });
    }
  }

  const questions: TaskQuestionItem[] = (pendingRequests?.userInputs ?? []).map((request) => ({
    requestId: request.requestId,
    taskId: task.taskId,
    threadId: targetThreadId,
    status: "pending",
    questions: request.questions,
    createdAt: request.createdAt as IsoDateTime,
    canRespond: input.canOperateThread && request.responseCapability === "live",
  }));

  const outputs = [...outputsById.values()];
  const approvals = [...approvalsById.values()];

  return {
    task: {
      ...task,
      outputCount: Math.max(task.outputCount, outputs.length),
      pendingApprovalCount: Math.max(task.pendingApprovalCount, approvals.length),
      pendingQuestionCount: Math.max(task.pendingQuestionCount, questions.length),
      status: approvals.length > 0 || questions.length > 0 ? "needs_input" : task.status,
    },
    outputs,
    logs: logs.slice(-60),
    questions,
    approvals,
    lastEventSequence: 0,
  };
}

/**
 * Prefers live task manager RPC state once hydrated, falling back to local thread projection
 * derivation when offline or before the first stream snapshot lands.
 */
export function resolveEffectiveTasks(
  liveState: TaskManagerPanelState | null,
  fallbackTasks: ReadonlyArray<TaskItem>,
  offline: boolean,
  mainThreadTask?: TaskItem | null,
): ReadonlyArray<TaskItem> {
  const baseTasks =
    liveState === null || liveState.lastUpdatedAt === null
      ? fallbackTasks
      : offline
        ? selectSortedTasks(liveState).map((task) =>
            task.stale ? task : { ...task, stale: true, staleReason: "offline" as const },
          )
        : selectSortedTasks(liveState);

  if (!mainThreadTask) {
    return baseTasks;
  }
  const withoutDuplicate = baseTasks.filter((task) => task.taskId !== mainThreadTask.taskId);
  return sortTasksByPriority([mainThreadTask, ...withoutDuplicate]);
}

/**
 * Prefers live `orchestration.taskManager.getTaskDetail` payload when available and reconciles
 * newer live stream task metadata; falls back to local projection detail while loading or offline.
 */
export function resolveEffectiveTaskDetail(input: {
  readonly liveDetail: TaskDetail | null;
  readonly fallbackDetail: TaskDetail | null;
  readonly selectedTask: TaskItem | null;
  readonly liveLastEventSequence: number;
}): TaskDetail | null {
  const { liveDetail, fallbackDetail, selectedTask, liveLastEventSequence } = input;
  if (selectedTask === null) return null;
  if (liveDetail === null || liveDetail.task.taskId !== selectedTask.taskId) {
    return fallbackDetail;
  }
  if (liveLastEventSequence > liveDetail.lastEventSequence) {
    return {
      ...liveDetail,
      task: {
        ...liveDetail.task,
        ...selectedTask,
        outputCount: Math.max(selectedTask.outputCount, liveDetail.outputs.length),
        pendingApprovalCount: Math.max(
          selectedTask.pendingApprovalCount,
          liveDetail.approvals.length,
        ),
        pendingQuestionCount: Math.max(
          selectedTask.pendingQuestionCount,
          liveDetail.questions.length,
        ),
      },
      lastEventSequence: liveLastEventSequence,
    };
  }
  return liveDetail;
}
