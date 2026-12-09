import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useEffect, useSyncExternalStore } from "react";

const STORAGE_KEY = "t3code.thread-artifacts.pins.v1";

type PersistedPinsRecord = Record<string, ReadonlyArray<string>>;

const EMPTY_PINS: ReadonlySet<string> = new Set();

let pinsByThreadKey = new Map<string, ReadonlySet<string>>();
let hydrationStarted = false;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function threadPinKey(environmentId: EnvironmentId, threadId: ThreadId): string {
  return `${String(environmentId)}:${String(threadId)}`;
}

function canUseNativeSecureStore(): boolean {
  return typeof globalThis !== "undefined" && "__DEV__" in globalThis;
}

function normalizeRecord(raw: unknown): Map<string, ReadonlySet<string>> {
  const next = new Map<string, ReadonlySet<string>>();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return next;
  for (const [key, value] of Object.entries(raw)) {
    if (!Array.isArray(value)) continue;
    const ids = value.filter((item): item is string => typeof item === "string" && item.length > 0);
    if (ids.length > 0) {
      next.set(key, new Set(ids.slice(-100)));
    }
  }
  return next;
}

function serializeMap(map: ReadonlyMap<string, ReadonlySet<string>>): PersistedPinsRecord {
  const record: PersistedPinsRecord = {};
  for (const [key, set] of map.entries()) {
    if (set.size > 0) {
      record[key] = [...set].slice(-100);
    }
  }
  return record;
}

async function hydrateOnce(): Promise<void> {
  if (hydrationStarted || !canUseNativeSecureStore()) return;
  hydrationStarted = true;
  try {
    const SecureStore = await import("expo-secure-store");
    if (typeof SecureStore.getItemAsync !== "function") return;
    const raw = await SecureStore.getItemAsync(STORAGE_KEY);
    if (!raw) return;
    const loaded = normalizeRecord(JSON.parse(raw));
    for (const [key, current] of pinsByThreadKey.entries()) {
      const merged = new Set<string>([...(loaded.get(key) ?? []), ...current]);
      loaded.set(key, merged);
    }
    pinsByThreadKey = loaded;
    notify();
  } catch {
    // Non-native or unavailable secure store falls back to in-memory pins.
  }
}

async function persistPins(map: ReadonlyMap<string, ReadonlySet<string>>): Promise<void> {
  if (!canUseNativeSecureStore()) return;
  try {
    const SecureStore = await import("expo-secure-store");
    if (map.size === 0) {
      if (typeof SecureStore.deleteItemAsync === "function") {
        await SecureStore.deleteItemAsync(STORAGE_KEY);
      }
      return;
    }
    if (typeof SecureStore.setItemAsync !== "function") return;
    await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(serializeMap(map)));
  } catch {
    // Ignore storage persistence errors.
  }
}

export function getPinnedArtifactIds(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): ReadonlySet<string> {
  return pinsByThreadKey.get(threadPinKey(environmentId, threadId)) ?? EMPTY_PINS;
}

export function togglePinnedArtifact(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  artifactId: string,
): boolean {
  const key = threadPinKey(environmentId, threadId);
  const current = pinsByThreadKey.get(key) ?? EMPTY_PINS;
  const nextSet = new Set(current);
  let nowPinned: boolean;
  if (nextSet.has(artifactId)) {
    nextSet.delete(artifactId);
    nowPinned = false;
  } else {
    nextSet.add(artifactId);
    nowPinned = true;
  }
  const nextMap = new Map(pinsByThreadKey);
  if (nextSet.size === 0) {
    nextMap.delete(key);
  } else {
    nextMap.set(key, nextSet);
  }
  pinsByThreadKey = nextMap;
  void persistPins(nextMap);
  notify();
  return nowPinned;
}

export function usePinnedArtifactIds(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
): ReadonlySet<string> {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads persisted pinned artifact IDs once from native secure storage
  useEffect(() => {
    void hydrateOnce();
  }, []);
  return useSyncExternalStore(
    subscribe,
    () =>
      environmentId !== null && threadId !== null
        ? getPinnedArtifactIds(environmentId, threadId)
        : EMPTY_PINS,
    () => EMPTY_PINS,
  );
}

export function clearThreadArtifactPinsForTests(): void {
  pinsByThreadKey = new Map();
  hydrationStarted = false;
  notify();
}
