import {
  CommandId,
  type IsoDateTime,
  MessageId,
  NodeId,
  ProviderRequestKind,
  type AssetResource,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2PlanArtifact,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2Subagent,
  type OrchestrationV2TurnItem,
  type TaskApprovalItem,
  type TaskDetail,
  type TaskItem,
  type TaskLogEntry,
  type TaskManagerAcknowledgeEventsInput,
  type TaskManagerAcknowledgeEventsResult,
  type TaskManagerAnswerQuestionInput,
  type TaskManagerAnswerQuestionResult,
  type TaskManagerGetTaskDetailInput,
  type TaskManagerListTasksInput,
  type TaskManagerListTasksResult,
  type TaskManagerReplyToTaskInput,
  type TaskManagerReplyToTaskResult,
  type TaskManagerResolveApprovalInput,
  type TaskManagerResolveApprovalResult,
  TaskManagerRpcError,
  type TaskManagerStreamItem,
  type TaskManagerSubscribeEventsInput,
  type TaskOutputItem,
  type TaskOutputKind,
  type TaskQuestionItem,
  type TaskStatus,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { resolveAttachmentPath } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { forkParked } from "../serverActivation.ts";
import * as TaskManagerEventStore from "./TaskManagerEventStore.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

const isApprovalKind = Schema.is(ProviderRequestKind);

const IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".bmp",
  ".avif",
]);
const VIDEO_EXTENSIONS = new Set([".mp4", ".webm", ".mov", ".m4v", ".mkv", ".avi"]);
const DOCUMENT_EXTENSIONS = new Set([
  ".pdf",
  ".md",
  ".txt",
  ".csv",
  ".json",
  ".xml",
  ".yaml",
  ".yml",
  ".doc",
  ".docx",
]);
const ARTIFACT_EXTENSIONS = new Set([".html", ".htm"]);

function inferMimeTypeFromName(name: string): string | null {
  const lower = name.toLowerCase();
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".")) : "";
  switch (ext) {
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".gif":
      return "image/gif";
    case ".svg":
      return "image/svg+xml";
    case ".mp4":
      return "video/mp4";
    case ".webm":
      return "video/webm";
    case ".mov":
      return "video/quicktime";
    case ".pdf":
      return "application/pdf";
    case ".html":
    case ".htm":
      return "text/html";
    case ".md":
      return "text/markdown";
    case ".json":
      return "application/json";
    case ".txt":
      return "text/plain";
    default:
      return null;
  }
}

function classifyOutputKind(name: string, mimeType: string | null): TaskOutputKind {
  const lowerMime = (mimeType ?? "").toLowerCase();
  if (lowerMime.startsWith("image/")) return "image";
  if (lowerMime.startsWith("video/")) return "video";
  if (lowerMime === "text/html") return "artifact";
  if (lowerMime === "application/pdf" || lowerMime.startsWith("text/")) return "document";
  const lower = name.toLowerCase();
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".")) : "";
  if (IMAGE_EXTENSIONS.has(ext)) return "image";
  if (VIDEO_EXTENSIONS.has(ext)) return "video";
  if (ARTIFACT_EXTENSIONS.has(ext)) return "artifact";
  if (DOCUMENT_EXTENSIONS.has(ext)) return "document";
  return "file";
}

function isPreviewableKind(kind: TaskOutputKind, mimeType: string | null): boolean {
  if (kind === "image" || kind === "video" || kind === "artifact") return true;
  if (kind === "document" && (mimeType === "application/pdf" || mimeType?.startsWith("text/"))) {
    return true;
  }
  return false;
}

function isoUtc(value: DateTime.Utc): IsoDateTime {
  return DateTime.formatIso(value);
}

function nullableIsoUtc(value: DateTime.Utc | null): IsoDateTime | null {
  return value === null ? null : isoUtc(value);
}

/**
 * Compute real measured progress from declared todo_list steps ONLY.
 * Returns null (indeterminate) when no steps were declared — never invents percentages.
 */
