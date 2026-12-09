import type { EnvironmentId, NodeId, ThreadId } from "@t3tools/contracts";
import { useEffect, useSyncExternalStore } from "react";

import {
  closeTaskManager,
  INITIAL_TASK_MANAGER_UI_STATE,
  openTaskManager,
  returnToTaskList,
  selectTaskForDetail,
  setTaskDetailTab,
  setTaskFilter,
  setTaskListScrollOffset,
  setTaskSearchQuery,
  setTaskShowEarlierDone,
  toggleTaskManager,
  type TaskManagerDetailTab,
  type TaskManagerFilter,
  type TaskManagerUiState,
} from "./taskManagerModel";

const DESIGNATED_MANAGERS_STORAGE_KEY = "t3code.task-manager.designated-managers";
const CLEARED_DONE_STORAGE_KEY = "t3code.task-manager.cleared-done.v1";

type ManagerRecord = Record<string, ThreadId>;

export interface ClearedDoneThreadState {
  readonly dismissedTaskIds: ReadonlySet<string>;
  readonly clearedBeforeMs: number | null;
}

interface PersistedClearedDoneEntry {
  readonly dismissedTaskIds: ReadonlyArray<string>;
  readonly clearedBeforeMs: number | null;
}

type PersistedClearedDoneRecord = Record<string, PersistedClearedDoneEntry>;

export interface ActiveMainThreadTaskActivity {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly subtitle: string | null;
  readonly needsInput: boolean;
}

const EMPTY_CLEARED_DONE_STATE: ClearedDoneThreadState = {
  dismissedTaskIds: new Set(),
  clearedBeforeMs: null,
};

const uiStateByEnvironment = new Map<string, TaskManagerUiState>();
let designatedManagers: ManagerRecord = {};
let clearedDoneByThreadKey = new Map<string, ClearedDoneThreadState>();
const activeMainThreadActivities = new Map<string, ActiveMainThreadTaskActivity>();
let hydrationStarted = false;
let clearedDoneHydrationStarted = false;
const listeners = new Set<() => void>();
const activityListeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) {
    listener();
  }
}

function notifyActivities() {
  for (const listener of activityListeners) {
    listener();
  }
}

function clearedDoneThreadKey(environmentId: EnvironmentId, managerThreadId: ThreadId): string {
  return `${String(environmentId)}:${String(managerThreadId)}`;
}

function normalizeClearedDoneRecord(raw: unknown): Map<string, ClearedDoneThreadState> {
  const result = new Map<string, ClearedDoneThreadState>();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return result;
  for (const [key, entry] of Object.entries(raw)) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
    const rawIds = (entry as { dismissedTaskIds?: unknown }).dismissedTaskIds;
    const rawCutoff = (entry as { clearedBeforeMs?: unknown }).clearedBeforeMs;
    const dismissedTaskIds = new Set<string>(
      Array.isArray(rawIds)
        ? rawIds.filter((id): id is string => typeof id === "string" && id.length > 0).slice(-200)
        : [],
    );
    const clearedBeforeMs =
      typeof rawCutoff === "number" && Number.isFinite(rawCutoff) ? rawCutoff : null;
    if (dismissedTaskIds.size > 0 || clearedBeforeMs !== null) {
      result.set(key, { dismissedTaskIds, clearedBeforeMs });
    }
  }
  return result;
}

function serializeClearedDoneMap(
  map: ReadonlyMap<string, ClearedDoneThreadState>,
): PersistedClearedDoneRecord {
  const out: PersistedClearedDoneRecord = {};
  for (const [key, value] of map.entries()) {
    out[key] = {
      dismissedTaskIds: [...value.dismissedTaskIds].slice(-200),
      clearedBeforeMs: value.clearedBeforeMs,
    };
  }
  return out;
}

