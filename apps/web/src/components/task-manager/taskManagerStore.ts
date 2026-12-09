import type { EnvironmentId, NodeId, ThreadId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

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

const DESIGNATED_MANAGERS_STORAGE_KEY = "t3code.task-manager.designated-managers.v1";

type ManagerRecord = Record<string, ThreadId>;

const uiStateByEnvironment = new Map<string, TaskManagerUiState>();
let designatedManagers: ManagerRecord | null = null;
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

function loadDesignatedManagers(): ManagerRecord {
  if (designatedManagers !== null) return designatedManagers;
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const raw = window.localStorage.getItem(DESIGNATED_MANAGERS_STORAGE_KEY);
      if (raw) {
        designatedManagers = normalizeManagerRecord(JSON.parse(raw));
        return designatedManagers;
      }
    }
  } catch {
    // Ignore storage read errors in private/restricted browser environments.
  }
  designatedManagers = {};
  return designatedManagers;
}

function persistDesignatedManagers(record: ManagerRecord): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(DESIGNATED_MANAGERS_STORAGE_KEY, JSON.stringify(record));
    }
  } catch {
    // Ignore storage write errors in restricted browser environments.
  }
}

export function getDesignatedManagerThreadId(environmentId: EnvironmentId): ThreadId | null {
  return loadDesignatedManagers()[String(environmentId)] ?? null;
}

export function setDesignatedManagerThreadId(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
): void {
  const key = String(environmentId);
  const next: ManagerRecord = { ...loadDesignatedManagers() };
  if (threadId === null) {
    delete next[key];
  } else {
    next[key] = threadId;
  }
  designatedManagers = next;
  persistDesignatedManagers(next);
  notify();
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
  resetForTests() {
    uiStateByEnvironment.clear();
    designatedManagers = null;
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.removeItem(DESIGNATED_MANAGERS_STORAGE_KEY);
      }
    } catch {
      // Ignore in test environments without localStorage.
    }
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
  return useSyncExternalStore(
    subscribe,
    () => getDesignatedManagerThreadId(environmentId),
    () => null,
  );
}
