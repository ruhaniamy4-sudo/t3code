import type {
  AssetResource,
  ChatAttachment,
  IsoDateTime,
  NodeId,
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2RemoteTaskChild,
  OrchestrationV2Subagent,
  OrchestrationV2ThreadShell,
  OrchestrationV2TurnItem,
  OrchestrationV2UserInputQuestion,
  ProviderInstanceId,
  ProviderRequestKind,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import {
  derivePendingThreadRequests,
  type ChildThreadApproval,
} from "@t3tools/client-runtime/state/thread-requests";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-react";

import { m, type MessageResolver } from "~/i18n/messages";

export type TaskStatus =
  | "queued"
  | "running"
  | "needs_input"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted";

export type TaskOutputKind = "image" | "video" | "document" | "artifact" | "file";

export interface TaskItem {
  readonly taskId: NodeId;
  readonly managerThreadId: ThreadId;
  readonly childThreadId: ThreadId | null;
  readonly remoteChild?: OrchestrationV2RemoteTaskChild | undefined;
  readonly title: string;
  readonly status: TaskStatus;
  readonly progressPercent: number | null;
  readonly progressLabel: string | null;
  readonly latestActivity: string | null;
  readonly summary: string | null;
  readonly errorMessage: string | null;
  readonly providerInstanceId: ProviderInstanceId;
  readonly model: string | null;
  readonly executedModel: string | null;
  readonly outputCount: number;
  readonly pendingQuestionCount: number;
  readonly pendingApprovalCount: number;
  readonly unreadCount: number;
  readonly startedAt: IsoDateTime | null;
  readonly completedAt: IsoDateTime | null;
  readonly updatedAt: IsoDateTime;
  readonly stale: boolean;
  readonly staleReason?: "offline" | "disconnected" | "reconnecting" | undefined;
}

export interface TaskOutputItem {
  readonly id: string;
  readonly taskId: NodeId;
  readonly threadId: ThreadId;
  readonly kind: TaskOutputKind;
  readonly name: string;
  readonly mimeType: string | null;
  readonly sizeBytes: number | null;
  readonly exists: boolean;
  readonly unavailableReason?: "missing" | "deleted" | "offline" | "unsupported" | undefined;
  readonly assetResource?: AssetResource | undefined;
  readonly previewable: boolean;
  readonly relativePath?: string | null | undefined;
  readonly attachmentId?: string | null | undefined;
  readonly createdAt: IsoDateTime;
}

export interface TaskLogEntry {
  readonly id: string;
  readonly taskId: NodeId;
  readonly timestamp: IsoDateTime;
  readonly level: "info" | "progress" | "warning" | "error";
  readonly summary: string;
  readonly detail?: string | null | undefined;
  readonly itemId?: TurnItemId | null | undefined;
}

export interface TaskQuestionItem {
  readonly requestId: RuntimeRequestId;
  readonly taskId: NodeId;
  readonly threadId: ThreadId;
  readonly status: "pending" | "answered" | "dismissed";
  readonly questions: ReadonlyArray<OrchestrationV2UserInputQuestion>;
  readonly createdAt: IsoDateTime;
  readonly canRespond: boolean;
}

export interface TaskApprovalItem {
  readonly requestId: RuntimeRequestId;
  readonly taskId: NodeId;
  readonly threadId: ThreadId;
  readonly runId: RunId | null;
  readonly kind: ProviderRequestKind;
  readonly title: string;
  readonly detail: string | null;
  readonly status: "pending" | "resolved" | "cancelled";
  readonly createdAt: IsoDateTime;
  readonly canApprove: boolean;
}

export interface TaskDetail {
  readonly task: TaskItem;
  readonly outputs: ReadonlyArray<TaskOutputItem>;
  readonly logs: ReadonlyArray<TaskLogEntry>;
  readonly questions: ReadonlyArray<TaskQuestionItem>;
  readonly approvals: ReadonlyArray<TaskApprovalItem>;
  readonly lastEventSequence: number;
}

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
}

export const INITIAL_TASK_MANAGER_UI_STATE: TaskManagerUiState = {
  open: false,
  view: { kind: "list" },
  filter: "all",
  searchQuery: "",
  listScrollOffset: 0,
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
    readonly projection: Pick<ThreadStructure, "thread" | "subagents"> | null;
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

function summarizeTurnItemLog(
  item: ThreadStructure["turnItems"][number] | OrchestrationV2TurnItem,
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
    case "assistant_message": {
      const text = "text" in item && typeof item.text === "string" ? item.text : null;
      const line = firstLine(text);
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
      ThreadStructure,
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
      const timestamp = (
        "updatedAt" in item ? DateTime.formatIso(item.updatedAt) : task.updatedAt
      ) as IsoDateTime;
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
