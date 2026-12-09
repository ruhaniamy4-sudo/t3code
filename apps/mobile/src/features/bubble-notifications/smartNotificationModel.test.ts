import type { EnvironmentId, MessageId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_BUBBLE_NOTIFICATION_PREFERENCES,
  getBubbleNotificationPreferences,
  parseBubbleNotificationPreferences,
  resetBubbleNotificationPreferencesForTests,
  setBubbleNotificationPreferences,
} from "./bubbleNotificationsPrefs";
import {
  buildThreadDeepLinkPath,
  deriveFloatingBubbleRecentMessages,
  deriveFloatingBubbleSnapshot,
  deriveSmartNotificationEvents,
  parseSmartNotificationAction,
  shellKey,
  snapshotObservedShell,
  type ObservedThreadShell,
  type ThreadTransitionSnapshot,
} from "./smartNotificationModel";

const FIXED_TIME = DateTime.makeUnsafe("2026-12-09T08:00:00.000Z");

function makeShell(
  id: string,
  overrides: Partial<ObservedThreadShell["source"]> & {
    readonly title?: string;
    readonly environmentId?: string;
    readonly parentThreadId?: ThreadId | null;
  } = {},
): ObservedThreadShell {
  return {
    environmentId: (overrides.environmentId ?? "env-1") as EnvironmentId,
    id: id as ThreadId,
    title: overrides.title ?? "Trailer Render Worker",
    source: {
      status: overrides.status ?? "idle",
      activityRunStatus: overrides.activityRunStatus ?? null,
      lastError: overrides.lastError ?? null,
      pendingRuntimeRequest: overrides.pendingRuntimeRequest ?? null,
      latestVisibleMessage: overrides.latestVisibleMessage ?? null,
      lineage: overrides.lineage ?? { parentThreadId: overrides.parentThreadId ?? null },
      runtimeMode: overrides.runtimeMode ?? "approval-required",
      interactionMode: overrides.interactionMode ?? "default",
    },
  };
}

