import { describe, expect, it } from "@effect/vitest";
import { Persistence } from "@t3tools/client-runtime/platform";
import { EnvironmentId, NodeId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { beforeEach, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
}));

vi.mock("expo-secure-store", () => ({
  deleteItemAsync: vi.fn(async () => undefined),
  getItemAsync: vi.fn(async () => null),
  setItemAsync: vi.fn(async () => undefined),
}));

const {
  clearSavedHtmlRendersMock,
  clearThreadOutboxEnvironmentMock,
  clearComposerDraftsEnvironmentMock,
  clearTriageOutboxEnvironmentMock,
} = vi.hoisted(() => ({
  clearSavedHtmlRendersMock: vi.fn(),
  clearThreadOutboxEnvironmentMock: vi.fn(async () => undefined),
  clearComposerDraftsEnvironmentMock: vi.fn(async () => undefined),
  clearTriageOutboxEnvironmentMock: vi.fn(),
}));

vi.mock("../lib/htmlRenderOfflineCache", () => ({
  clearSavedHtmlRenders: clearSavedHtmlRendersMock,
}));

vi.mock("../state/thread-outbox-removal", () => ({
  clearThreadOutboxEnvironment: clearThreadOutboxEnvironmentMock,
}));

vi.mock("../state/use-composer-drafts", () => ({
  clearComposerDraftsEnvironment: clearComposerDraftsEnvironmentMock,
}));

vi.mock("../state/thread-triage-outbox-storage", () => ({
  mobileThreadTriageOutboxStore: {
    clearEnvironment: (environmentId: EnvironmentId) =>
      Effect.sync(() => {
        clearTriageOutboxEnvironmentMock(environmentId);
      }),
  },
}));

import { INITIAL_TASK_MANAGER_UI_STATE } from "../features/task-manager/taskManagerModel";
import {
  getDesignatedManagerThreadId,
  getTaskManagerUiState,
  setDesignatedManagerThreadId,
  taskManagerStore,
} from "../features/task-manager/taskManagerStore";
import { layer as environmentOwnedDataCleanupLayer } from "./environment-owned-data-cleanup";

describe("environment-owned-data-cleanup", () => {
  beforeEach(() => {
    taskManagerStore.resetForTests();
    clearSavedHtmlRendersMock.mockClear();
    clearThreadOutboxEnvironmentMock.mockClear();
    clearComposerDraftsEnvironmentMock.mockClear();
    clearTriageOutboxEnvironmentMock.mockClear();
  });

  it.effect(
    "clears taskManagerStore UI state and designated manager for the removed environment without affecting others",
    () =>
      Effect.gen(function* () {
        const envA = EnvironmentId.make("env-cleanup-a");
        const envB = EnvironmentId.make("env-cleanup-b");
        const managerA = ThreadId.make("thread-manager-a");
        const managerB = ThreadId.make("thread-manager-b");
        const taskA = NodeId.make("node-task-a");
        const taskB = NodeId.make("node-task-b");

        setDesignatedManagerThreadId(envA, managerA);
        setDesignatedManagerThreadId(envB, managerB);
        taskManagerStore.open(envA);
        taskManagerStore.selectTask(envA, taskA, "logs");
        taskManagerStore.setSearchQuery(envA, "build");
        taskManagerStore.setListScrollOffset(envA, 180);

        taskManagerStore.open(envB);
        taskManagerStore.selectTask(envB, taskB, "question");

        const cleanup = yield* Persistence.EnvironmentOwnedDataCleanup;
        yield* cleanup.clear(envA);

        expect(clearSavedHtmlRendersMock).toHaveBeenCalledWith(envA);
        expect(clearThreadOutboxEnvironmentMock).toHaveBeenCalledWith(envA);
        expect(clearComposerDraftsEnvironmentMock).toHaveBeenCalledWith(envA);
        expect(clearTriageOutboxEnvironmentMock).toHaveBeenCalledWith(envA);

        expect(getDesignatedManagerThreadId(envA)).toBeNull();
        expect(getTaskManagerUiState(envA)).toEqual(INITIAL_TASK_MANAGER_UI_STATE);

        // Other environments must remain completely untouched.
        expect(getDesignatedManagerThreadId(envB)).toBe(managerB);
        expect(getTaskManagerUiState(envB)).toMatchObject({
          open: true,
          view: {
            kind: "detail",
            taskId: taskB,
            tab: "question",
          },
        });
      }).pipe(Effect.provide(environmentOwnedDataCleanupLayer)),
  );
});
