import type {
  EnvironmentId,
  NodeId,
  OrchestrationV2ThreadShell,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

export interface ObservedThreadShell {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly title: string;
  readonly source: Pick<
    OrchestrationV2ThreadShell,
    | "status"
    | "activityRunStatus"
    | "lastError"
    | "pendingRuntimeRequest"
    | "latestVisibleMessage"
    | "runtimeMode"
    | "interactionMode"
  > & {
    readonly activeRunId?: OrchestrationV2ThreadShell["activeRunId"] | undefined;
    readonly runningSubagentCount?: OrchestrationV2ThreadShell["runningSubagentCount"] | undefined;
    readonly pendingBackgroundTasks?: ReadonlyArray<unknown> | undefined;
    readonly lineage: Pick<OrchestrationV2ThreadShell["lineage"], "parentThreadId">;
  };
}

export interface ActiveMainThreadBubbleActivity {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly subtitle: string | null;
  readonly needsInput: boolean;
}

export type SmartNotificationEventKind = "approval" | "question" | "completed" | "failed";

export interface SmartNotificationEvent {
  readonly alertId: string;
  readonly kind: SmartNotificationEventKind;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly managerThreadId: ThreadId | null;
  readonly title: string;
  readonly body: string;
  readonly threadPath: string;
  readonly approvalRequestId: RuntimeRequestId | null;
  readonly canReply: boolean;
  readonly canApprove: boolean;
}

export interface FloatingBubbleChatPreviewMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
}

export interface FloatingBubbleSnapshot {
  readonly shouldShow: boolean;
  readonly activeCount: number;
  readonly needsInputCount: number;
  readonly badgeCount: number;
  readonly title: string;
  readonly subtitle: string;
  readonly needsInput: boolean;
  readonly deepLinkPath: string | null;
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId | null;
  readonly managerThreadId: ThreadId | null;
}

export function deriveFloatingBubbleRecentMessages(input: {
  readonly projectionMessages?:
    | ReadonlyArray<{ readonly role: string; readonly text: string }>
    | null
    | undefined;
  readonly latestVisibleMessage?:
    | { readonly role: string; readonly text: string }
    | null
    | undefined;
  readonly maxMessages?: number | undefined;
}): ReadonlyArray<FloatingBubbleChatPreviewMessage> {
  const maxMessages = Math.max(1, Math.min(5, input.maxMessages ?? 3));
  const normalized: FloatingBubbleChatPreviewMessage[] = [];
  for (const message of input.projectionMessages ?? []) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    const compact = message.text.replace(/\s+/gu, " ").trim();
    if (!compact) continue;
    normalized.push({
      role: message.role,
      text: compact.length > 220 ? `${compact.slice(0, 219)}…` : compact,
    });
  }
  if (normalized.length > 0) {
    return normalized.slice(-maxMessages);
  }
  const latest = input.latestVisibleMessage;
  if (latest && (latest.role === "user" || latest.role === "assistant")) {
    const compact = latest.text.replace(/\s+/gu, " ").trim();
    if (compact.length > 0) {
      return [
        {
          role: latest.role,
          text: compact.length > 220 ? `${compact.slice(0, 219)}…` : compact,
        },
      ];
    }
  }
  return [];
}

export type ParsedSmartNotificationAction =
  | {
      readonly id: string;
      readonly kind: "reply";
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
      readonly managerThreadId: ThreadId | null;
      readonly taskId: NodeId | null;
      readonly text: string;
    }
  | {
      readonly id: string;
      readonly kind: "approval";
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
      readonly managerThreadId: ThreadId | null;
      readonly taskId: NodeId | null;
      readonly requestId: RuntimeRequestId;
      readonly decision: "accept" | "decline";
    };

export interface ThreadTransitionSnapshot {
  readonly active: boolean;
  readonly status: string;
  readonly pendingRequestId: string | null;
  readonly latestMessageId: string | null;
}

export function buildThreadDeepLinkPath(environmentId: string, threadId: string): string {
  return `/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`;
}

