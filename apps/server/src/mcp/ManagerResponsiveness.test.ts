import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  NodeId,
  ORCHESTRATOR_MCP_RUNNING_TASK_NEXT,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2Run,
  type OrchestrationV2StoredEvent,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { deriveBlockedOnThreadWait } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as RemoteDelegation from "../peer/RemoteDelegation.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import type { McpThreadInvocationScope } from "./McpInvocationContext.ts";
import * as OrchestratorMcpService from "./OrchestratorMcpService.ts";

const projectId = ProjectId.make("project:resp-1");
const parentThreadId = ThreadId.make("thread:manager-resp-1");
const childThreadId = ThreadId.make("thread:worker-resp-1");
const parentRunId = RunId.make("run:manager-resp-1");
const childRunId = RunId.make("run:worker-resp-1");
const taskId = NodeId.make("node:task-resp-1");
const instanceId = ProviderInstanceId.make("codex");
const driver = ProviderDriverKind.make("codex");

const scope: McpThreadInvocationScope = {
  environmentId: "env-local" as McpThreadInvocationScope["environmentId"],
  requestNamespace: "test-ns",
  thread: {
    threadId: parentThreadId,
    providerSessionId: "session-1",
    providerInstanceId: instanceId,
  },
  client: undefined,
  capabilities: new Set(["orchestration"]),
  issuedAt: 0,
};

