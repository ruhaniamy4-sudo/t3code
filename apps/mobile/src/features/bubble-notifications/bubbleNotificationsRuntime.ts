import { MessageId } from "@t3tools/contracts";
import { AppState, Platform } from "react-native";

import { runtime } from "../../lib/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";
import { threadDeepLinkOnScreen } from "../agent-awareness/notificationPayload";
import { taskManagerEnvironment } from "../task-manager/taskManagerEnvironment";
import {
  getActiveMainThreadTaskActivities,
  subscribeActiveMainThreadTaskActivities,
} from "../task-manager/taskManagerStore";
import {
  getBubbleNotificationPreferences,
  hydrateBubbleNotificationPreferences,
  subscribeBubbleNotificationPreferences,
} from "./bubbleNotificationsPrefs";
import {
  canDrawAndroidFloatingBubble,
  consumePendingAndroidSmartActions,
  hideAndroidFloatingBubble,
  postAndroidLocalSmartNotification,
  showOrUpdateAndroidFloatingBubble,
  subscribeAndroidSmartNotificationActions,
  supportsAndroidFloatingBubble,
  supportsAndroidLocalSmartNotifications,
} from "./nativeBridge";
import {
  deriveFloatingBubbleSnapshot,
  deriveSmartNotificationEvents,
  parseSmartNotificationAction,
  type ObservedThreadShell,
  type ParsedSmartNotificationAction,
  type ThreadTransitionSnapshot,
} from "./smartNotificationModel";

let activeThreadPath: string | null = null;

export function setBubbleNotificationPathname(pathname: string): void {
  activeThreadPath = threadDeepLinkOnScreen(pathname);
}

