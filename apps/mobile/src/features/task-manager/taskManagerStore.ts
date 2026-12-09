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
  toggleTaskManager,
  type TaskManagerDetailTab,
  type TaskManagerFilter,
  type TaskManagerUiState,
} from "./taskManagerModel";

const DESIGNATED_MANAGERS_STORAGE_KEY = "t3code.task-manager.designated-managers";

type ManagerRecord = Record<string, ThreadId>;

const uiStateByEnvironment = new Map<string, TaskManagerUiState>();
let designatedManagers: ManagerRecord = {};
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
  const hadUiState = uiStateByEnvironment.delete(key);
  const hadManager = Object.prototype.hasOwnProperty.call(designatedManagers, key);
  if (hadManager) {
    const next: ManagerRecord = { ...designatedManagers };
    delete next[key];
    designatedManagers = next;
    await persistDesignatedManagers(next);
  }
  if (hadUiState || hadManager) {
    notify();
  }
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
  clearEnvironment(environmentId: EnvironmentId) {
    return clearTaskManagerEnvironment(environmentId);
  },
  resetForTests() {
    uiStateByEnvironment.clear();
    designatedManagers = {};
    hydrationStarted = false;
    notify();
  },
};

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