function makeHarness(options?: {
  readonly existingSubagents?: ReadonlyArray<OrchestrationV2Subagent>;
  readonly onDispatch?: (command: { readonly type: string; readonly [k: string]: unknown }) => void;
}) {
  return Effect.gen(function* () {
    const now = yield* DateTime.now;
    const parentEvents = yield* Queue.unbounded<OrchestrationV2StoredEvent>();
    const subscribed = yield* Deferred.make<void>();
    const dispatches: Array<{ readonly type: string; readonly [k: string]: unknown }> = [];
    const subagents: Array<OrchestrationV2Subagent> = [...(options?.existingSubagents ?? [])];

    const parentRun: OrchestrationV2Run = {
      id: parentRunId,
      threadId: parentThreadId,
      ordinal: 1,
      status: "running",
      providerInstanceId: instanceId,
      modelSelection: { instanceId, model: "gpt-5.4" },
      userMessageId: "msg:mgr-1" as OrchestrationV2Run["userMessageId"],
      rootNodeId: NodeId.make("node:mgr-root"),
      providerThreadId: null,
      activeAttemptId: null,
      contextHandoffId: null,
      checkpointId: null,
      requestedAt: now,
      startedAt: now,
      completedAt: null,
    };

    const childRun: OrchestrationV2Run = {
      ...parentRun,
      id: childRunId,
      threadId: childThreadId,
      delegatedTaskId: taskId,
    };

    const baseThread = (id: ThreadId) => ({
      id,
      projectId,
      title: id === parentThreadId ? "Manager" : "Worker",
      providerInstanceId: instanceId,
      modelSelection: { instanceId, model: "gpt-5.4" },
      runtimeMode: "full-access" as const,
      interactionMode: "default" as const,
      branch: null,
      worktreePath: null,
      lineage:
        id === parentThreadId
          ? { rootThreadId: parentThreadId, parentThreadId: null, relationshipToParent: null }
          : {
              rootThreadId: parentThreadId,
              parentThreadId,
              relationshipToParent: "subagent" as const,
            },
      forkedFrom:
        id === parentThreadId
          ? null
          : { type: "node" as const, threadId: parentThreadId, nodeId: taskId },
      createdBy: "user" as const,
      creationSource: "web" as const,
      activeProviderThreadId: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      unsettledAt: null,
      snoozedUntil: null,
      snoozedAt: null,
      pinnedAt: null,
      pinOrderKey: null,
      activeOrderKey: null,
      deletedAt: null,
    });

    const threadManagementLayer = Layer.mock(ThreadManagement.ThreadManagementService)({
      hasReceipt: () => Effect.succeed(false),
      isProviderInstanceEnabledForProject: () => Effect.succeed(true),
      assertProviderInstanceEnabled: () => Effect.void,
      getThreadEventSequence: () => Effect.succeed(1),
      delegatedTaskResultPending: () => Effect.succeed(false),
      getThreadShell: (id: ThreadId) =>
        Effect.succeed({
          ...baseThread(id),
          status: "running",
          activeRunId: id === parentThreadId ? parentRunId : childRunId,
          latestRunId: id === parentThreadId ? parentRunId : childRunId,
          pendingRuntimeRequest: null,
          latestVisibleMessage: null,
          latestUserMessageAt: now,
          hasActionableProposedPlan: false,
          itemCount: 1,
          visibleItemCount: 1,
        } as unknown as OrchestrationV2ThreadShell),
      getProjectThreadRecords: (input: { readonly threadId: ThreadId }) =>
        Effect.succeed({
          thread: baseThread(input.threadId),
          runs: [input.threadId === parentThreadId ? parentRun : childRun],
        } as never),
      getThreadRecords: (threadId: ThreadId) => {
        if (threadId === parentThreadId) {
          return Effect.succeed({
            thread: baseThread(parentThreadId),
            runs: [parentRun],
            subagents,
            turnItems: [],
          } as never);
        }
        return Effect.succeed({
          thread: baseThread(childThreadId),
          runs: [childRun],
          messages: [],
          contextTransfers: [],
          subagents: [],
          providerThreads: [],
          providerTurns: [],
          runtimeRequests: [],
          nodes: [],
          turnItems: [],
        } as never);
      },
      dispatch: (command: { readonly type: string; readonly [k: string]: unknown }) => {
        dispatches.push(command);
        options?.onDispatch?.(command);
        if (command.type === "delegated_task.request") {
          const created: OrchestrationV2Subagent = {
            id: taskId,
            threadId: parentThreadId,
            runId: parentRunId,
            parentNodeId: NodeId.make("node:mgr-root"),
            origin: "app_owned",
            createdBy: "agent",
            driver,
            providerInstanceId: instanceId,
            providerThreadId: null,
            childThreadId,
            nativeTaskRef: null,
            prompt: String(command.task ?? ""),
            title: typeof command.title === "string" ? command.title : null,
            model: "gpt-5.4",
            completionWake: command.completionWake === "settled_only" ? "settled_only" : "always",
            status: "running",
            result: null,
            startedAt: now,
            completedAt: null,
            updatedAt: now,
          };
          subagents.push(created);
          return Effect.succeed({
            sequence: 2,
            replayed: false,
            storedEvents: [
              {
                sequence: 2,
                event: { type: "subagent.updated", threadId: parentThreadId, payload: created },
              },
            ],
          } as never);
        }
        return Effect.succeed({ sequence: 3, replayed: false, storedEvents: [] } as never);
      },
      streamStoredEventsFrom: (input?: {
        readonly threadId?: ThreadId;
        readonly eventType?: string;
      }) => {
        if (input?.threadId === parentThreadId && input.eventType === "message.updated") {
          return Stream.unwrap(
            Deferred.succeed(subscribed, undefined).pipe(Effect.as(Stream.fromQueue(parentEvents))),
          );
        }
        return Stream.never;
      },
      waitForThread: (input: { readonly timeoutMs: number }) =>
        Effect.sleep(Duration.millis(input.timeoutMs)).pipe(
          Effect.as({
            threadId: childThreadId,
            run: childRun,
            timedOut: true,
          }),
        ),
    });

    const layer = OrchestratorMcpService.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          threadManagementLayer,
          Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
          Layer.mock(GitVcsDriver.GitVcsDriver)({}),
          Layer.mock(ProviderRegistry.ProviderRegistry)({
            getProviders: Effect.succeed([
              {
                instanceId,
                driver,
                enabled: true,
                installed: true,
                status: "ready",
                auth: { status: "authenticated" },
                models: [{ slug: "gpt-5.4", name: "GPT-5.4" }],
              } as never,
            ]),
          }),
          Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
            list: () => Effect.succeed([instanceId]),
          }),
          Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
          Layer.mock(ProjectService.ProjectService)({
            getById: () => Effect.succeedNone,
          }),
          NodeCrypto.layer,
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(ServerSettings.ServerSettingsService)({
            getSettings: Effect.succeed({} as never),
          }),
          Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        ),
      ),
    );

    return { layer, parentEvents, subscribed, dispatches, now };
  });
}

it.effect(
  "returns immediately on async delegate_task and prevents duplicate dispatch in the same manager run",
  () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      yield* Effect.gen(function* () {
        const mcp = yield* OrchestratorMcpService.OrchestratorMcpService;
        const first = yield* mcp.delegateTask(scope, {
          task: "Build the release notes",
          title: "Release notes",
        });
        assert.equal(first.taskId, taskId);
        assert.equal(first.status, "running");
        assert.isFalse(first.waitTimedOut);
        assert.equal(first.next, ORCHESTRATOR_MCP_RUNNING_TASK_NEXT);

        // Second identical call in the same active manager run returns the existing taskId without double-spawning.
        const second = yield* mcp.delegateTask(scope, {
          task: "  Build   the release notes ",
          title: "Release notes",
        });
        assert.equal(second.taskId, taskId);
        const delegationDispatches = harness.dispatches.filter(
          (cmd) => cmd.type === "delegated_task.request",
        );
        assert.equal(delegationDispatches.length, 1);
      }).pipe(Effect.provide(harness.layer));
    }),
);

