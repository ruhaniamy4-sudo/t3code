import {
  ORCHESTRATION_V2_WS_METHODS,
  type TaskManagerAcknowledgeEventsInput,
  type TaskManagerAnswerQuestionInput,
  type TaskManagerGetTaskDetailInput,
  type TaskManagerListTasksInput,
  type TaskManagerReplyToTaskInput,
  type TaskManagerResolveApprovalInput,
  type TaskManagerSubscribeEventsInput,
} from "@t3tools/contracts";

import { request, subscribe } from "../rpc/client.ts";

export const listManagerTasks = (input: TaskManagerListTasksInput) =>
  request(ORCHESTRATION_V2_WS_METHODS.taskManagerListTasks, input);

export const getManagerTaskDetail = (input: TaskManagerGetTaskDetailInput) =>
  request(ORCHESTRATION_V2_WS_METHODS.taskManagerGetTaskDetail, input);

export const replyToManagerTask = (input: TaskManagerReplyToTaskInput) =>
  request(ORCHESTRATION_V2_WS_METHODS.taskManagerReplyToTask, input);

export const resolveManagerTaskApproval = (input: TaskManagerResolveApprovalInput) =>
  request(ORCHESTRATION_V2_WS_METHODS.taskManagerResolveApproval, input);

export const answerManagerTaskQuestion = (input: TaskManagerAnswerQuestionInput) =>
  request(ORCHESTRATION_V2_WS_METHODS.taskManagerAnswerQuestion, input);

export const acknowledgeManagerTaskEvents = (input: TaskManagerAcknowledgeEventsInput) =>
  request(ORCHESTRATION_V2_WS_METHODS.taskManagerAcknowledgeEvents, input);

export const subscribeManagerTaskEvents = (input: TaskManagerSubscribeEventsInput) =>
  subscribe(ORCHESTRATION_V2_WS_METHODS.taskManagerSubscribeEvents, input);
