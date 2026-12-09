import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  NodeId,
  PlanId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as TaskManagerEventStore from "./TaskManagerEventStore.ts";
import * as TaskManagerService from "./TaskManagerService.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

it.effect(
  "TaskManagerService verifies real file outputs, routes reply/approval/question strictly by taskId, and replays unseen worker completions",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const workspaceDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-taskmgr-ws-" });
      const attachmentsDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-taskmgr-att-" });

      // Create one real output file inside the workspace; leave another missing to verify honest existence reporting.
      const existingFile = path.join(workspaceDir, "outputs", "report.png");
      yield* fs.makeDirectory(path.join(workspaceDir, "outputs"), { recursive: true });
      yield* fs.writeFile(existingFile, new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));

      const now = yield* DateTime.now;
      const projectId = ProjectId.make("project:tm-1");
      const managerThreadId = ThreadId.make("thread:manager-tm-1");
      const childThreadId = ThreadId.make("thread:child-tm-1");
      const taskId = NodeId.make("node:task-tm-1");
      const runId = RunId.make("run:child-tm-1");
      const approvalRequestId = RuntimeRequestId.make("req:approval-1");
      const questionRequestId = RuntimeRequestId.make("req:question-1");
      const instanceId = ProviderInstanceId.make("codex");
      const driver = ProviderDriverKind.make("codex");

      const subagent: OrchestrationV2Subagent = {
        id: taskId,
        threadId: managerThreadId,
        runId: RunId.make("run:manager-1"),
        parentNodeId: NodeId.make("node:mgr-root"),
        origin: "app_owned",
        createdBy: "agent",
        driver,
        providerInstanceId: instanceId,
        providerThreadId: null,
        childThreadId,
        nativeTaskRef: null,
        prompt: "Generate trailer report",
        title: "Trailer Report",
        model: "gpt-5.4",
        status: "running",
        result: null,
        startedAt: now,
        completedAt: null,
        updatedAt: now,
      };

      const sentCalls: Array<ThreadManagement.ThreadManagementSendInput> = [];
      const dispatchedCommands: Array<OrchestrationV2ServerCommand> = [];

      const childProjection: Pick<
        OrchestrationV2ThreadProjection,
        "thread" | "runs" | "messages" | "turnItems" | "runtimeRequests" | "plans" | "nodes"
      > = {
        thread: {
          id: childThreadId,
          projectId,
          title: "Trailer Report",
          providerInstanceId: instanceId,
          modelSelection: { instanceId, model: "gpt-5.4" },
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: workspaceDir,
          lineage: {
            rootThreadId: managerThreadId,
            parentThreadId: managerThreadId,
            relationshipToParent: "subagent",
          },
          forkedFrom: { type: "node", nodeId: taskId },
          createdBy: "agent",
          creationSource: "mcp",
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
          lastVisitedAt: null,
          deletedAt: null,
        },
        runs: [
          {
            id: runId,
            threadId: childThreadId,
            ordinal: 1,
            status: "running",
            providerInstanceId: instanceId,
            modelSelection: { instanceId, model: "gpt-5.4" },
            userMessageId: MessageId.make("msg:child-start"),
            rootNodeId: NodeId.make("node:child-root"),
            providerThreadId: null,
            activeAttemptId: null,
            contextHandoffId: null,
            checkpointId: null,
            requestedAt: now,
            startedAt: now,
            completedAt: null,
          },
        ],
        nodes: [
          {
            id: NodeId.make("node:child-root"),
            threadId: childThreadId,
            runId,
            parentNodeId: null,
            rootNodeId: NodeId.make("node:child-root"),
            kind: "root_turn",
            status: "running",
            countsForRun: true,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            runtimeRequestId: null,
            checkpointScopeId: null,
            startedAt: now,
            completedAt: null,
          },
        ],
        messages: [
          {
            id: MessageId.make("msg:child-asst-1"),
            threadId: childThreadId,
            runId,
            nodeId: NodeId.make("node:child-root"),
            role: "assistant",
            text: "Rendered outputs/report.png and awaiting approval.",
            attachments: [],
            streaming: false,
            createdBy: "agent",
            creationSource: "provider",
            createdAt: now,
            updatedAt: now,
          },
        ],
        turnItems: [
          {
            id: TurnItemId.make("item:fc-1"),
            threadId: childThreadId,
            runId,
            nodeId: NodeId.make("node:child-root"),
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 1,
            type: "file_change",
            status: "completed",
            title: "Wrote outputs",
            fileName: "outputs/report.png",
            changes: [
              { path: "outputs/report.png", operation: "create" },
              { path: "outputs/deleted.mp4", operation: "create" },
              { path: "../outside-secret.txt", operation: "create" },
            ],
            startedAt: now,
            completedAt: now,
            updatedAt: now,
          },
          {
            id: TurnItemId.make("item:approval-1"),
            threadId: childThreadId,
            runId,
            nodeId: NodeId.make("node:child-root"),
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 2,
            type: "approval_request",
            status: "waiting",
            title: "Approve upload script",
            requestId: approvalRequestId,
            requestKind: "command",
            prompt: "Run publish.sh?",
            startedAt: now,
            completedAt: null,
            updatedAt: now,
          },
          {
            id: TurnItemId.make("item:question-1"),
            threadId: childThreadId,
            runId,
            nodeId: NodeId.make("node:child-root"),
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 3,
            type: "user_input_request",
            status: "waiting",
            title: null,
            requestId: questionRequestId,
            questions: [
              {
                id: "q1",
                header: "Format",
                question: "Export 1080p or 4K?",
                options: [{ label: "4K", description: "Full resolution" }],
              },
            ],
            startedAt: now,
            completedAt: null,
            updatedAt: now,
          },
        ],
        runtimeRequests: [
          {
            id: approvalRequestId,
            nodeId: NodeId.make("node:child-root"),
            providerTurnId: null,
            nativeRequestRef: null,
            kind: "command",
            status: "pending",
            responseCapability: {
              type: "live",
              providerSessionId: ProviderSessionId.make("session:child-1"),
            },
            createdAt: now,
            resolvedAt: null,
          },
          {
            id: questionRequestId,
            nodeId: NodeId.make("node:child-root"),
            providerTurnId: null,
            nativeRequestRef: null,
            kind: "user_input",
            status: "pending",
            responseCapability: {
              type: "live",
              providerSessionId: ProviderSessionId.make("session:child-1"),
            },
            createdAt: now,
            resolvedAt: null,
          },
        ],
        plans: [
          {
            id: PlanId.make("plan:todo-1"),
            threadId: childThreadId,
            runId,
            nodeId: NodeId.make("node:child-root"),
            kind: "todo_list",
            status: "active",
            steps: [
              { id: "s1", text: "Gather frames", status: "completed" },
              { id: "s2", text: "Export report", status: "running" },
            ],
          },
        ],
      };

      const threadManagementLayer = Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadRecords: (threadId: ThreadId) => {
          if (threadId === managerThreadId) {
            return Effect.succeed({
              thread: { ...childProjection.thread, id: managerThreadId, title: "Manager" },
              subagents: [subagent],
            } as never);
          }
          if (threadId === childThreadId) {
            return Effect.succeed(childProjection as never);
          }
          return Effect.fail({ _tag: "OrchestratorProjectionError" } as never);
        },
        getThreadShell: (threadId: ThreadId) =>
          Effect.succeed(
            threadId === childThreadId
              ? ({
                  id: childThreadId,
                  projectId,
                  lineage: childProjection.thread.lineage,
                  forkedFrom: childProjection.thread.forkedFrom,
                  deletedAt: null,
                } as unknown as OrchestrationV2ThreadShell)
              : null,
          ),
        sendToThread: (input: ThreadManagement.ThreadManagementSendInput) => {
          sentCalls.push(input);
          return Effect.succeed({
            dispatch: { sequence: 1, replayed: false, storedEvents: [] },
            message: {
              id: input.messageId,
              threadId: input.threadId,
              runId,
              nodeId: null,
              role: "user",
              text: input.text,
              attachments: [],
              streaming: false,
              deliveryState: "delivered",
              createdBy: input.createdBy,
              creationSource: input.creationSource,
              createdAt: now,
              updatedAt: now,
            },
            run: childProjection.runs[0]!,
            turnItem: null,
            delivery: "steered",
          } as never);
        },
        dispatch: (command: OrchestrationV2ServerCommand) => {
          dispatchedCommands.push(command);
          return Effect.succeed({ sequence: 2, replayed: false, storedEvents: [] } as never);
        },
        streamDomainEvents: Stream.empty,
      });

      const testLayer = TaskManagerService.layer.pipe(
        Layer.provideMerge(TaskManagerEventStore.layer),
        Layer.provide(SqlitePersistence.layerMemory),
        Layer.provide(NodeCrypto.layer),
        Layer.provide(threadManagementLayer),
        Layer.provide(
          Layer.mock(ProjectService.ProjectService)({ getById: () => Effect.succeedNone }),
        ),
        Layer.provide(
          Layer.succeed(ServerConfig.ServerConfig, {
            attachmentsDir,
          } as unknown as ServerConfig.ServerConfig["Service"]),
        ),
      );

      yield* Effect.gen(function* () {
        const service = yield* TaskManagerService.TaskManagerService;
        const eventStore = yield* TaskManagerEventStore.TaskManagerEventStore;

        const listed = yield* service.listTasks({ managerThreadId });
        assert.equal(listed.tasks.length, 1);
        assert.equal(listed.tasks[0]?.taskId, taskId);
        assert.equal(listed.tasks[0]?.status, "needs_input");
        assert.equal(listed.tasks[0]?.progressPercent, 50);
        assert.equal(listed.tasks[0]?.progressLabel, "Export report");

        const detail = yield* service.getTaskDetail({ managerThreadId, taskId });
        // Path traversal (../outside-secret.txt) MUST be dropped; existing file reports real size & assetResource; deleted file reports exists=false.
        assert.equal(detail.outputs.length, 2);
        const existing = detail.outputs.find((o) => o.relativePath === "outputs/report.png");
        const missing = detail.outputs.find((o) => o.relativePath === "outputs/deleted.mp4");
        assert.isTrue(existing?.exists);
        assert.equal(existing?.sizeBytes, 8);
        assert.equal(existing?.mimeType, "image/png");
        assert.isTrue(existing?.previewable);
        assert.equal(existing?.assetResource?._tag, "media-file");
        assert.isFalse(missing?.exists);
        assert.equal(missing?.unavailableReason, "deleted");
        assert.isFalse(missing?.previewable);

        // Reply routes strictly to childThreadId, never managerThreadId.
        const replied = yield* service.replyToTask({
          managerThreadId,
          taskId,
          text: "Proceed with 4K export",
          mode: "steer",
          commandId: CommandId.make("cmd:reply-1"),
        });
        assert.equal(replied.childThreadId, childThreadId);
        assert.equal(replied.deliveryState, "delivered");
        assert.equal(sentCalls.length, 1);
        assert.equal(sentCalls[0]?.threadId, childThreadId);

        // Unknown taskId fails cleanly rather than routing to manager.
        const unknownExit = yield* Effect.exit(
          service.replyToTask({
            managerThreadId,
            taskId: NodeId.make("node:does-not-exist"),
            text: "Should fail",
          }),
        );
        assert.isTrue(unknownExit._tag === "Failure");

        // Resolve approval & answer question route strictly to childThreadId.
        const approvalRes = yield* service.resolveApproval({
          managerThreadId,
          taskId,
          requestId: approvalRequestId,
          decision: "accept",
        });
        assert.isTrue(approvalRes.resolved);

        const answerRes = yield* service.answerQuestion({
          managerThreadId,
          taskId,
          requestId: questionRequestId,
          answers: { q1: "4K" },
        });
        assert.isTrue(answerRes.resolved);
        assert.equal(dispatchedCommands.length, 2);
        assert.equal(dispatchedCommands[0]?.type, "runtime-request.respond");
        assert.equal(dispatchedCommands[1]?.type, "runtime-request.respond");

        // Durable completion event replays on reconnect without requiring a user prompt.
        yield* eventStore.append({
          idempotencyKey: "terminal:task-tm-1:completed",
          managerThreadId,
          taskId,
          childThreadId,
          type: "task.completed",
          triggersManagerTurn: true,
          summary: "Report generated and delivered",
        });
        const replayed = yield* service
          .subscribeEvents({ managerThreadId, afterSequence: 0 })
          .pipe(Stream.take(2), Stream.runCollect);
        assert.equal(replayed[0]?.kind, "event");
        if (replayed[0]?.kind === "event") {
          assert.equal(replayed[0].event.summary, "Report generated and delivered");
        }
        assert.equal(replayed[1]?.kind, "synchronized");
      }).pipe(Effect.provide(testLayer));
    }).pipe(Effect.provide(NodeServices.layer)),
);
