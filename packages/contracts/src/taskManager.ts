import * as Schema from "effect/Schema";

import { AssetResource } from "./assets.ts";
import {
  CommandId,
  IsoDateTime,
  MessageId,
  NodeId,
  NonNegativeInt,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TrimmedNonEmptyString,
  TurnItemId,
} from "./baseSchemas.ts";
import { ChatAttachment } from "./chatAttachment.ts";
import {
  OrchestrationV2RemoteTaskChild,
  OrchestrationV2UserInputQuestion,
  UserMessageDeliveryState,
} from "./orchestrationV2.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import {
  ProviderApprovalDecision,
  ProviderRequestKind,
  ProviderUserInputAnswers,
} from "./providerPolicy.ts";

export { UserMessageDeliveryState };

export const TaskStatus = Schema.Literals([
  "queued",
  "running",
  "needs_input",
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);
export type TaskStatus = typeof TaskStatus.Type;

export const TaskOutputKind = Schema.Literals(["image", "video", "document", "artifact", "file"]);
export type TaskOutputKind = typeof TaskOutputKind.Type;

export const TaskOutputUnavailableReason = Schema.Literals([
  "missing",
  "deleted",
  "offline",
  "unsupported",
]);
export type TaskOutputUnavailableReason = typeof TaskOutputUnavailableReason.Type;

export const TaskOutputItem = Schema.Struct({
  id: TrimmedNonEmptyString,
  taskId: NodeId,
  threadId: ThreadId,
  kind: TaskOutputKind,
  name: TrimmedNonEmptyString,
  mimeType: Schema.NullOr(Schema.String),
  sizeBytes: Schema.NullOr(NonNegativeInt),
  exists: Schema.Boolean,
  unavailableReason: Schema.optional(TaskOutputUnavailableReason),
  assetResource: Schema.optional(AssetResource),
  previewable: Schema.Boolean,
  relativePath: Schema.optional(Schema.NullOr(Schema.String)),
  attachmentId: Schema.optional(Schema.NullOr(Schema.String)),
  createdAt: IsoDateTime,
});
export type TaskOutputItem = typeof TaskOutputItem.Type;

export const TaskLogLevel = Schema.Literals(["info", "progress", "warning", "error"]);
export type TaskLogLevel = typeof TaskLogLevel.Type;

export const TaskLogEntry = Schema.Struct({
  id: TrimmedNonEmptyString,
  taskId: NodeId,
  timestamp: IsoDateTime,
  level: TaskLogLevel,
  summary: Schema.String,
  detail: Schema.optional(Schema.NullOr(Schema.String)),
  itemId: Schema.optional(Schema.NullOr(TurnItemId)),
});
export type TaskLogEntry = typeof TaskLogEntry.Type;

export const TaskQuestionItem = Schema.Struct({
  requestId: RuntimeRequestId,
  taskId: NodeId,
  threadId: ThreadId,
  status: Schema.Literals(["pending", "answered", "dismissed"]),
  questions: Schema.Array(OrchestrationV2UserInputQuestion),
  createdAt: IsoDateTime,
  canRespond: Schema.Boolean,
});
export type TaskQuestionItem = typeof TaskQuestionItem.Type;

export const TaskApprovalItem = Schema.Struct({
  requestId: RuntimeRequestId,
  taskId: NodeId,
  threadId: ThreadId,
  runId: Schema.NullOr(RunId),
  kind: ProviderRequestKind,
  title: Schema.String,
  detail: Schema.NullOr(Schema.String),
  status: Schema.Literals(["pending", "resolved", "cancelled"]),
  createdAt: IsoDateTime,
  canApprove: Schema.Boolean,
});
export type TaskApprovalItem = typeof TaskApprovalItem.Type;

export const TaskStaleReason = Schema.Literals(["offline", "disconnected", "reconnecting"]);
export type TaskStaleReason = typeof TaskStaleReason.Type;

export const TaskItem = Schema.Struct({
  taskId: NodeId,
  managerThreadId: ThreadId,
  childThreadId: Schema.NullOr(ThreadId),
  remoteChild: Schema.optional(OrchestrationV2RemoteTaskChild),
  title: Schema.String,
  status: TaskStatus,
  progressPercent: Schema.NullOr(
    Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(100)),
  ),
  progressLabel: Schema.NullOr(Schema.String),
  latestActivity: Schema.NullOr(Schema.String),
  summary: Schema.NullOr(Schema.String),
  errorMessage: Schema.NullOr(Schema.String),
  providerInstanceId: ProviderInstanceId,
  model: Schema.NullOr(Schema.String),
  executedModel: Schema.NullOr(Schema.String),
  outputCount: NonNegativeInt,
  pendingQuestionCount: NonNegativeInt,
  pendingApprovalCount: NonNegativeInt,
  unreadCount: NonNegativeInt,
  startedAt: Schema.NullOr(IsoDateTime),
  completedAt: Schema.NullOr(IsoDateTime),
  updatedAt: IsoDateTime,
  stale: Schema.Boolean,
  staleReason: Schema.optional(TaskStaleReason),
});
export type TaskItem = typeof TaskItem.Type;

