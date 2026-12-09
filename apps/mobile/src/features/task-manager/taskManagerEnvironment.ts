import {
  acknowledgeManagerTaskEvents,
  answerManagerTaskQuestion,
  getManagerTaskDetail,
  listManagerTasks,
  replyToManagerTask,
  resolveManagerTaskApproval,
  subscribeManagerTaskEvents,
} from "@t3tools/client-runtime/operations/task-manager";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import {
  createInitialTaskManagerState,
  reduceTaskManagerState,
  type TaskManagerPanelState,
} from "@t3tools/client-runtime/state/task-manager";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../../connection/runtime";
import {
  getTaskEventAfterSequence,
  recordTaskEventSequence,
} from "../background-connectivity/afterSequenceLedger";

const eventsSubscriptionAtom = createEnvironmentSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "mobile-task-manager:events",
  idleTtlMs: 2 * 60_000,
  subscribe: (input: Parameters<typeof subscribeManagerTaskEvents>[0], environmentId) =>
    Stream.suspend(() => {
      const remembered = getTaskEventAfterSequence(environmentId, input.managerThreadId);
      const afterSequence = Math.max(input.afterSequence ?? 0, remembered);
      const subscriptionInput =
        afterSequence > 0
          ? { ...input, afterSequence }
          : { managerThreadId: input.managerThreadId };
      return subscribeManagerTaskEvents(subscriptionInput);
    }).pipe(
      Stream.scan(
        (): TaskManagerPanelState => createInitialTaskManagerState(input.managerThreadId),
        (state, item) => {
          const next = reduceTaskManagerState(state, { type: "apply-stream-item", item });
          if (next.lastEventSequence > 0) {
            recordTaskEventSequence(environmentId, input.managerThreadId, next.lastEventSequence);
          }
          return next;
        },
      ),
    ),
});

const listTasksQueryAtom = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "mobile-task-manager:list",
  tag: ORCHESTRATION_V2_WS_METHODS.taskManagerListTasks,
  execute: (input) => listManagerTasks(input),
  staleTimeMs: 5_000,
  idleTtlMs: 60_000,
});

const taskDetailQueryAtom = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "mobile-task-manager:detail",
  tag: ORCHESTRATION_V2_WS_METHODS.taskManagerGetTaskDetail,
  execute: (input) => getManagerTaskDetail(input),
  staleTimeMs: 2_000,
  idleTtlMs: 60_000,
  refreshTrigger: (target) =>
    Atom.make((get) => {
      const result = get(
        eventsSubscriptionAtom({
          environmentId: target.environmentId,
          input: { managerThreadId: target.input.managerThreadId },
        }),
      );
      return AsyncResult.isSuccess(result) ? result.value.lastEventSequence : 0;
    }),
});

const replyToTask = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "mobile-task-manager:reply",
  tag: ORCHESTRATION_V2_WS_METHODS.taskManagerReplyToTask,
  execute: (input) => replyToManagerTask(input),
  onSuccess: (target, registry) =>
    Effect.sync(() => {
      registry.refresh(
        taskDetailQueryAtom({
          environmentId: target.environmentId,
          input: {
            managerThreadId: target.input.managerThreadId,
            taskId: target.input.taskId,
          },
        }),
      );
    }),
});

const resolveApproval = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "mobile-task-manager:resolve-approval",
  tag: ORCHESTRATION_V2_WS_METHODS.taskManagerResolveApproval,
  execute: (input) => resolveManagerTaskApproval(input),
  onSuccess: (target, registry) =>
    Effect.sync(() => {
      registry.refresh(
        taskDetailQueryAtom({
          environmentId: target.environmentId,
          input: {
            managerThreadId: target.input.managerThreadId,
            taskId: target.input.taskId,
          },
        }),
      );
    }),
});

const answerQuestion = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "mobile-task-manager:answer-question",
  tag: ORCHESTRATION_V2_WS_METHODS.taskManagerAnswerQuestion,
  execute: (input) => answerManagerTaskQuestion(input),
  onSuccess: (target, registry) =>
    Effect.sync(() => {
      registry.refresh(
        taskDetailQueryAtom({
          environmentId: target.environmentId,
          input: {
            managerThreadId: target.input.managerThreadId,
            taskId: target.input.taskId,
          },
        }),
      );
    }),
});

const acknowledgeEvents = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "mobile-task-manager:acknowledge-events",
  tag: ORCHESTRATION_V2_WS_METHODS.taskManagerAcknowledgeEvents,
  execute: (input) => acknowledgeManagerTaskEvents(input),
});

export const taskManagerEnvironment = {
  eventsSubscriptionAtom,
  listTasksQueryAtom,
  taskDetailQueryAtom,
  replyToTask,
  resolveApproval,
  answerQuestion,
  acknowledgeEvents,
} as const;

export type { TaskManagerPanelState };