describe("smartNotificationModel", () => {
  beforeEach(() => {
    resetBubbleNotificationPreferencesForTests();
  });

  it("does not emit notifications on initial baseline hydration", () => {
    const runningShell = makeShell("thread-1", {
      status: "running",
      activityRunStatus: "running",
    });
    const result = deriveSmartNotificationEvents({
      previousByKey: new Map(),
      currentShells: [runningShell],
      activeThreadPath: null,
      appInForeground: false,
      directReplyEnabled: true,
      seenAlertIds: new Set(),
    });

    expect(result.events).toEqual([]);
    expect(result.nextByKey.get(shellKey("env-1", "thread-1"))?.active).toBe(true);
  });

  it("emits completion, failure, approval, and question notifications with honest action flags", () => {
    const runningShell = makeShell("thread-1", {
      status: "running",
      activityRunStatus: "running",
      parentThreadId: "thread-manager" as ThreadId,
    });
    const baseline = new Map<string, ThreadTransitionSnapshot>([
      [shellKey("env-1", "thread-1"), snapshotObservedShell(runningShell)],
    ]);

    const completedShell = makeShell("thread-1", {
      status: "completed",
      activityRunStatus: null,
      parentThreadId: "thread-manager" as ThreadId,
      latestVisibleMessage: {
        id: "msg-1" as MessageId,
        role: "assistant",
        text: "Rendered trailer v4 cleanly.",
        updatedAt: FIXED_TIME,
      },
    });

    const completed = deriveSmartNotificationEvents({
      previousByKey: baseline,
      currentShells: [completedShell],
      activeThreadPath: null,
      appInForeground: false,
      directReplyEnabled: true,
      seenAlertIds: new Set(),
    });

    expect(completed.events).toHaveLength(1);
    expect(completed.events[0]).toMatchObject({
      kind: "completed",
      environmentId: "env-1",
      threadId: "thread-1",
      managerThreadId: "thread-manager",
      body: "Rendered trailer v4 cleanly.",
      canReply: true,
      canApprove: false,
      approvalRequestId: null,
      threadPath: buildThreadDeepLinkPath("env-1", "thread-1"),
    });

    const approvalShell = makeShell("thread-1", {
      status: "running",
      activityRunStatus: "waiting",
      pendingRuntimeRequest: {
        id: "req-approve-1" as RuntimeRequestId,
        kind: "command",
        createdAt: FIXED_TIME,
      },
    });

    const approval = deriveSmartNotificationEvents({
      previousByKey: baseline,
      currentShells: [approvalShell],
      activeThreadPath: null,
      appInForeground: false,
      directReplyEnabled: true,
      seenAlertIds: new Set(),
    });

    expect(approval.events).toHaveLength(1);
    expect(approval.events[0]).toMatchObject({
      kind: "approval",
      approvalRequestId: "req-approve-1",
      canApprove: true,
      canReply: true,
    });

    const failedShell = makeShell("thread-1", {
      status: "failed",
      activityRunStatus: null,
      lastError: "Provider timed out after 20s",
    });
    const failed = deriveSmartNotificationEvents({
      previousByKey: baseline,
      currentShells: [failedShell],
      activeThreadPath: null,
      appInForeground: false,
      directReplyEnabled: false,
      seenAlertIds: new Set(),
    });
    expect(failed.events[0]).toMatchObject({
      kind: "failed",
      body: "Provider timed out after 20s",
      canReply: false,
      canApprove: false,
    });
  });

  it("suppresses alerts for the thread open in the foreground and deduplicates seen alertIds", () => {
    const runningShell = makeShell("thread-1", { status: "running", activityRunStatus: "running" });
    const baseline = new Map<string, ThreadTransitionSnapshot>([
      [shellKey("env-1", "thread-1"), snapshotObservedShell(runningShell)],
    ]);
    const completedShell = makeShell("thread-1", {
      status: "completed",
      activityRunStatus: null,
      latestVisibleMessage: {
        id: "msg-2" as MessageId,
        role: "assistant",
        text: "Done.",
        updatedAt: FIXED_TIME,
      },
    });

    const suppressed = deriveSmartNotificationEvents({
      previousByKey: baseline,
      currentShells: [completedShell],
      activeThreadPath: buildThreadDeepLinkPath("env-1", "thread-1"),
      appInForeground: true,
      directReplyEnabled: true,
      seenAlertIds: new Set(),
    });
    expect(suppressed.events).toEqual([]);

    const deduped = deriveSmartNotificationEvents({
      previousByKey: baseline,
      currentShells: [completedShell],
      activeThreadPath: null,
      appInForeground: false,
      directReplyEnabled: true,
      seenAlertIds: new Set(["env-1:thread-1:completed:msg-2"]),
    });
    expect(deduped.events).toEqual([]);
  });

  it("derives honest floating system bubble state and hides in foreground or without overlay permission", () => {
    const shells = [
      makeShell("thread-run", {
        title: "Build APK",
        status: "running",
        activityRunStatus: "running",
      }),
      makeShell("thread-ask", {
        title: "Approve Deploy",
        status: "running",
        activityRunStatus: "waiting",
        pendingRuntimeRequest: {
          id: "req-1" as RuntimeRequestId,
          kind: "command",
          createdAt: FIXED_TIME,
        },
      }),
    ];

    const background = deriveFloatingBubbleSnapshot({
      shells,
      enabled: true,
      canDrawOverlays: true,
      appInForeground: false,
    });
    expect(background).toMatchObject({
      shouldShow: true,
      activeCount: 1,
      needsInputCount: 1,
      badgeCount: 2,
      needsInput: true,
      title: "1 agent needs input",
      subtitle: "Approve Deploy",
      deepLinkPath: buildThreadDeepLinkPath("env-1", "thread-ask"),
    });

    expect(
      deriveFloatingBubbleSnapshot({
        shells,
        enabled: true,
        canDrawOverlays: true,
        appInForeground: true,
      }).shouldShow,
    ).toBe(false);

    expect(
      deriveFloatingBubbleSnapshot({
        shells,
        enabled: true,
        canDrawOverlays: false,
        appInForeground: false,
      }).shouldShow,
    ).toBe(false);

    // Idle app hides floating bubble until real work is active
    expect(
      deriveFloatingBubbleSnapshot({
        shells: [makeShell("idle-thread", { status: "idle", activityRunStatus: null })],
        enabled: true,
        canDrawOverlays: true,
        appInForeground: false,
      }).shouldShow,
    ).toBe(false);

    // Active main-thread Working/Thinking/tool turn triggers floating bubble when backgrounded
    const mainTurnBubble = deriveFloatingBubbleSnapshot({
      shells: [
        makeShell("main-thread", {
          title: "Mobile UI Polish",
          status: "idle",
          activityRunStatus: null,
        }),
      ],
      enabled: true,
      canDrawOverlays: true,
      appInForeground: false,
      activeMainThreadTasks: [
        {
          environmentId: "env-1" as EnvironmentId,
          threadId: "main-thread" as ThreadId,
          title: "Mobile UI Polish",
          subtitle: "Thinking: Polishing animations",
          needsInput: false,
        },
      ],
    });
    expect(mainTurnBubble).toMatchObject({
      shouldShow: true,
      activeCount: 1,
      needsInputCount: 0,
      badgeCount: 1,
      needsInput: false,
      title: "1 agent running",
      subtitle: "Mobile UI Polish · Thinking: Polishing animations",
      deepLinkPath: buildThreadDeepLinkPath("env-1", "main-thread"),
      environmentId: "env-1",
      threadId: "main-thread",
      managerThreadId: null,
    });

    // Keeps bubble visible in Messenger Chat Head mode after a turn completes while still backgrounded
    expect(
      deriveFloatingBubbleSnapshot({
        shells: [makeShell("done-thread", { status: "completed", activityRunStatus: null })],
        enabled: true,
        canDrawOverlays: true,
        appInForeground: false,
        keepVisibleWhileBackgrounded: true,
      }).shouldShow,
    ).toBe(true);

    // Extracts last 3 recent chat preview messages (with latestVisibleMessage fallback)
    expect(
      deriveFloatingBubbleRecentMessages({
        projectionMessages: [
          { role: "user", text: "Message 1" },
          { role: "assistant", text: "Reply 1" },
          { role: "user", text: "Message 2" },
          { role: "assistant", text: "  Reply   2\nwith lines  " },
        ],
        maxMessages: 3,
      }),
    ).toEqual([
      { role: "assistant", text: "Reply 1" },
      { role: "user", text: "Message 2" },
      { role: "assistant", text: "Reply 2 with lines" },
    ]);

    expect(
      deriveFloatingBubbleRecentMessages({
        projectionMessages: null,
        latestVisibleMessage: { role: "assistant", text: "All tests green!" },
      }),
    ).toEqual([{ role: "assistant", text: "All tests green!" }]);

    // Inline reply emitted by the Floating System Bubble parses cleanly for direct dispatch
    expect(
      parseSmartNotificationAction({
        id: "bubble-reply-1",
        kind: "reply",
        environmentId: "env-1",
        threadId: "main-thread",
        managerThreadId: null,
        taskId: null,
        text: "  Focus on the navbar spacing next  ",
      }),
    ).toEqual({
      id: "bubble-reply-1",
      kind: "reply",
      environmentId: "env-1",
      threadId: "main-thread",
      managerThreadId: null,
      taskId: null,
      text: "Focus on the navbar spacing next",
    });
  });

  it("validates direct reply and approval quick actions strictly", () => {
    expect(
      parseSmartNotificationAction({
        id: "act-1",
        kind: "reply",
        environmentId: "env-1",
        threadId: "thread-child",
        managerThreadId: "thread-mgr",
        taskId: "task-1",
        text: "  Continue with v4  ",
      }),
    ).toEqual({
      id: "act-1",
      kind: "reply",
      environmentId: "env-1",
      threadId: "thread-child",
      managerThreadId: "thread-mgr",
      taskId: "task-1",
      text: "Continue with v4",
    });

    expect(
      parseSmartNotificationAction({
        id: "act-blank",
        kind: "reply",
        environmentId: "env-1",
        threadId: "thread-child",
        text: "   ",
      }),
    ).toBeNull();

    expect(
      parseSmartNotificationAction({
        id: "act-2",
        kind: "approval",
        environmentId: "env-1",
        threadId: "thread-child",
        requestId: "req-42",
        decision: "accept",
      }),
    ).toEqual({
      id: "act-2",
      kind: "approval",
      environmentId: "env-1",
      threadId: "thread-child",
      managerThreadId: null,
      taskId: null,
      requestId: "req-42",
      decision: "accept",
    });

    expect(
      parseSmartNotificationAction({
        id: "act-bad",
        kind: "approval",
        environmentId: "env-1",
        threadId: "thread-child",
        requestId: "req-42",
        decision: "allow-all",
      }),
    ).toBeNull();
  });

  it("persists and parses bubble and smart notification preferences cleanly", () => {
    expect(getBubbleNotificationPreferences()).toEqual(DEFAULT_BUBBLE_NOTIFICATION_PREFERENCES);
    const updated = setBubbleNotificationPreferences({
      floatingBubbleEnabled: true,
      directReplyEnabled: false,
    });
    expect(updated).toEqual({
      floatingBubbleEnabled: true,
      smartNotificationsEnabled: true,
      directReplyEnabled: false,
    });
    expect(parseBubbleNotificationPreferences("not-json")).toEqual(
      DEFAULT_BUBBLE_NOTIFICATION_PREFERENCES,
    );
    expect(
      parseBubbleNotificationPreferences(
        JSON.stringify({ floatingBubbleEnabled: true, smartNotificationsEnabled: false }),
      ),
    ).toEqual({
      floatingBubbleEnabled: true,
      smartNotificationsEnabled: false,
      directReplyEnabled: true,
    });
  });
});