async function hydrateClearedDoneOnce(): Promise<void> {
  if (clearedDoneHydrationStarted || !canUseNativeSecureStore()) return;
  clearedDoneHydrationStarted = true;
  try {
    const SecureStore = await import("expo-secure-store");
    if (typeof SecureStore.getItemAsync !== "function") return;
    const raw = await SecureStore.getItemAsync(CLEARED_DONE_STORAGE_KEY);
    if (!raw) return;
    const persisted = normalizeClearedDoneRecord(JSON.parse(raw));
    const merged = new Map<string, ClearedDoneThreadState>(persisted);
    for (const [key, current] of clearedDoneByThreadKey.entries()) {
      const prev = merged.get(key);
      merged.set(key, {
        dismissedTaskIds: new Set([...(prev?.dismissedTaskIds ?? []), ...current.dismissedTaskIds]),
        clearedBeforeMs:
          prev?.clearedBeforeMs != null && current.clearedBeforeMs != null
            ? Math.max(prev.clearedBeforeMs, current.clearedBeforeMs)
            : (current.clearedBeforeMs ?? prev?.clearedBeforeMs ?? null),
      });
    }
    clearedDoneByThreadKey = merged;
    notify();
  } catch {
    // Non-native or unavailable secure store falls back to in-memory state.
  }
}