export const TaskDetail = Schema.Struct({
  task: TaskItem,
  outputs: Schema.Array(TaskOutputItem),
  logs: Schema.Array(TaskLogEntry),
  questions: Schema.Array(TaskQuestionItem),
  approvals: Schema.Array(TaskApprovalItem),
  lastEventSequence: NonNegativeInt,
});
export type TaskDetail = typeof TaskDetail.Type;

export const TaskManagerEventType = Schema.Literals([
  "task.dispatched",
  "task.progress",
  "task.question",
  "task.approval_required",
  "task.completed",
  "task.failed",
  "task.cancelled",
  "task.interrupted",
  "task.acknowledged",
]);
export type TaskManagerEventType = typeof TaskManagerEventType.Type;

export const TaskManagerEvent = Schema.Struct({
  sequence: NonNegativeInt,
  eventId: TrimmedNonEmptyString,
  idempotencyKey: TrimmedNonEmptyString,
  managerThreadId: ThreadId,
  taskId: NodeId,
  childThreadId: Schema.NullOr(ThreadId),
  type: TaskManagerEventType,
  coalescedCount: NonNegativeInt,
  triggersManagerTurn: Schema.Boolean,
  summary: Schema.NullOr(Schema.String),
  progressPercent: Schema.NullOr(
    Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(100)),
  ),
  progressLabel: Schema.NullOr(Schema.String),
  requestId: Schema.NullOr(RuntimeRequestId),
  occurredAt: IsoDateTime,
  acknowledgedAt: Schema.NullOr(IsoDateTime),
});
export type TaskManagerEvent = typeof TaskManagerEvent.Type;

export const TaskManagerListTasksInput = Schema.Struct({
  managerThreadId: ThreadId,
});
export type TaskManagerListTasksInput = typeof TaskManagerListTasksInput.Type;

export const TaskManagerListTasksResult = Schema.Struct({
  managerThreadId: ThreadId,
  tasks: Schema.Array(TaskItem),
  lastEventSequence: NonNegativeInt,
  updatedAt: IsoDateTime,
});
export type TaskManagerListTasksResult = typeof TaskManagerListTasksResult.Type;

export const TaskManagerGetTaskDetailInput = Schema.Struct({
  managerThreadId: ThreadId,
  taskId: NodeId,
});
export type TaskManagerGetTaskDetailInput = typeof TaskManagerGetTaskDetailInput.Type;

export const TaskManagerReplyToTaskInput = Schema.Struct({
  managerThreadId: ThreadId,
  taskId: NodeId,
  text: TrimmedNonEmptyString,
  mode: Schema.optional(Schema.Literals(["auto", "queue", "steer"])),
  attachments: Schema.optional(Schema.Array(ChatAttachment)),
  commandId: Schema.optional(CommandId),
  messageId: Schema.optional(MessageId),
});
export type TaskManagerReplyToTaskInput = typeof TaskManagerReplyToTaskInput.Type;