async function dispatchSmartAction(
  action: ParsedSmartNotificationAction,
  shellsByKey: ReadonlyMap<string, ObservedThreadShell>,
): Promise<void> {
  if (action.kind === "reply") {
    const messageId = MessageId.make(
      `notif-reply-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    );
    if (action.taskId !== null && action.managerThreadId !== null) {
      await runtime.runPromiseExit(
        taskManagerEnvironment.replyToTask.run(appAtomRegistry, {
          environmentId: action.environmentId,
          input: {
            managerThreadId: action.managerThreadId,
            taskId: action.taskId,
            text: action.text,
            mode: "auto",
            messageId,
          },
        }),
      );
      return;
    }
    const targetShell = shellsByKey.get(
      `${String(action.environmentId)}:${String(action.threadId)}`,
    );
    await runtime.runPromiseExit(
      threadEnvironment.startTurn.run(appAtomRegistry, {
        environmentId: action.environmentId,
        input: {
          threadId: action.threadId,
          message: {
            messageId,
            role: "user",
            text: action.text,
            attachments: [],
          },
          runtimeMode: targetShell?.source.runtimeMode ?? "approval-required",
          interactionMode: targetShell?.source.interactionMode ?? "default",
          dispatchMode: "auto",
        },
      }),
    );
    return;
  }

  if (action.taskId !== null && action.managerThreadId !== null) {
    await runtime.runPromiseExit(
      taskManagerEnvironment.resolveApproval.run(appAtomRegistry, {
        environmentId: action.environmentId,
        input: {
          managerThreadId: action.managerThreadId,
          taskId: action.taskId,
          requestId: action.requestId,
          decision: action.decision,
        },
      }),
    );
    return;
  }

  await runtime.runPromiseExit(
    threadEnvironment.respondToApproval.run(appAtomRegistry, {
      environmentId: action.environmentId,
      input: {
        threadId: action.threadId,
        requestId: action.requestId,
        decision: action.decision,
      },
    }),
  );
}

/**
 * Installs app-lifetime coordination for:
 * 1. Local/WS-driven Android smart notifications (works without T3 Connect) with inline RemoteInput reply & approvals
 * 2. Android Floating System Bubble (`SYSTEM_ALERT_WINDOW`) synced to real active/needs-input thread shells
 */
export function installBubbleNotificationsRuntime(): () => void {
  if (Platform.OS !== "android") {
    return () => {};
  }

  let disposed = false;
  let previousByKey = new Map<string, ThreadTransitionSnapshot>();
  const seenAlertIds = new Set<string>();
  const handledActionIds = new Set<string>();

  const readObservedShells = (): ReadonlyArray<ObservedThreadShell> =>
    appAtomRegistry.get(environmentThreadShells.liveNavigationThreadShellsAtom).map((shell) => ({
      environmentId: shell.environmentId,
      id: shell.id,
      title: shell.title,
      source: shell.source,
    }));

  const processRawAction = (raw: Record<string, unknown>) => {
    if (disposed) return;
    const parsed = parseSmartNotificationAction(raw);
    if (!parsed || handledActionIds.has(parsed.id)) return;
    handledActionIds.add(parsed.id);
    if (handledActionIds.size > 128) {
      const oldest = handledActionIds.values().next().value;
      if (oldest !== undefined) handledActionIds.delete(oldest);
    }
    const shellsByKey = new Map<string, ObservedThreadShell>();
    for (const shell of readObservedShells()) {
      shellsByKey.set(`${String(shell.environmentId)}:${String(shell.id)}`, shell);
    }
    void dispatchSmartAction(parsed, shellsByKey);
  };

  const drainPendingActions = () => {
    if (disposed || !supportsAndroidLocalSmartNotifications()) return;
    for (const raw of consumePendingAndroidSmartActions()) {
      processRawAction(raw);
    }
  };

  const syncBubbleAndNotifications = () => {
    if (disposed) return;
    const prefs = getBubbleNotificationPreferences();
    const appInForeground = AppState.currentState === "active";
    const currentShells = readObservedShells();

    const { events, nextByKey } = deriveSmartNotificationEvents({
      previousByKey,
      currentShells,
      activeThreadPath,
      appInForeground,
      directReplyEnabled: prefs.directReplyEnabled,
      seenAlertIds,
    });
    previousByKey = nextByKey;

    if (prefs.smartNotificationsEnabled && supportsAndroidLocalSmartNotifications()) {
      for (const event of events) {
        seenAlertIds.add(event.alertId);
        postAndroidLocalSmartNotification({
          alertId: event.alertId,
          title: event.title,
          body: event.body,
          environmentId: String(event.environmentId),
          threadId: String(event.threadId),
          managerThreadId: event.managerThreadId ? String(event.managerThreadId) : null,
          approvalRequestId: event.approvalRequestId ? String(event.approvalRequestId) : null,
          threadPath: event.threadPath,
          canReply: event.canReply,
          canApprove: event.canApprove,
        });
      }
      if (seenAlertIds.size > 256) {
        const excess = seenAlertIds.size - 128;
        let removed = 0;
        for (const id of seenAlertIds) {
          seenAlertIds.delete(id);
          removed += 1;
          if (removed >= excess) break;
        }
      }
    }

    if (supportsAndroidFloatingBubble()) {
      const snapshot = deriveFloatingBubbleSnapshot({
        shells: currentShells,
        enabled: prefs.floatingBubbleEnabled,
        canDrawOverlays: canDrawAndroidFloatingBubble(),
        appInForeground,
        activeMainThreadTasks: getActiveMainThreadTaskActivities(),
      });
      if (snapshot.shouldShow) {
        showOrUpdateAndroidFloatingBubble({
          title: snapshot.title,
          subtitle: snapshot.subtitle,
          badgeCount: snapshot.badgeCount,
          needsInput: snapshot.needsInput,
          deepLinkPath: snapshot.deepLinkPath,
        });
      } else {
        hideAndroidFloatingBubble();
      }
    }
  };

  void hydrateBubbleNotificationPreferences().then(() => {
    if (disposed) return;
    syncBubbleAndNotifications();
    drainPendingActions();
  });

  const unsubscribeShells = appAtomRegistry.subscribe(
    environmentThreadShells.liveNavigationThreadShellsAtom,
    () => {
      syncBubbleAndNotifications();
    },
  );
  const unsubscribePrefs = subscribeBubbleNotificationPreferences(() => {
    syncBubbleAndNotifications();
  });
  const unsubscribeMainThreadTasks = subscribeActiveMainThreadTaskActivities(() => {
    syncBubbleAndNotifications();
  });
  const unsubscribeActions = subscribeAndroidSmartNotificationActions(processRawAction);
  const appStateSubscription = AppState.addEventListener("change", () => {
    syncBubbleAndNotifications();
    drainPendingActions();
  });

  return () => {
    disposed = true;
    unsubscribeShells();
    unsubscribePrefs();
    unsubscribeMainThreadTasks();
    unsubscribeActions();
    appStateSubscription.remove();
    hideAndroidFloatingBubble();
  };
}
