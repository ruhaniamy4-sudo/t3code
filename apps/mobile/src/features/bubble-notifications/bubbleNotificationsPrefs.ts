import { useSyncExternalStore } from "react";

export interface BubbleNotificationPreferences {
  readonly floatingBubbleEnabled: boolean;
  readonly smartNotificationsEnabled: boolean;
  readonly directReplyEnabled: boolean;
}

export const DEFAULT_BUBBLE_NOTIFICATION_PREFERENCES: BubbleNotificationPreferences = {
  floatingBubbleEnabled: false,
  smartNotificationsEnabled: true,
  directReplyEnabled: true,
};

const STORAGE_KEY = "t3code.bubble_notifications.prefs.v1";

type SecureStoreModule = {
  readonly getItemAsync: (key: string) => Promise<string | null>;
  readonly setItemAsync: (key: string, value: string) => Promise<void>;
};

let secureStorePromise: Promise<SecureStoreModule | null> | null = null;
function loadSecureStore(): Promise<SecureStoreModule | null> {
  if (typeof globalThis === "undefined" || !("__DEV__" in globalThis)) {
    return Promise.resolve(null);
  }
  if (secureStorePromise === null) {
    secureStorePromise = import("expo-secure-store").catch(() => null);
  }
  return secureStorePromise;
}

let currentPrefs: BubbleNotificationPreferences = DEFAULT_BUBBLE_NOTIFICATION_PREFERENCES;
let hydrated = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function parseBubbleNotificationPreferences(
  raw: string | null | undefined,
): BubbleNotificationPreferences {
  if (!raw) return DEFAULT_BUBBLE_NOTIFICATION_PREFERENCES;
  try {
    const parsed = JSON.parse(raw) as Partial<Record<keyof BubbleNotificationPreferences, unknown>>;
    return {
      floatingBubbleEnabled:
        typeof parsed.floatingBubbleEnabled === "boolean"
          ? parsed.floatingBubbleEnabled
          : DEFAULT_BUBBLE_NOTIFICATION_PREFERENCES.floatingBubbleEnabled,
      smartNotificationsEnabled:
        typeof parsed.smartNotificationsEnabled === "boolean"
          ? parsed.smartNotificationsEnabled
          : DEFAULT_BUBBLE_NOTIFICATION_PREFERENCES.smartNotificationsEnabled,
      directReplyEnabled:
        typeof parsed.directReplyEnabled === "boolean"
          ? parsed.directReplyEnabled
          : DEFAULT_BUBBLE_NOTIFICATION_PREFERENCES.directReplyEnabled,
    };
  } catch {
    return DEFAULT_BUBBLE_NOTIFICATION_PREFERENCES;
  }
}

export function getBubbleNotificationPreferences(): BubbleNotificationPreferences {
  return currentPrefs;
}

export function subscribeBubbleNotificationPreferences(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useBubbleNotificationPreferences(): BubbleNotificationPreferences {
  return useSyncExternalStore(
    subscribeBubbleNotificationPreferences,
    getBubbleNotificationPreferences,
    () => DEFAULT_BUBBLE_NOTIFICATION_PREFERENCES,
  );
}

export async function hydrateBubbleNotificationPreferences(): Promise<BubbleNotificationPreferences> {
  if (hydrated) return currentPrefs;
  hydrated = true;
  const store = await loadSecureStore();
  if (!store) return currentPrefs;
  const raw = await store.getItemAsync(STORAGE_KEY).catch(() => null);
  const parsed = parseBubbleNotificationPreferences(raw);
  if (
    parsed.floatingBubbleEnabled !== currentPrefs.floatingBubbleEnabled ||
    parsed.smartNotificationsEnabled !== currentPrefs.smartNotificationsEnabled ||
    parsed.directReplyEnabled !== currentPrefs.directReplyEnabled
  ) {
    currentPrefs = parsed;
    notify();
  }
  return currentPrefs;
}

export function setBubbleNotificationPreferences(
  patch: Partial<BubbleNotificationPreferences>,
): BubbleNotificationPreferences {
  const next: BubbleNotificationPreferences = {
    floatingBubbleEnabled: patch.floatingBubbleEnabled ?? currentPrefs.floatingBubbleEnabled,
    smartNotificationsEnabled:
      patch.smartNotificationsEnabled ?? currentPrefs.smartNotificationsEnabled,
    directReplyEnabled: patch.directReplyEnabled ?? currentPrefs.directReplyEnabled,
  };
  if (
    next.floatingBubbleEnabled === currentPrefs.floatingBubbleEnabled &&
    next.smartNotificationsEnabled === currentPrefs.smartNotificationsEnabled &&
    next.directReplyEnabled === currentPrefs.directReplyEnabled
  ) {
    return currentPrefs;
  }
  currentPrefs = next;
  notify();
  void loadSecureStore()
    .then((store) => store?.setItemAsync(STORAGE_KEY, JSON.stringify(next)))
    .catch(() => {});
  return next;
}

export function resetBubbleNotificationPreferencesForTests(): void {
  currentPrefs = DEFAULT_BUBBLE_NOTIFICATION_PREFERENCES;
  hydrated = false;
  notify();
}