export const TaskManagerReplyToTaskResult = Schema.Struct({
  taskId: NodeId,
  childThreadId: ThreadId,
  messageId: MessageId,
  runId: RunId,
  deliveryState: UserMessageDeliveryState,
});
export type TaskManagerReplyToTaskResult = typeof TaskManagerReplyToTaskResult.Type;

export const TaskManagerResolveApprovalInput = Schema.Struct({
  managerThreadId: ThreadId,
  taskId: NodeId,
  requestId: RuntimeRequestId,
  decision: ProviderApprovalDecision,
  feedback: Schema.optional(Schema.String),
  commandId: Schema.optional(CommandId),
});
export type TaskManagerResolveApprovalInput = typeof TaskManagerResolveApprovalInput.Type;

export const TaskManagerResolveApprovalResult = Schema.Struct({
  taskId: NodeId,
  requestId: RuntimeRequestId,
  resolved: Schema.Boolean,
});
export type TaskManagerResolveApprovalResult = typeof TaskManagerResolveApprovalResult.Type;

export const TaskManagerAnswerQuestionInput = Schema.Struct({
  managerThreadId: ThreadId,
  taskId: NodeId,
  requestId: RuntimeRequestId,
  answers: ProviderUserInputAnswers,
  commandId: Schema.optional(CommandId),
});
export type TaskManagerAnswerQuestionInput = typeof TaskManagerAnswerQuestionInput.Type;

export const TaskManagerAnswerQuestionResult = Schema.Struct({
  taskId: NodeId,
  requestId: RuntimeRequestId,
  resolved: Schema.Boolean,
});
export type TaskManagerAnswerQuestionResult = typeof TaskManagerAnswerQuestionResult.Type;

export const TaskManagerAcknowledgeEventsInput = Schema.Struct({
  managerThreadId: ThreadId,
  taskId: Schema.optional(NodeId),
  upToSequence: Schema.optional(NonNegativeInt),
});
export type TaskManagerAcknowledgeEventsInput = typeof TaskManagerAcknowledgeEventsInput.Type;

export const TaskManagerAcknowledgeEventsResult = Schema.Struct({
  acknowledgedCount: NonNegativeInt,
});
export type TaskManagerAcknowledgeEventsResult = typeof TaskManagerAcknowledgeEventsResult.Type;

export const TaskManagerSubscribeEventsInput = Schema.Struct({
  managerThreadId: ThreadId,
  afterSequence: Schema.optional(NonNegativeInt),
});
export type TaskManagerSubscribeEventsInput = typeof TaskManagerSubscribeEventsInput.Type;

export const TaskManagerStreamItem = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("snapshot"),
    tasks: Schema.Array(TaskItem),
    lastEventSequence: NonNegativeInt,
    updatedAt: IsoDateTime,
  }),
  Schema.Struct({
    kind: Schema.Literal("event"),
    event: TaskManagerEvent,
  }),
  Schema.Struct({
    kind: Schema.Literal("synchronized"),
    lastEventSequence: NonNegativeInt,
  }),
]);
export type TaskManagerStreamItem = typeof TaskManagerStreamItem.Type;

export class TaskManagerRpcError extends Schema.TaggedError<TaskManagerRpcError>()(
  "TaskManagerRpcError",
  {
    code: Schema.Literals([
      "manager_thread_not_found",
      "task_not_found",
      "task_not_local",
      "request_not_found",
      "request_not_pending",
      "unauthorized",
      "internal_error",
    ]),
    message: Schema.String,
    managerThreadId: Schema.optional(ThreadId),
    taskId: Schema.optional(NodeId),
    cause: Schema.optional(Schema.Defect()),
  },
) {}