async function persistClearedDone(map: ReadonlyMap<string, ClearedDoneThreadState>): Promise<void> {
  if (!canUseNativeSecureStore()) return;
  try {
    const SecureStore = await import("expo-secure-store");
    if (map.size === 0) {
      if (typeof SecureStore.deleteItemAsync === "function") {
        await SecureStore.deleteItemAsync(CLEARED_DONE_STORAGE_KEY);
      }
      return;
    }
    if (typeof SecureStore.setItemAsync !== "function") return;
    await SecureStore.setItemAsync(
      CLEARED_DONE_STORAGE_KEY,
      JSON.stringify(serializeClearedDoneMap(map)),
    );
  } catch {
    // Ignore secure store persistence failures when unavailable.
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function normalizeManagerRecord(raw: unknown): ManagerRecord {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const next: ManagerRecord = {};
  for (const [envId, threadId] of Object.entries(raw)) {
    if (typeof envId === "string" && typeof threadId === "string" && threadId.trim().length > 0) {
      next[envId] = threadId as ThreadId;
    }
  }
  return next;
}

function canUseNativeSecureStore(): boolean {
  return typeof globalThis !== "undefined" && "__DEV__" in globalThis;
}

async function hydrateDesignatedManagersOnce(): Promise<void> {
  if (hydrationStarted || !canUseNativeSecureStore()) return;
  hydrationStarted = true;
  try {
    const SecureStore = await import("expo-secure-store");
    if (typeof SecureStore.getItemAsync !== "function") return;
    const raw = await SecureStore.getItemAsync(DESIGNATED_MANAGERS_STORAGE_KEY);
    if (!raw) return;
    designatedManagers = { ...normalizeManagerRecord(JSON.parse(raw)), ...designatedManagers };
    notify();
  } catch {
    // Non-native or unavailable secure store falls back to in-memory state.
  }
}

async function persistDesignatedManagers(record: ManagerRecord): Promise<void> {
  if (!canUseNativeSecureStore()) return;
  try {
    const SecureStore = await import("expo-secure-store");
    if (Object.keys(record).length === 0) {
      if (typeof SecureStore.deleteItemAsync === "function") {
        await SecureStore.deleteItemAsync(DESIGNATED_MANAGERS_STORAGE_KEY);
        return;
      }
    }
    if (typeof SecureStore.setItemAsync !== "function") return;
    await SecureStore.setItemAsync(DESIGNATED_MANAGERS_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignore secure store persistence failures when unavailable.
  }
}

export function getDesignatedManagerThreadId(environmentId: EnvironmentId): ThreadId | null {
  return designatedManagers[String(environmentId)] ?? null;
}

export function setDesignatedManagerThreadId(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
): void {
  const key = String(environmentId);
  const next: ManagerRecord = { ...designatedManagers };
  if (threadId === null) {
    delete next[key];
  } else {
    next[key] = threadId;
  }
  designatedManagers = next;
  void persistDesignatedManagers(next);
  notify();
}

export async function clearTaskManagerEnvironment(environmentId: EnvironmentId): Promise<void> {
  const key = String(environmentId);
  const envPrefix = `${key}:`;
  const hadUiState = uiStateByEnvironment.delete(key);
  const hadManager = Object.prototype.hasOwnProperty.call(designatedManagers, key);
  if (hadManager) {
    const next: ManagerRecord = { ...designatedManagers };
    delete next[key];
    designatedManagers = next;
    await persistDesignatedManagers(next);
  }
  let hadClearedDone = false;
  const nextCleared = new Map<string, ClearedDoneThreadState>();
  for (const [threadKey, value] of clearedDoneByThreadKey.entries()) {
    if (threadKey.startsWith(envPrefix)) {
      hadClearedDone = true;
    } else {
      nextCleared.set(threadKey, value);
    }
  }
  if (hadClearedDone) {
    clearedDoneByThreadKey = nextCleared;
    await persistClearedDone(nextCleared);
  }
  let hadActivities = false;
  for (const activityKey of activeMainThreadActivities.keys()) {
    if (activityKey.startsWith(envPrefix)) {
      activeMainThreadActivities.delete(activityKey);
      hadActivities = true;
    }
  }
  if (hadActivities) {
    notifyActivities();
  }
  if (hadUiState || hadManager || hadClearedDone) {
    notify();
  }
}

export function getClearedDoneState(
  environmentId: EnvironmentId,
  managerThreadId: ThreadId,
): ClearedDoneThreadState {
  return (
    clearedDoneByThreadKey.get(clearedDoneThreadKey(environmentId, managerThreadId)) ??
    EMPTY_CLEARED_DONE_STATE
  );
}

export function clearDoneTasksForThread(
  environmentId: EnvironmentId,
  managerThreadId: ThreadId,
  taskIds: ReadonlyArray<string>,
  clearedBeforeMs: number = Date.now(),
): void {
  const key = clearedDoneThreadKey(environmentId, managerThreadId);
  const existing = clearedDoneByThreadKey.get(key);
  const dismissedTaskIds = new Set<string>(existing?.dismissedTaskIds ?? []);
  for (const id of taskIds) {
    dismissedTaskIds.add(id);
  }
  const nextCutoff =
    existing?.clearedBeforeMs != null
      ? Math.max(existing.clearedBeforeMs, clearedBeforeMs)
      : clearedBeforeMs;
  const nextMap = new Map(clearedDoneByThreadKey);
  nextMap.set(key, {
    dismissedTaskIds,
    clearedBeforeMs: nextCutoff,
  });
  clearedDoneByThreadKey = nextMap;
  void persistClearedDone(nextMap);
  notify();
}

export function setActiveMainThreadTaskActivity(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  activity: Omit<ActiveMainThreadTaskActivity, "environmentId" | "threadId"> | null,
): void {
  const key = clearedDoneThreadKey(environmentId, threadId);
  const prev = activeMainThreadActivities.get(key);
  if (activity === null) {
    if (prev === undefined) return;
    activeMainThreadActivities.delete(key);
    notifyActivities();
    return;
  }
  if (
    prev &&
    prev.title === activity.title &&
    prev.subtitle === activity.subtitle &&
    prev.needsInput === activity.needsInput
  ) {
    return;
  }
  activeMainThreadActivities.set(key, {
    environmentId,
    threadId,
    title: activity.title,
    subtitle: activity.subtitle,
    needsInput: activity.needsInput,
  });
  notifyActivities();
}

export function getActiveMainThreadTaskActivities(): ReadonlyArray<ActiveMainThreadTaskActivity> {
  return [...activeMainThreadActivities.values()];
}

export function subscribeActiveMainThreadTaskActivities(listener: () => void): () => void {
  activityListeners.add(listener);
  return () => {
    activityListeners.delete(listener);
  };
}

export function getTaskManagerUiState(environmentId: EnvironmentId): TaskManagerUiState {
  return uiStateByEnvironment.get(String(environmentId)) ?? INITIAL_TASK_MANAGER_UI_STATE;
}

function updateUiState(
  environmentId: EnvironmentId,
  updater: (current: TaskManagerUiState) => TaskManagerUiState,
): void {
  const key = String(environmentId);
  const current = uiStateByEnvironment.get(key) ?? INITIAL_TASK_MANAGER_UI_STATE;
  const next = updater(current);
  if (next === current) return;
  uiStateByEnvironment.set(key, next);
  notify();
}

export const taskManagerStore = {
  open(environmentId: EnvironmentId) {
    updateUiState(environmentId, openTaskManager);
  },
  close(environmentId: EnvironmentId) {
    updateUiState(environmentId, closeTaskManager);
  },
  toggle(environmentId: EnvironmentId) {
    updateUiState(environmentId, toggleTaskManager);
  },
  selectTask(environmentId: EnvironmentId, taskId: NodeId, tab: TaskManagerDetailTab = "output") {
    updateUiState(environmentId, (state) => selectTaskForDetail(state, taskId, tab));
  },
  backToList(environmentId: EnvironmentId) {
    updateUiState(environmentId, returnToTaskList);
  },
  setTab(environmentId: EnvironmentId, tab: TaskManagerDetailTab) {
    updateUiState(environmentId, (state) => setTaskDetailTab(state, tab));
  },
  setFilter(environmentId: EnvironmentId, filter: TaskManagerFilter) {
    updateUiState(environmentId, (state) => setTaskFilter(state, filter));
  },
  setSearchQuery(environmentId: EnvironmentId, query: string) {
    updateUiState(environmentId, (state) => setTaskSearchQuery(state, query));
  },
  setListScrollOffset(environmentId: EnvironmentId, offset: number) {
    updateUiState(environmentId, (state) => setTaskListScrollOffset(state, offset));
  },
  setShowEarlierDone(environmentId: EnvironmentId, show: boolean) {
    updateUiState(environmentId, (state) => setTaskShowEarlierDone(state, show));
  },
  clearDoneTasks(
    environmentId: EnvironmentId,
    managerThreadId: ThreadId,
    taskIds: ReadonlyArray<string>,
    clearedBeforeMs?: number,
  ) {
    clearDoneTasksForThread(environmentId, managerThreadId, taskIds, clearedBeforeMs);
  },
  clearEnvironment(environmentId: EnvironmentId) {
    return clearTaskManagerEnvironment(environmentId);
  },
  resetForTests() {
    uiStateByEnvironment.clear();
    designatedManagers = {};
    clearedDoneByThreadKey = new Map();
    activeMainThreadActivities.clear();
    hydrationStarted = false;
    clearedDoneHydrationStarted = false;
    notify();
    notifyActivities();
  },
};

export function useClearedDoneState(
  environmentId: EnvironmentId,
  managerThreadId: ThreadId,
): ClearedDoneThreadState {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads persisted cleared done task markers once from native secure storage
  useEffect(() => {
    void hydrateClearedDoneOnce();
  }, []);
  return useSyncExternalStore(
    subscribe,
    () => getClearedDoneState(environmentId, managerThreadId),
    () => EMPTY_CLEARED_DONE_STATE,
  );
}

export function useTaskManagerUiState(environmentId: EnvironmentId): TaskManagerUiState {
  return useSyncExternalStore(
    subscribe,
    () => getTaskManagerUiState(environmentId),
    () => INITIAL_TASK_MANAGER_UI_STATE,
  );
}

export function useDesignatedManagerThreadId(environmentId: EnvironmentId): ThreadId | null {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads persisted manager thread designation once from native secure storage
  useEffect(() => {
    void hydrateDesignatedManagersOnce();
  }, []);
  return useSyncExternalStore(
    subscribe,
    () => getDesignatedManagerThreadId(environmentId),
    () => null,
  );
}