it.effect(
  "unblocks wait-mode delegate_task immediately when a user steer arrives, upgrading wake policy without killing the worker",
  () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      yield* Effect.gen(function* () {
        const mcp = yield* OrchestratorMcpService.OrchestratorMcpService;
        const waitingFiber = yield* mcp
          .delegateTask(scope, {
            task: "Long running video export",
            mode: "wait",
            timeoutMs: 30_000,
          })
          .pipe(Effect.forkChild);

        yield* Deferred.await(harness.subscribed);
        // Simulate owner sending a new steer/instruction to the manager thread.
        yield* Queue.offer(harness.parentEvents, {
          sequence: 5,
          event: {
            type: "message.updated",
            threadId: parentThreadId,
            payload: {
              id: "msg:user-steer-1",
              role: "user",
              createdBy: "user",
              text: "Switch priority to mobile layout first",
            },
          },
        } as unknown as OrchestrationV2StoredEvent);

        const result = yield* Fiber.join(waitingFiber);
        assert.equal(result.taskId, taskId);
        assert.isTrue(result.waitTimedOut);
        assert.equal(result.status, "running");
        assert.equal(result.next, ORCHESTRATOR_MCP_RUNNING_TASK_NEXT);
        // Worker MUST NOT be cancelled; wake policy is upgraded to "always" for async completion delivery.
        assert.isTrue(
          harness.dispatches.some(
            (cmd) => cmd.type === "delegated_task.wake-policy" && cmd.completionWake === "always",
          ),
        );
        assert.isFalse(harness.dispatches.some((cmd) => cmd.type === "thread.stop"));
      }).pipe(Effect.provide(harness.layer));
    }),
);

it.effect(
  "recovers cleanly from stalled t3_thread_wait timeout and self-wait deadlock without killing independent workers",
  () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness();
      yield* Effect.gen(function* () {
        const mcp = yield* OrchestratorMcpService.OrchestratorMcpService;

        // 1. Self-wait guard returns immediately instead of deadlocking the manager.
        const selfWait = yield* mcp.waitForThread(scope, {
          threadId: parentThreadId,
          untilDelegatedWorkSettled: true,
        });
        assert.isTrue(selfWait.timedOut);

        // 2. Stalled tool wait recovers on bounded timeout without cancelling the child worker.
        const waitFiber = yield* mcp
          .waitForThread(scope, {
            threadId: childThreadId,
            untilDelegatedWorkSettled: true,
            timeoutMs: 5_000,
          })
          .pipe(Effect.forkChild);
        yield* TestClock.adjust(Duration.seconds(6));
        const timedOut = yield* Fiber.join(waitFiber);
        assert.isTrue(timedOut.timedOut);
        assert.equal(timedOut.threadId, childThreadId);
        assert.isFalse(harness.dispatches.some((cmd) => cmd.type === "thread.stop"));
      }).pipe(Effect.provide(harness.layer));
    }),
);

it.effect(
  "deriveBlockedOnThreadWait clears blocked wait state when an active user steer is pending",
  () =>
    Effect.gen(function* () {
      const now = yield* DateTime.now;
      const waitTool: OrchestrationV2TurnItem = {
        id: TurnItemId.make("item:wait-tool"),
        threadId: parentThreadId,
        runId: parentRunId,
        nodeId: NodeId.make("node:mgr-root"),
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        type: "dynamic_tool",
        status: "running",
        title: "Waiting for thread",
        toolName: "t3_thread_wait",
        input: { threadId: childThreadId },
        startedAt: now,
        completedAt: null,
        updatedAt: now,
      };
      const steerItem: OrchestrationV2TurnItem = {
        id: TurnItemId.make("item:user-steer"),
        threadId: parentThreadId,
        runId: parentRunId,
        nodeId: NodeId.make("node:mgr-root"),
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 2,
        type: "user_message",
        status: "pending",
        title: null,
        messageId: "msg:steer-1" as never,
        inputIntent: "steer",
        deliveryState: "delivered",
        text: "Check status now",
        attachments: [],
        createdBy: "user",
        creationSource: "web",
        startedAt: now,
        completedAt: null,
        updatedAt: now,
      };

      assert.isTrue(
        deriveBlockedOnThreadWait({
          activeRun: { id: parentRunId, status: "running" },
          turnItems: [waitTool],
        }),
      );
      assert.isFalse(
        deriveBlockedOnThreadWait({
          activeRun: { id: parentRunId, status: "running" },
          turnItems: [waitTool, steerItem],
        }),
      );
    }),
);