export function shellKey(environmentId: string, threadId: string): string {
  return `${environmentId}:${threadId}`;
}

export function isApprovalRequestKind(kind: string | null | undefined): boolean {
  return kind === "command" || kind === "file-read" || kind === "file-change";
}

export function isShellActive(shell: ObservedThreadShell["source"]): boolean {
  const liveStatus = shell.activityRunStatus ?? shell.status;
  if (
    liveStatus === "preparing" ||
    liveStatus === "starting" ||
    liveStatus === "running" ||
    liveStatus === "waiting" ||
    liveStatus === "queued"
  ) {
    return true;
  }
  const isTerminal =
    liveStatus === "completed" ||
    liveStatus === "failed" ||
    liveStatus === "cancelled" ||
    liveStatus === "interrupted" ||
    liveStatus === "rolled_back";
  if (!isTerminal && shell.activeRunId !== null && shell.activeRunId !== undefined) {
    return true;
  }
  if ((shell.runningSubagentCount ?? 0) > 0) {
    return true;
  }
  if ((shell.pendingBackgroundTasks?.length ?? 0) > 0) {
    return true;
  }
  return false;
}

export function snapshotObservedShell(shell: ObservedThreadShell): ThreadTransitionSnapshot {
  return {
    active: isShellActive(shell.source),
    status: shell.source.activityRunStatus ?? shell.source.status,
    pendingRequestId: shell.source.pendingRuntimeRequest
      ? String(shell.source.pendingRuntimeRequest.id)
      : null,
    latestMessageId: shell.source.latestVisibleMessage
      ? String(shell.source.latestVisibleMessage.id)
      : null,
  };
}

function summarizeBody(
  kind: SmartNotificationEventKind,
  shell: ObservedThreadShell,
  resolve: MessageResolver = m,
): string {
  if (kind === "approval") {
    return resolve(msg("Approval required to continue."));
  }
  if (kind === "question") {
    return resolve(msg("Agent is waiting for your answer."));
  }
  if (kind === "failed") {
    const errorText = shell.source.lastError?.trim();
    return errorText && errorText.length > 0
      ? errorText.slice(0, 220)
      : resolve(msg("Run failed."));
  }
  const latest = shell.source.latestVisibleMessage;
  if (latest && latest.role === "assistant" && latest.text.trim().length > 0) {
    return latest.text.replace(/\s+/gu, " ").trim().slice(0, 220);
  }
  return resolve(msg("Task completed."));
}

/**
 * Computes deduplicated, non-spammy local smart notifications from observed shell transitions.
 * Never fires on initial hydration snapshot (when `previousByKey.size === 0`) and suppresses
 * alerts for the thread currently open on screen while the app is foregrounded.
 */
