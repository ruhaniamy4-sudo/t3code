import Constants from "expo-constants";
import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

export interface LocalSmartNotificationPayload {
  readonly alertId: string;
  readonly title: string;
  readonly body: string;
  readonly environmentId: string;
  readonly threadId: string;
  readonly managerThreadId?: string | null;
  readonly taskId?: string | null;
  readonly approvalRequestId?: string | null;
  readonly threadPath: string;
  readonly canReply: boolean;
  readonly canApprove: boolean;
  readonly replyLabel?: string;
  readonly replyPlaceholder?: string;
  readonly approveLabel?: string;
  readonly declineLabel?: string;
}

export interface FloatingBubbleUpdatePayload {
  readonly title: string;
  readonly subtitle: string;
  readonly badgeCount: number;
  readonly needsInput: boolean;
  readonly deepLinkPath: string | null;
}

interface NativeFloatingBubbleModule {
  isSupported(): boolean;
  canDrawOverlays(): boolean;
  requestOverlayPermission(): boolean;
  showOrUpdate(
    scheme: string,
    title: string,
    subtitle: string,
    badgeCount: number,
    needsInput: boolean,
    deepLinkPath: string | null,
  ): boolean;
  hide(): void;
  isShowing(): boolean;
}

interface NativeSmartNotificationsModule {
  areNotificationsEnabled?(): boolean;
  postLocalSmartNotification?(scheme: string, payload: Record<string, unknown>): boolean;
  cancelLocalSmartNotification?(threadGroup: string): void;
  consumePendingSmartActions?(): ReadonlyArray<Record<string, unknown>>;
  addListener?(
    eventName: "onSmartNotificationAction",
    listener: (payload: Record<string, unknown>) => void,
  ): { readonly remove: () => void };
}

const floatingBubbleNative =
  Platform.OS === "android"
    ? requireOptionalNativeModule<NativeFloatingBubbleModule>("T3FloatingBubble")
    : null;

const agentNotificationsNative =
  Platform.OS === "android"
    ? requireOptionalNativeModule<NativeSmartNotificationsModule>("T3AgentNotifications")
    : null;

function appScheme(): string {
  const scheme = Constants.expoConfig?.scheme;
  return (Array.isArray(scheme) ? scheme[0] : scheme) ?? "t3code";
}

export function supportsAndroidFloatingBubble(): boolean {
  return Platform.OS === "android" && floatingBubbleNative?.isSupported?.() === true;
}

export function canDrawAndroidFloatingBubble(): boolean {
  return Platform.OS === "android" && floatingBubbleNative?.canDrawOverlays?.() === true;
}

export function requestAndroidOverlayPermission(): boolean {
  return floatingBubbleNative?.requestOverlayPermission?.() === true;
}

export function showOrUpdateAndroidFloatingBubble(payload: FloatingBubbleUpdatePayload): boolean {
  if (!floatingBubbleNative?.showOrUpdate) return false;
  return floatingBubbleNative.showOrUpdate(
    appScheme(),
    payload.title,
    payload.subtitle,
    payload.badgeCount,
    payload.needsInput,
    payload.deepLinkPath,
  );
}

export function hideAndroidFloatingBubble(): void {
  floatingBubbleNative?.hide?.();
}

export function supportsAndroidLocalSmartNotifications(): boolean {
  return (
    Platform.OS === "android" &&
    typeof agentNotificationsNative?.postLocalSmartNotification === "function"
  );
}

export function areAndroidLocalNotificationsEnabled(): boolean {
  return agentNotificationsNative?.areNotificationsEnabled?.() === true;
}

export function postAndroidLocalSmartNotification(payload: LocalSmartNotificationPayload): boolean {
  if (!agentNotificationsNative?.postLocalSmartNotification) return false;
  return agentNotificationsNative.postLocalSmartNotification(appScheme(), {
    alertId: payload.alertId,
    title: payload.title,
    body: payload.body,
    environmentId: payload.environmentId,
    threadId: payload.threadId,
    managerThreadId: payload.managerThreadId ?? null,
    taskId: payload.taskId ?? null,
    approvalRequestId: payload.approvalRequestId ?? null,
    threadPath: payload.threadPath,
    canReply: payload.canReply,
    canApprove: payload.canApprove,
    ...(payload.replyLabel ? { replyLabel: payload.replyLabel } : {}),
    ...(payload.replyPlaceholder ? { replyPlaceholder: payload.replyPlaceholder } : {}),
    ...(payload.approveLabel ? { approveLabel: payload.approveLabel } : {}),
    ...(payload.declineLabel ? { declineLabel: payload.declineLabel } : {}),
  });
}

export function cancelAndroidLocalSmartNotification(environmentId: string, threadId: string): void {
  agentNotificationsNative?.cancelLocalSmartNotification?.(`${environmentId}:${threadId}`);
}

export function consumePendingAndroidSmartActions(): ReadonlyArray<Record<string, unknown>> {
  return agentNotificationsNative?.consumePendingSmartActions?.() ?? [];
}

export function subscribeAndroidSmartNotificationActions(
  listener: (payload: Record<string, unknown>) => void,
): () => void {
  if (typeof agentNotificationsNative?.addListener !== "function") {
    return () => {};
  }
  const subscription = agentNotificationsNative.addListener("onSmartNotificationAction", listener);
  return () => {
    subscription.remove();
  };
}