export function deriveMeasuredProgress(plans: ReadonlyArray<OrchestrationV2PlanArtifact>): {
  readonly progressPercent: number | null;
  readonly progressLabel: string | null;
} {
  const todos = plans.filter(
    (plan): plan is Extract<OrchestrationV2PlanArtifact, { readonly kind: "todo_list" }> =>
      plan.kind === "todo_list" && plan.steps.length > 0 && plan.status !== "superseded",
  );
  const latestTodo = todos.at(-1);
  if (latestTodo === undefined) {
    return { progressPercent: null, progressLabel: null };
  }
  const total = latestTodo.steps.length;
  const completed = latestTodo.steps.filter((step) => step.status === "completed").length;
  const activeStep = latestTodo.steps.find((step) => step.status === "running");
  return {
    progressPercent: Math.round((completed / total) * 100),
    progressLabel: activeStep?.text ?? `${completed}/${total} steps`,
  };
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

export function sortTaskItems(tasks: ReadonlyArray<TaskItem>): ReadonlyArray<TaskItem> {
  return tasks.toSorted(
    (left, right) =>
      STATUS_PRIORITY[left.status] - STATUS_PRIORITY[right.status] ||
      Date.parse(right.updatedAt) - Date.parse(left.updatedAt) ||
      left.taskId.localeCompare(right.taskId),
  );
}

function resolveTaskStatus(input: {
  readonly subagentStatus: OrchestrationV2Subagent["status"];
  readonly latestRunStatus?: string | undefined;
  readonly pendingQuestionCount: number;
  readonly pendingApprovalCount: number;
}): TaskStatus {
  if (
    (input.pendingQuestionCount > 0 || input.pendingApprovalCount > 0) &&
    input.subagentStatus !== "completed" &&
    input.subagentStatus !== "failed" &&
    input.subagentStatus !== "cancelled" &&
    input.subagentStatus !== "interrupted"
  ) {
    return "needs_input";
  }
  switch (input.subagentStatus) {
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
      return input.latestRunStatus === "running" || input.latestRunStatus === "starting"
        ? "running"
        : "queued";
    case "running":
    case "waiting":
      return input.latestRunStatus === "queued" ? "queued" : "running";
  }
}

function summarizeTurnItemLog(item: OrchestrationV2TurnItem): TaskLogEntry | null {
  const timestamp = isoUtc(item.updatedAt);
  switch (item.type) {
    case "command_execution":
      return {
        id: item.id,
        taskId: NodeId.make(item.nodeId ?? item.id),
        timestamp,
        level: item.status === "failed" ? "error" : "progress",
        summary:
          item.title?.trim() ||
          (typeof item.input === "string" ? item.input.slice(0, 140) : "Command execution"),
        detail: item.output ?? null,
        itemId: item.id,
      };
    case "file_change": {
      const paths = [
        ...(item.changes?.map((change) => change.path) ?? []),
        ...(item.changes === undefined || item.changes.length === 0 ? [item.fileName] : []),
      ];
      const files = paths.join(", ");
      return {
        id: item.id,
        taskId: NodeId.make(item.nodeId ?? item.id),
        timestamp,
        level: item.status === "failed" ? "error" : "info",
        summary: item.title?.trim() || (files.length > 0 ? `Updated ${files}` : "File change"),
        detail: files || null,
        itemId: item.id,
      };
    }
    case "dynamic_tool":
      return {
        id: item.id,
        taskId: NodeId.make(item.nodeId ?? item.id),
        timestamp,
        level: item.status === "failed" ? "error" : "progress",
        summary: item.title?.trim() || `Tool: ${item.toolName}`,
        detail: null,
        itemId: item.id,
      };
    case "error":
      return {
        id: item.id,
        taskId: NodeId.make(item.nodeId ?? item.id),
        timestamp,
        level: "error",
        summary: item.failure.message,
        detail: item.failure.code ?? null,
        itemId: item.id,
      };
    case "system_notice":
      return {
        id: item.id,
        taskId: NodeId.make(item.nodeId ?? item.id),
        timestamp,
        level: "warning",
        summary: item.title?.trim() || item.message,
        detail: item.message,
        itemId: item.id,
      };
    case "assistant_message": {
      const text = item.text.trim();
      if (text.length === 0) return null;
      const firstLine = text.split(/[\r\n]+/, 1)[0] ?? text;
      return {
        id: item.id,
        taskId: NodeId.make(item.nodeId ?? item.id),
        timestamp,
        level: "info",
        summary: firstLine.slice(0, 180),
        detail: text.length > 180 ? text.slice(0, 1_000) : null,
        itemId: item.id,
      };
    }
    default:
      return null;
  }
}

export interface TaskManagerServiceShape {
  readonly listTasks: (
    input: TaskManagerListTasksInput,
  ) => Effect.Effect<TaskManagerListTasksResult, TaskManagerRpcError>;
  readonly getTaskDetail: (
    input: TaskManagerGetTaskDetailInput,
  ) => Effect.Effect<TaskDetail, TaskManagerRpcError>;
  readonly replyToTask: (
    input: TaskManagerReplyToTaskInput,
  ) => Effect.Effect<TaskManagerReplyToTaskResult, TaskManagerRpcError>;
  readonly resolveApproval: (
    input: TaskManagerResolveApprovalInput,
  ) => Effect.Effect<TaskManagerResolveApprovalResult, TaskManagerRpcError>;
  readonly answerQuestion: (
    input: TaskManagerAnswerQuestionInput,
  ) => Effect.Effect<TaskManagerAnswerQuestionResult, TaskManagerRpcError>;
  readonly acknowledgeEvents: (
    input: TaskManagerAcknowledgeEventsInput,
  ) => Effect.Effect<TaskManagerAcknowledgeEventsResult, TaskManagerRpcError>;
  readonly subscribeEvents: (
    input: TaskManagerSubscribeEventsInput,
  ) => Stream.Stream<TaskManagerStreamItem, TaskManagerRpcError>;
  readonly handleDomainEvent: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
  readonly start: () => Effect.Effect<void, never, Scope.Scope>;
}

export class TaskManagerService extends Context.Service<
  TaskManagerService,
  TaskManagerServiceShape
>()("t3/orchestration-v2/TaskManagerService") {}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const eventStore = yield* TaskManagerEventStore.TaskManagerEventStore;
  const fileSystem = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const projects = yield* ProjectService.ProjectService;
  const random = yield* SecureRandom.SecureRandom;

  const isRpcError = Schema.is(TaskManagerRpcError);

  const toInternalError =
    (
      message: string,
      context?: {
        readonly managerThreadId?: ThreadId | undefined;
        readonly taskId?: NodeId | undefined;
      },
    ) =>
    (cause: unknown) =>
      isRpcError(cause)
        ? cause
        : new TaskManagerRpcError({
            code: "internal_error",
            message,
            ...(context?.managerThreadId === undefined
              ? {}
              : { managerThreadId: context.managerThreadId }),
            ...(context?.taskId === undefined ? {} : { taskId: context.taskId }),
            cause,
          });

  const resolveWorkspaceBase = (thread: {
    readonly projectId: import("@t3tools/contracts").ProjectId;
    readonly worktreePath: string | null;
  }) =>
    thread.worktreePath !== null
      ? Effect.succeed(thread.worktreePath)
      : projects.getById(thread.projectId).pipe(
          Effect.map((project) => (Option.isSome(project) ? project.value.workspaceRoot : null)),
          Effect.orElseSucceed(() => null),
        );

  const inspectChildOutputs = Effect.fn("TaskManagerService.inspectChildOutputs")(function* (
    taskId: NodeId,
    childThreadId: ThreadId,
    workspaceBase: string | null,
    messages: ReadonlyArray<import("@t3tools/contracts").OrchestrationV2ConversationMessage>,
    turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
  ): Effect.fn.Return<ReadonlyArray<TaskOutputItem>> {
    const outputs: Array<TaskOutputItem> = [];
    const seenKeys = new Set<string>();

    // 1. Assistant message attachments (verified against server attachmentsDir).
    for (const message of messages) {
      if (message.role !== "assistant") continue;
      for (const attachment of message.attachments) {
        const key = `attachment:${attachment.id}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        const resolved = resolveAttachmentPath({
          attachmentsDir: serverConfig.attachmentsDir,
          attachment,
        });
        const stat =
          resolved === null
            ? null
            : yield* fileSystem.stat(resolved).pipe(Effect.orElseSucceed(() => null));
        const exists = stat !== null;
        const sizeBytes = stat === null ? attachment.sizeBytes : Number(stat.size);
        const mimeType = attachment.mimeType || inferMimeTypeFromName(attachment.name);
        const kind = classifyOutputKind(attachment.name, mimeType);
        const assetResource: AssetResource | undefined = exists
          ? {
              _tag: "attachment",
              attachmentId: attachment.id,
              fileName: attachment.name,
              ...(mimeType === null ? {} : { mimeType }),
            }
          : undefined;
        outputs.push({
          id: key,
          taskId,
          threadId: childThreadId,
          kind,
          name: attachment.name,
          mimeType,
          sizeBytes: Number.isFinite(sizeBytes) && sizeBytes >= 0 ? sizeBytes : null,
          exists,
          ...(exists ? {} : { unavailableReason: "missing" as const }),
          ...(assetResource === undefined ? {} : { assetResource }),
          previewable: exists && isPreviewableKind(kind, mimeType),
          relativePath: null,
          attachmentId: attachment.id,
          createdAt: isoUtc(message.updatedAt),
        });
      }
    }

    // 2. Workspace files created or modified by file_change turn items (strictly scoped under workspaceBase).
    const normalizedBase = workspaceBase === null ? null : pathService.resolve(workspaceBase);
    for (const item of turnItems) {
      if (item.type !== "file_change") continue;
      const changedPaths =
        item.changes !== undefined && item.changes.length > 0
          ? item.changes.map((change) => change.path)
          : [item.fileName];
      for (const filePath of changedPaths) {
        const rawPath = filePath.trim();
        if (rawPath.length === 0) continue;
        // Reject path traversal outside the workspace root.
        let relativePath: string | null = null;
        let resolvedAbsolute: string | null = null;
        if (normalizedBase !== null) {
          const candidate = pathService.isAbsolute(rawPath)
            ? pathService.resolve(rawPath)
            : pathService.resolve(normalizedBase, rawPath);
          const rel = pathService.relative(normalizedBase, candidate);
          if (!rel.startsWith("..") && !pathService.isAbsolute(rel) && rel.length > 0) {
            relativePath = rel.replaceAll("\\", "/");
            resolvedAbsolute = candidate;
          }
        }
        if (relativePath === null || resolvedAbsolute === null) continue;
        const key = `workspace-file:${relativePath}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);

        const stat = yield* fileSystem
          .stat(resolvedAbsolute)
          .pipe(Effect.orElseSucceed(() => null));
        const exists = stat !== null && stat.type === "File";
        const sizeBytes = exists ? Number(stat.size) : null;
        const name = pathService.basename(relativePath) || relativePath;
        const mimeType = inferMimeTypeFromName(name);
        const kind = classifyOutputKind(name, mimeType);
        const assetResource: AssetResource | undefined = exists
          ? kind === "image" ||
            kind === "video" ||
            kind === "artifact" ||
            mimeType === "application/pdf"
            ? { _tag: "media-file", threadId: childThreadId, path: relativePath }
            : { _tag: "workspace-file", threadId: childThreadId, path: relativePath }
          : undefined;
        outputs.push({
          id: key,
          taskId,
          threadId: childThreadId,
          kind,
          name,
          mimeType,
          sizeBytes:
            sizeBytes !== null && Number.isFinite(sizeBytes) && sizeBytes >= 0 ? sizeBytes : null,
          exists,
          ...(exists ? {} : { unavailableReason: "deleted" as const }),
          ...(assetResource === undefined ? {} : { assetResource }),
          previewable: exists && isPreviewableKind(kind, mimeType),
          relativePath,
          attachmentId: null,
          createdAt: isoUtc(item.updatedAt),
        });
      }
    }

    return outputs;
  });

  const buildTaskProjection = Effect.fn("TaskManagerService.buildTaskProjection")(function* (
    managerThreadId: ThreadId,
    subagent: OrchestrationV2Subagent,
    unreadCount: number,
    includeDetails: boolean,
  ): Effect.fn.Return<{
    readonly task: TaskItem;
    readonly outputs: ReadonlyArray<TaskOutputItem>;
    readonly logs: ReadonlyArray<TaskLogEntry>;
    readonly questions: ReadonlyArray<TaskQuestionItem>;
    readonly approvals: ReadonlyArray<TaskApprovalItem>;
  }> {
    if (subagent.childThreadId === null) {
      const status = resolveTaskStatus({
        subagentStatus: subagent.status,
        pendingQuestionCount: 0,
        pendingApprovalCount: 0,
      });
      const task: TaskItem = {
        taskId: subagent.id,
        managerThreadId,
        childThreadId: null,
        ...(subagent.remoteChild === undefined ? {} : { remoteChild: subagent.remoteChild }),
        title:
          subagent.title?.trim() ||
          subagent.prompt.split(/[\r\n]+/, 1)[0]?.slice(0, 80) ||
          "Delegated task",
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
        unreadCount,
        startedAt: nullableIsoUtc(subagent.startedAt),
        completedAt: nullableIsoUtc(subagent.completedAt),
        updatedAt: isoUtc(subagent.updatedAt),
        stale: false,
      };
      return { task, outputs: [], logs: [], questions: [], approvals: [] };
    }

    const childThreadId = subagent.childThreadId;
    const childRecords = yield* threads
      .getThreadRecords(childThreadId, [
        "runs",
        "messages",
        "turnItems",
        "runtimeRequests",
        "plans",
        "nodes",
      ])
      .pipe(Effect.orElseSucceed(() => null));

    if (childRecords === null) {
      const status = resolveTaskStatus({
        subagentStatus: subagent.status,
        pendingQuestionCount: 0,
        pendingApprovalCount: 0,
      });
      const task: TaskItem = {
        taskId: subagent.id,
        managerThreadId,
        childThreadId,
        title:
          subagent.title?.trim() ||
          subagent.prompt.split(/[\r\n]+/, 1)[0]?.slice(0, 80) ||
          "Delegated task",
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
        unreadCount,
        startedAt: nullableIsoUtc(subagent.startedAt),
        completedAt: nullableIsoUtc(subagent.completedAt),
        updatedAt: isoUtc(subagent.updatedAt),
        stale: true,
        staleReason: "disconnected",
      };
      return { task, outputs: [], logs: [], questions: [], approvals: [] };
    }

    const latestRun = childRecords.runs.toSorted((a, b) => b.ordinal - a.ordinal)[0];
    const nodeRunById = new Map(childRecords.nodes.map((node) => [node.id, node.runId]));

    const questions: Array<TaskQuestionItem> = [];
    const approvals: Array<TaskApprovalItem> = [];
    for (const request of childRecords.runtimeRequests) {
      if (request.kind === "user_input") {
        const questionItem = childRecords.turnItems.find(
          (
            item,
          ): item is Extract<OrchestrationV2TurnItem, { readonly type: "user_input_request" }> =>
            item.type === "user_input_request" && item.requestId === request.id,
        );
        questions.push({
          requestId: request.id,
          taskId: subagent.id,
          threadId: childThreadId,
          status:
            request.status === "pending"
              ? "pending"
              : request.status === "resolved"
                ? "answered"
                : "dismissed",
          questions: questionItem?.questions ?? [],
          createdAt: isoUtc(request.createdAt),
          canRespond: request.status === "pending",
        });
      } else if (isApprovalKind(request.kind)) {
        const approvalItem = childRecords.turnItems.find(
          (item): item is Extract<OrchestrationV2TurnItem, { readonly type: "approval_request" }> =>
            item.type === "approval_request" && item.requestId === request.id,
        );
        approvals.push({
          requestId: request.id,
          taskId: subagent.id,
          threadId: childThreadId,
          runId: nodeRunById.get(request.nodeId) ?? null,
          kind: request.kind,
          title: approvalItem?.title?.trim() || `Approval required (${request.kind})`,
          detail: approvalItem?.prompt ?? approvalItem?.reason ?? null,
          status:
            request.status === "pending"
              ? "pending"
              : request.status === "resolved"
                ? "resolved"
                : "cancelled",
          createdAt: isoUtc(request.createdAt),
          canApprove: request.status === "pending" && request.responseCapability.type === "live",
        });
      }
    }

    const pendingQuestionCount = questions.filter((q) => q.status === "pending").length;
    const pendingApprovalCount = approvals.filter((a) => a.status === "pending").length;
    const status = resolveTaskStatus({
      subagentStatus: subagent.status,
      latestRunStatus: latestRun?.status,
      pendingQuestionCount,
      pendingApprovalCount,
    });
    const measured = deriveMeasuredProgress(childRecords.plans);
    const workspaceBase = yield* resolveWorkspaceBase(childRecords.thread);
    const outputs = yield* inspectChildOutputs(
      subagent.id,
      childThreadId,
      workspaceBase,
      childRecords.messages,
      childRecords.turnItems,
    );

    const logs: Array<TaskLogEntry> = [];
    if (includeDetails) {
      for (const item of childRecords.turnItems) {
        const logEntry = summarizeTurnItemLog(item);
        if (logEntry !== null) {
          logs.push({ ...logEntry, taskId: subagent.id });
        }
      }
    }

    const latestAssistant = childRecords.messages
      .filter((message) => message.role === "assistant" && message.text.trim().length > 0)
      .at(-1);
    const latestError = childRecords.turnItems
      .filter(
        (item): item is Extract<OrchestrationV2TurnItem, { readonly type: "error" }> =>
          item.type === "error",
      )
      .at(-1);
    const latestPendingQuestion = questions.find((q) => q.status === "pending");
    const latestPendingApproval = approvals.find((a) => a.status === "pending");
    const latestActivity =
      latestPendingApproval?.title ??
      latestPendingQuestion?.questions[0]?.question ??
      subagent.progress ??
      measured.progressLabel ??
      latestError?.failure.message ??
      latestAssistant?.text
        .trim()
        .split(/[\r\n]+/, 1)[0]
        ?.slice(0, 160) ??
      subagent.result ??
      null;

    const latestTimestamp =
      DateTime.toEpochMillis(childRecords.thread.updatedAt) >
      DateTime.toEpochMillis(subagent.updatedAt)
        ? childRecords.thread.updatedAt
        : subagent.updatedAt;

    const task: TaskItem = {
      taskId: subagent.id,
      managerThreadId,
      childThreadId,
      title:
        subagent.title?.trim() ||
        childRecords.thread.title.trim() ||
        subagent.prompt.split(/[\r\n]+/, 1)[0]?.slice(0, 80) ||
        "Delegated task",
      status,
      progressPercent: measured.progressPercent,
      progressLabel: measured.progressLabel ?? subagent.progress ?? null,
      latestActivity,
      summary: subagent.result ?? latestAssistant?.text.trim() ?? null,
      errorMessage:
        status === "failed"
          ? (latestError?.failure.message ?? subagent.result ?? "Task failed")
          : null,
      providerInstanceId: latestRun?.providerInstanceId ?? subagent.providerInstanceId,
      model: latestRun?.modelSelection.model ?? subagent.model,
      executedModel: subagent.executedModel ?? null,
      outputCount: outputs.length,
      pendingQuestionCount,
      pendingApprovalCount,
      unreadCount,
      startedAt: nullableIsoUtc(subagent.startedAt ?? latestRun?.startedAt ?? null),
      completedAt: nullableIsoUtc(subagent.completedAt ?? latestRun?.completedAt ?? null),
      updatedAt: isoUtc(latestTimestamp),
      stale: false,
    };

    return {
      task,
      outputs,
      logs: logs.slice(-200),
      questions,
      approvals,
    };
  });

  const requireManagerTask = Effect.fn("TaskManagerService.requireManagerTask")(function* (
    managerThreadId: ThreadId,
    taskId: NodeId,
  ) {
    const managerRecords = yield* threads
      .getThreadRecords(managerThreadId, ["subagents"], { subagentIds: [taskId] })
      .pipe(
        Effect.mapError(
          () =>
            new TaskManagerRpcError({
              code: "manager_thread_not_found",
              message: `Manager thread ${managerThreadId} was not found.`,
              managerThreadId,
            }),
        ),
      );
    const task = managerRecords.subagents.find(
      (candidate) => candidate.id === taskId && candidate.threadId === managerThreadId,
    );
    if (task === undefined) {
      return yield* new TaskManagerRpcError({
        code: "task_not_found",
        message: `Task ${taskId} was not found under manager thread ${managerThreadId}.`,
        managerThreadId,
        taskId,
      });
    }
    return { managerThread: managerRecords.thread, subagent: task };
  });

  const listTasks: TaskManagerServiceShape["listTasks"] = Effect.fn("TaskManagerService.listTasks")(
    function* (input) {
      const managerRecords = yield* threads
        .getThreadRecords(input.managerThreadId, ["subagents"])
        .pipe(
          Effect.mapError(
            () =>
              new TaskManagerRpcError({
                code: "manager_thread_not_found",
                message: `Manager thread ${input.managerThreadId} was not found.`,
                managerThreadId: input.managerThreadId,
              }),
          ),
        );
      const unreadMap = yield* eventStore
        .unreadCountByTask(input.managerThreadId)
        .pipe(Effect.mapError(toInternalError("Failed to read unread counts.", input)));
      const lastEventSequence = yield* eventStore
        .latestSequence(input.managerThreadId)
        .pipe(Effect.mapError(toInternalError("Failed to read task event sequence.", input)));

      const delegated = managerRecords.subagents.filter(
        (subagent) => subagent.origin === "app_owned" || subagent.childThreadId !== null,
      );
      const projected = yield* Effect.forEach(
        delegated,
        (subagent) =>
          buildTaskProjection(
            input.managerThreadId,
            subagent,
            unreadMap.get(subagent.id) ?? 0,
            false,
          ).pipe(Effect.map(({ task }) => task)),
        { concurrency: 4 },
      );

      return {
        managerThreadId: input.managerThreadId,
        tasks: sortTaskItems(projected),
        lastEventSequence,
        updatedAt: DateTime.formatIso(yield* DateTime.now),
      };
    },
  );

  const getTaskDetail: TaskManagerServiceShape["getTaskDetail"] = Effect.fn(
    "TaskManagerService.getTaskDetail",
  )(function* (input) {
    const { subagent } = yield* requireManagerTask(input.managerThreadId, input.taskId);
    const unreadMap = yield* eventStore
      .unreadCountByTask(input.managerThreadId)
      .pipe(Effect.mapError(toInternalError("Failed to read unread counts.", input)));
    const lastEventSequence = yield* eventStore
      .latestSequence(input.managerThreadId)
      .pipe(Effect.mapError(toInternalError("Failed to read task event sequence.", input)));
    const detail = yield* buildTaskProjection(
      input.managerThreadId,
      subagent,
      unreadMap.get(subagent.id) ?? 0,
      true,
    );
    return {
      ...detail,
      lastEventSequence,
    };
  });

  const replyToTask: TaskManagerServiceShape["replyToTask"] = Effect.fn(
    "TaskManagerService.replyToTask",
  )(function* (input) {
    const { subagent } = yield* requireManagerTask(input.managerThreadId, input.taskId);
    if (subagent.childThreadId === null) {
      return yield* new TaskManagerRpcError({
        code: "task_not_local",
        message: `Task ${input.taskId} runs in a linked environment and has no local child thread.`,
        managerThreadId: input.managerThreadId,
        taskId: input.taskId,
      });
    }
    const childThreadId = subagent.childThreadId;
    const childShell = yield* threads
      .getThreadShell(childThreadId)
      .pipe(Effect.mapError(toInternalError("Failed to load child task thread.", input)));
    if (childShell === null || childShell.deletedAt !== null) {
      return yield* new TaskManagerRpcError({
        code: "task_not_found",
        message: `Child thread ${childThreadId} for task ${input.taskId} no longer exists.`,
        managerThreadId: input.managerThreadId,
        taskId: input.taskId,
      });
    }

    const commandId =
      input.commandId ?? CommandId.make(`task-reply:${input.taskId}:${yield* random.uuidV4()}`);
    const messageId =
      input.messageId ?? MessageId.make(`task-reply-msg:${input.taskId}:${yield* random.uuidV4()}`);

    const sent = yield* threads
      .sendToThread({
        projectId: childShell.projectId,
        commandId,
        threadId: childThreadId,
        messageId,
        text: input.text,
        attachments: input.attachments ?? [],
        mode: input.mode ?? "auto",
        createdBy: "user",
        creationSource: "web",
      })
      .pipe(Effect.mapError(toInternalError("Failed to send reply to task.", input)));

    const deliveryState =
      sent.turnItem?.deliveryState ??
      sent.message.deliveryState ??
      (sent.delivery === "queued" ? "queued" : "delivered");

    return {
      taskId: input.taskId,
      childThreadId,
      messageId: sent.message.id,
      runId: sent.run.id,
      deliveryState,
    };
  });

  const resolveApproval: TaskManagerServiceShape["resolveApproval"] = Effect.fn(
    "TaskManagerService.resolveApproval",
  )(function* (input) {
    const { subagent } = yield* requireManagerTask(input.managerThreadId, input.taskId);
    if (subagent.childThreadId === null) {
      return yield* new TaskManagerRpcError({
        code: "task_not_local",
        message: `Task ${input.taskId} has no local child thread for approval.`,
        managerThreadId: input.managerThreadId,
        taskId: input.taskId,
      });
    }
    const childThreadId = subagent.childThreadId;
    const { runtimeRequests } = yield* threads
      .getThreadRecords(childThreadId, ["runtimeRequests"])
      .pipe(Effect.mapError(toInternalError("Failed to load task approvals.", input)));
    const request = runtimeRequests.find((candidate) => candidate.id === input.requestId);
    if (request === undefined || !isApprovalKind(request.kind)) {
      return yield* new TaskManagerRpcError({
        code: "request_not_found",
        message: `Approval request ${input.requestId} was not found on task ${input.taskId}.`,
        managerThreadId: input.managerThreadId,
        taskId: input.taskId,
      });
    }
    if (request.status !== "pending") {
      return yield* new TaskManagerRpcError({
        code: "request_not_pending",
        message: `Approval request ${input.requestId} is already ${request.status}.`,
        managerThreadId: input.managerThreadId,
        taskId: input.taskId,
      });
    }

    const commandId =
      input.commandId ??
      CommandId.make(`task-approval:${input.taskId}:${input.requestId}:${input.decision}`);
    yield* threads
      .dispatch({
        type: "runtime-request.respond",
        commandId,
        threadId: childThreadId,
        requestId: input.requestId,
        decision: input.decision,
        ...(input.feedback === undefined ? {} : { feedback: input.feedback }),
      })
      .pipe(Effect.mapError(toInternalError("Failed to submit approval decision.", input)));

    yield* eventStore
      .acknowledge({ managerThreadId: input.managerThreadId, taskId: input.taskId })
      .pipe(Effect.ignoreCause({ log: true }));

    return {
      taskId: input.taskId,
      requestId: input.requestId,
      resolved: true,
    };
  });

  const answerQuestion: TaskManagerServiceShape["answerQuestion"] = Effect.fn(
    "TaskManagerService.answerQuestion",
  )(function* (input) {
    const { subagent } = yield* requireManagerTask(input.managerThreadId, input.taskId);
    if (subagent.childThreadId === null) {
      return yield* new TaskManagerRpcError({
        code: "task_not_local",
        message: `Task ${input.taskId} has no local child thread for question answering.`,
        managerThreadId: input.managerThreadId,
        taskId: input.taskId,
      });
    }
    const childThreadId = subagent.childThreadId;
    const { runtimeRequests } = yield* threads
      .getThreadRecords(childThreadId, ["runtimeRequests"])
      .pipe(Effect.mapError(toInternalError("Failed to load task questions.", input)));
    const request = runtimeRequests.find((candidate) => candidate.id === input.requestId);
    if (request === undefined || request.kind !== "user_input") {
      return yield* new TaskManagerRpcError({
        code: "request_not_found",
        message: `Question request ${input.requestId} was not found on task ${input.taskId}.`,
        managerThreadId: input.managerThreadId,
        taskId: input.taskId,
      });
    }
    if (request.status !== "pending") {
      return yield* new TaskManagerRpcError({
        code: "request_not_pending",
        message: `Question request ${input.requestId} is already ${request.status}.`,
        managerThreadId: input.managerThreadId,
        taskId: input.taskId,
      });
    }

    const commandId =
      input.commandId ?? CommandId.make(`task-question:${input.taskId}:${input.requestId}`);
    yield* threads
      .dispatch({
        type: "runtime-request.respond",
        commandId,
        threadId: childThreadId,
        requestId: input.requestId,
        answers: input.answers,
      })
      .pipe(Effect.mapError(toInternalError("Failed to answer task question.", input)));

    yield* eventStore
      .acknowledge({ managerThreadId: input.managerThreadId, taskId: input.taskId })
      .pipe(Effect.ignoreCause({ log: true }));

    return {
      taskId: input.taskId,
      requestId: input.requestId,
      resolved: true,
    };
  });

  const acknowledgeEvents: TaskManagerServiceShape["acknowledgeEvents"] = (input) =>
    eventStore
      .acknowledge({
        managerThreadId: input.managerThreadId,
        ...(input.taskId === undefined ? {} : { taskId: input.taskId }),
        ...(input.upToSequence === undefined ? {} : { upToSequence: input.upToSequence }),
      })
      .pipe(
        Effect.map((acknowledgedCount) => ({ acknowledgedCount })),
        Effect.mapError(toInternalError("Failed to acknowledge task events.", input)),
      );

  const subscribeEvents: TaskManagerServiceShape["subscribeEvents"] = (input) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const afterSequence = input.afterSequence;
        if (afterSequence === undefined) {
          const snapshot = yield* listTasks({ managerThreadId: input.managerThreadId });
          const headSeq = snapshot.lastEventSequence;
          const live = eventStore.subscribeLive(input.managerThreadId).pipe(
            Stream.filter((event) => event.sequence > headSeq),
            Stream.map((event): TaskManagerStreamItem => ({ kind: "event", event })),
          );
          return Stream.concat(
            Stream.fromIterable<TaskManagerStreamItem>([
              {
                kind: "snapshot",
                tasks: snapshot.tasks,
                lastEventSequence: headSeq,
                updatedAt: snapshot.updatedAt,
              },
              { kind: "synchronized", lastEventSequence: headSeq },
            ]),
            live,
          );
        }

        const missed = yield* eventStore
          .listAfter({ managerThreadId: input.managerThreadId, afterSequence })
          .pipe(Effect.mapError(toInternalError("Failed to replay task events.", input)));
        const lastReplayed = missed.at(-1)?.sequence ?? afterSequence;
        const live = eventStore.subscribeLive(input.managerThreadId).pipe(
          Stream.filter((event) => event.sequence > lastReplayed),
          Stream.map((event): TaskManagerStreamItem => ({ kind: "event", event })),
        );
        return Stream.concat(
          Stream.fromIterable<TaskManagerStreamItem>([
            ...missed.map((event): TaskManagerStreamItem => ({ kind: "event", event })),
            { kind: "synchronized", lastEventSequence: lastReplayed },
          ]),
          live,
        );
      }),
    );

  const handleDomainEvent: TaskManagerServiceShape["handleDomainEvent"] = Effect.fnUntraced(
    function* (event) {
      if (event.type === "subagent.updated") {
        const subagent = event.payload;
        if (subagent.origin !== "app_owned" && subagent.childThreadId === null) return;
        const occurredAt = isoUtc(event.occurredAt);
        if (
          subagent.status === "completed" ||
          subagent.status === "failed" ||
          subagent.status === "cancelled" ||
          subagent.status === "interrupted"
        ) {
          const eventType =
            subagent.status === "completed"
              ? "task.completed"
              : subagent.status === "failed"
                ? "task.failed"
                : subagent.status === "cancelled"
                  ? "task.cancelled"
                  : "task.interrupted";
          yield* eventStore.append({
            idempotencyKey: `terminal:${subagent.id}:${subagent.status}`,
            managerThreadId: subagent.threadId,
            taskId: subagent.id,
            childThreadId: subagent.childThreadId,
            type: eventType,
            triggersManagerTurn: subagent.completionWake === "always",
            summary: subagent.result ?? `${subagent.title ?? "Task"} ${subagent.status}`,
            occurredAt,
          });
          return;
        }
        yield* eventStore.append({
          idempotencyKey: `dispatched:${subagent.id}`,
          managerThreadId: subagent.threadId,
          taskId: subagent.id,
          childThreadId: subagent.childThreadId,
          type: "task.dispatched",
          triggersManagerTurn: false,
          summary: subagent.title ?? subagent.prompt.slice(0, 140),
          occurredAt,
        });
        if (subagent.progress !== undefined && subagent.progress.trim().length > 0) {
          yield* eventStore.append({
            idempotencyKey: `progress:${subagent.id}:${subagent.updatedAt.epochMilliseconds}:${subagent.progress}`,
            managerThreadId: subagent.threadId,
            taskId: subagent.id,
            childThreadId: subagent.childThreadId,
            type: "task.progress",
            triggersManagerTurn: false,
            summary: subagent.progress,
            progressLabel: subagent.progress,
            occurredAt,
          });
        }
        return;
      }

      if (event.type === "runtime-request.updated" && event.payload.status === "pending") {
        const childShell = yield* threads
          .getThreadShell(event.threadId)
          .pipe(Effect.orElseSucceed(() => null));
        const managerThreadId = childShell?.lineage.parentThreadId ?? null;
        if (managerThreadId === null || childShell?.forkedFrom?.type !== "node") return;
        const taskId = childShell.forkedFrom.nodeId;
        const request: OrchestrationV2RuntimeRequest = event.payload;
        if (request.kind === "user_input") {
          yield* eventStore.append({
            idempotencyKey: `question:${taskId}:${request.id}`,
            managerThreadId,
            taskId,
            childThreadId: event.threadId,
            type: "task.question",
            triggersManagerTurn: false,
            summary: "Worker task has a question awaiting input",
            requestId: request.id,
            occurredAt: isoUtc(event.occurredAt),
          });
        } else if (isApprovalKind(request.kind)) {
          yield* eventStore.append({
            idempotencyKey: `approval:${taskId}:${request.id}`,
            managerThreadId,
            taskId,
            childThreadId: event.threadId,
            type: "task.approval_required",
            triggersManagerTurn: false,
            summary: `Approval required (${request.kind})`,
            requestId: request.id,
            occurredAt: isoUtc(event.occurredAt),
          });
        }
        return;
      }

      if (event.type === "plan.updated" && event.payload.kind === "todo_list") {
        const childShell = yield* threads
          .getThreadShell(event.threadId)
          .pipe(Effect.orElseSucceed(() => null));
        const managerThreadId = childShell?.lineage.parentThreadId ?? null;
        if (managerThreadId === null || childShell?.forkedFrom?.type !== "node") return;
        const taskId = childShell.forkedFrom.nodeId;
        const measured = deriveMeasuredProgress([event.payload]);
        if (measured.progressPercent === null) return;
        yield* eventStore.append({
          idempotencyKey: `plan-progress:${taskId}:${event.payload.id}:${measured.progressPercent}:${measured.progressLabel ?? ""}`,
          managerThreadId,
          taskId,
          childThreadId: event.threadId,
          type: "task.progress",
          triggersManagerTurn: false,
          summary: measured.progressLabel,
          progressPercent: measured.progressPercent,
          progressLabel: measured.progressLabel,
          occurredAt: isoUtc(event.occurredAt),
        });
      }
    },
    (effect, event) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("TaskManagerService.handleDomainEvent failed", {
            eventType: event.type,
            threadId: event.threadId,
            cause,
          }),
        ),
      ),
  );

  const start: TaskManagerServiceShape["start"] = Effect.fn("TaskManagerService.start")(
    function* () {
      yield* forkParked(
        Stream.runForEach(threads.streamDomainEvents, handleDomainEvent).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("TaskManagerService domain event stream failed", { cause }),
          ),
        ),
      );
      // Periodically prune expired/excess task_manager_events so the inbox stays bounded.
      yield* forkParked(
        eventStore.pruneRetention().pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("TaskManagerEventStore periodic retention prune failed", { cause }),
          ),
          Effect.repeat(Schedule.spaced(Duration.hours(6))),
          Effect.asVoid,
        ),
      );
    },
  );

  return TaskManagerService.of({
    listTasks,
    getTaskDetail,
    replyToTask,
    resolveApproval,
    answerQuestion,
    acknowledgeEvents,
    subscribeEvents,
    handleDomainEvent,
    start,
  });
});

export const layer: Layer.Layer<
  TaskManagerService,
  never,
  | ThreadManagement.ThreadManagementService
  | TaskManagerEventStore.TaskManagerEventStore
  | FileSystem.FileSystem
  | Path.Path
  | ServerConfig.ServerConfig
  | ProjectService.ProjectService
  | SecureRandom.SecureRandom
> = Layer.effect(TaskManagerService, make);