export function deriveSmartNotificationEvents(input: {
  readonly previousByKey: ReadonlyMap<string, ThreadTransitionSnapshot>;
  readonly currentShells: ReadonlyArray<ObservedThreadShell>;
  readonly activeThreadPath: string | null;
  readonly appInForeground: boolean;
  readonly directReplyEnabled: boolean;
  readonly seenAlertIds: ReadonlySet<string>;
}): {
  readonly events: ReadonlyArray<SmartNotificationEvent>;
  readonly nextByKey: Map<string, ThreadTransitionSnapshot>;
} {
  const nextByKey = new Map<string, ThreadTransitionSnapshot>();
  const events: SmartNotificationEvent[] = [];
  const hasBaseline = input.previousByKey.size > 0;

  for (const shell of input.currentShells) {
    const key = shellKey(String(shell.environmentId), String(shell.id));
    const nextSnap = snapshotObservedShell(shell);
    nextByKey.set(key, nextSnap);

    if (!hasBaseline) {
      continue;
    }

    const prevSnap = input.previousByKey.get(key);
    const threadPath = buildThreadDeepLinkPath(String(shell.environmentId), String(shell.id));
    const isVisibleInForeground = input.appInForeground && input.activeThreadPath === threadPath;
    if (isVisibleInForeground) {
      continue;
    }

    const title = shell.title.trim() || "T3 Code";
    const pending = shell.source.pendingRuntimeRequest;
    if (pending !== null && String(pending.id) !== prevSnap?.pendingRequestId) {
      const approval = isApprovalRequestKind(pending.kind);
      const kind: SmartNotificationEventKind = approval ? "approval" : "question";
      const alertId = `${key}:${kind}:${String(pending.id)}`;
      if (!input.seenAlertIds.has(alertId)) {
        events.push({
          alertId,
          kind,
          environmentId: shell.environmentId,
          threadId: shell.id,
          managerThreadId: shell.source.lineage.parentThreadId,
          title,
          body: summarizeBody(kind, shell),
          threadPath,
          approvalRequestId: approval ? pending.id : null,
          canReply: input.directReplyEnabled,
          canApprove: approval && input.directReplyEnabled,
        });
      }
      continue;
    }

    if (prevSnap?.active && !nextSnap.active) {
      const failed = shell.source.status === "failed" || Boolean(shell.source.lastError?.trim());
      const kind: SmartNotificationEventKind = failed ? "failed" : "completed";
      const suffix = nextSnap.latestMessageId ?? shell.source.status;
      const alertId = `${key}:${kind}:${suffix}`;
      if (!input.seenAlertIds.has(alertId)) {
        events.push({
          alertId,
          kind,
          environmentId: shell.environmentId,
          threadId: shell.id,
          managerThreadId: shell.source.lineage.parentThreadId,
          title,
          body: summarizeBody(kind, shell),
          threadPath,
          approvalRequestId: null,
          canReply: input.directReplyEnabled,
          canApprove: false,
        });
      }
    }
  }

  return { events, nextByKey };
}

/**
 * Computes honest live Floating System Bubble state from real observed thread shells.
 * Only shown when enabled, permitted, app is backgrounded, and there is real agent state.
 */
export function deriveFloatingBubbleSnapshot(input: {
  readonly shells: ReadonlyArray<ObservedThreadShell>;
  readonly enabled: boolean;
  readonly canDrawOverlays: boolean;
  readonly appInForeground: boolean;
  readonly keepVisibleWhileBackgrounded?: boolean | undefined;
  readonly activeMainThreadTasks?: ReadonlyArray<ActiveMainThreadBubbleActivity> | undefined;
}): FloatingBubbleSnapshot {
  let activeCount = 0;
  let needsInputCount = 0;
  let priorityShell: ObservedThreadShell | null = null;
  let runningShell: ObservedThreadShell | null = null;
  const activeShellKeys = new Set<string>();
  const needsInputShellKeys = new Set<string>();
  const activitySubtitleByKey = new Map<string, string>();

  for (const task of input.activeMainThreadTasks ?? []) {
    const key = shellKey(String(task.environmentId), String(task.threadId));
    if (task.subtitle) {
      activitySubtitleByKey.set(key, task.subtitle);
    }
  }

  for (const shell of input.shells) {
    const key = shellKey(String(shell.environmentId), String(shell.id));
    const hasPending = shell.source.pendingRuntimeRequest !== null;
    const active = isShellActive(shell.source);
    if (hasPending) {
      needsInputCount += 1;
      needsInputShellKeys.add(key);
      if (priorityShell === null) priorityShell = shell;
    } else if (active) {
      activeCount += 1;
      activeShellKeys.add(key);
      if (runningShell === null) runningShell = shell;
    }
  }

  let fallbackMainTask: ActiveMainThreadBubbleActivity | null = null;
  for (const task of input.activeMainThreadTasks ?? []) {
    const key = shellKey(String(task.environmentId), String(task.threadId));
    if (task.needsInput) {
      if (!needsInputShellKeys.has(key)) {
        needsInputCount += 1;
        needsInputShellKeys.add(key);
        if (activeShellKeys.has(key)) {
          activeCount = Math.max(0, activeCount - 1);
          activeShellKeys.delete(key);
        }
        if (priorityShell === null && fallbackMainTask === null) {
          fallbackMainTask = task;
        }
      }
    } else if (!activeShellKeys.has(key) && !needsInputShellKeys.has(key)) {
      activeCount += 1;
      activeShellKeys.add(key);
      if (runningShell === null && fallbackMainTask === null) {
        fallbackMainTask = task;
      }
    }
  }

  const badgeCount = needsInputCount + activeCount;
  const focus = priorityShell ?? runningShell ?? input.shells[0] ?? null;
  const shouldShow =
    input.enabled &&
    input.canDrawOverlays &&
    !input.appInForeground &&
    (badgeCount > 0 || input.keepVisibleWhileBackgrounded === true);

  const title =
    needsInputCount > 0
      ? needsInputCount === 1
        ? "1 agent needs input"
        : `${needsInputCount} agents need input`
      : activeCount > 0
        ? activeCount === 1
          ? "1 agent running"
          : `${activeCount} agents running`
        : "T3 Code";

  const focusKey = focus ? shellKey(String(focus.environmentId), String(focus.id)) : null;
  const liveDetailSubtitle = focusKey ? activitySubtitleByKey.get(focusKey) : null;
  const subtitle =
    fallbackMainTask &&
    priorityShell === null &&
    (fallbackMainTask.needsInput || runningShell === null)
      ? [fallbackMainTask.title.trim() || "T3 Code", fallbackMainTask.subtitle]
          .filter(Boolean)
          .join(" · ")
      : focus
        ? [focus.title.trim() || "Open T3 Code", liveDetailSubtitle].filter(Boolean).join(" · ")
        : "Tap Open T3 to return to your workspace";

  const mainFallback =
    fallbackMainTask !== null &&
    priorityShell === null &&
    (fallbackMainTask.needsInput || runningShell === null)
      ? fallbackMainTask
      : null;

  const deepLinkPath = mainFallback
    ? buildThreadDeepLinkPath(String(mainFallback.environmentId), String(mainFallback.threadId))
    : focus
      ? buildThreadDeepLinkPath(String(focus.environmentId), String(focus.id))
      : null;

  const targetEnvironmentId = mainFallback
    ? mainFallback.environmentId
    : (focus?.environmentId ?? null);
  const targetThreadId = mainFallback ? mainFallback.threadId : (focus?.id ?? null);
  const targetManagerThreadId = mainFallback
    ? null
    : (focus?.source.lineage.parentThreadId ?? null);

  return {
    shouldShow,
    activeCount,
    needsInputCount,
    badgeCount,
    title,
    subtitle,
    needsInput: needsInputCount > 0,
    deepLinkPath,
    environmentId: targetEnvironmentId,
    threadId: targetThreadId,
    managerThreadId: targetManagerThreadId,
  };
}

function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function parseSmartNotificationAction(
  raw: Record<string, unknown>,
): ParsedSmartNotificationAction | null {
  const id = readNonEmptyString(raw.id);
  const kind = readNonEmptyString(raw.kind);
  const environmentId = readNonEmptyString(raw.environmentId);
  const threadId = readNonEmptyString(raw.threadId);
  if (!id || !kind || !environmentId || !threadId) return null;

  const managerThreadId = readNonEmptyString(raw.managerThreadId) as ThreadId | null;
  const taskId = readNonEmptyString(raw.taskId) as NodeId | null;

  if (kind === "reply") {
    const text = readNonEmptyString(raw.text);
    if (!text) return null;
    return {
      id,
      kind: "reply",
      environmentId: environmentId as EnvironmentId,
      threadId: threadId as ThreadId,
      managerThreadId,
      taskId,
      text,
    };
  }

  if (kind === "approval") {
    const requestId = readNonEmptyString(raw.requestId);
    const decision = raw.decision;
    if (!requestId || (decision !== "accept" && decision !== "decline")) {
      return null;
    }
    return {
      id,
      kind: "approval",
      environmentId: environmentId as EnvironmentId,
      threadId: threadId as ThreadId,
      managerThreadId,
      taskId,
      requestId: requestId as RuntimeRequestId,
      decision,
    };
  }

  return null;
}
