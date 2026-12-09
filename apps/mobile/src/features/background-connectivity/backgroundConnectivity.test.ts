import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { AppStateStatus } from "react-native";

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => null,
}));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  AppState: {
    currentState: "active",
    addEventListener: () => ({ remove: () => {} }),
  },
}));
vi.mock("../../connection/catalog", () => ({
  environmentCatalog: { catalogValueAtom: {} },
}));
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: {
    get: () => ({ isReady: true, entries: new Map() }),
    subscribe: () => () => {},
  },
}));

import {
  clearTaskEventSequencesForEnvironment,
  getResumeSyncGeneration,
  getTaskEventAfterSequence,
  notifyResumeSync,
  recordTaskEventSequence,
  resetTaskEventSequenceLedgerForTest,
  subscribeResumeSync,
  type ResumeSyncEvent,
} from "./afterSequenceLedger";
import {
  BACKGROUND_KEEPALIVE_FRESHNESS_MS,
  getBackgroundKeepaliveStatus,
  isBackgroundKeepaliveHealthy,
  pulseBackgroundKeepaliveHeartbeat,
  setNativeBackgroundKeepaliveModuleForTest,
  startBackgroundKeepalive,
  stopBackgroundKeepalive,
  type BackgroundKeepaliveStatus,
  type NativeBackgroundKeepaliveModule,
} from "./backgroundKeepaliveBridge";
import {
  createBackgroundConnectivityController,
  type BackgroundConnectivityAdapter,
} from "./backgroundConnectivityController";

afterEach(() => {
  setNativeBackgroundKeepaliveModuleForTest(undefined);
  resetTaskEventSequenceLedgerForTest();
});

describe("afterSequenceLedger", () => {
  it("tracks monotonic per-environment/thread event sequences and supports environment cleanup", () => {
    expect(getTaskEventAfterSequence("env-1", "thread-a")).toBe(0);

    expect(recordTaskEventSequence("env-1", "thread-a", 12)).toBe(12);
    // Out-of-order / stale frames must never regress the watermark.
    expect(recordTaskEventSequence("env-1", "thread-a", 7)).toBe(12);
    expect(recordTaskEventSequence("env-1", "thread-a", 19)).toBe(19);
    expect(recordTaskEventSequence("env-2", "thread-b", 5)).toBe(5);

    clearTaskEventSequencesForEnvironment("env-1");
    expect(getTaskEventAfterSequence("env-1", "thread-a")).toBe(0);
    expect(getTaskEventAfterSequence("env-2", "thread-b")).toBe(5);
  });

  it("broadcasts resume sync notifications with monotonically increasing generations", () => {
    const received: Array<ResumeSyncEvent> = [];
    const unsubscribe = subscribeResumeSync((event) => {
      received.push(event);
    });

    const first = notifyResumeSync("app-active", 1_000);
    const second = notifyResumeSync("reconnected", 2_500);
    unsubscribe();
    notifyResumeSync("network-changed", 3_000);

    expect(first).toEqual({ generation: 1, reason: "app-active", timestampMs: 1_000 });
    expect(second).toEqual({ generation: 2, reason: "reconnected", timestampMs: 2_500 });
    expect(getResumeSyncGeneration()).toBe(3);
    expect(received).toEqual([first, second]);
  });
});

describe("backgroundKeepaliveBridge", () => {
  it("reports healthy status while Android foreground service is running with fresh heartbeat", () => {
    let status: BackgroundKeepaliveStatus = {
      running: false,
      activeCount: 0,
      startedAtMs: 0,
      lastHeartbeatAtMs: 0,
    };

    const mockNative: NativeBackgroundKeepaliveModule = {
      start: (count) => {
        status = {
          running: true,
          activeCount: count,
          startedAtMs: 10_000,
          lastHeartbeatAtMs: 10_000,
        };
        return true;
      },
      update: (count) => {
        if (!status.running) return false;
        status = { ...status, activeCount: count, lastHeartbeatAtMs: 15_000 };
        return true;
      },
      heartbeat: () => {
        if (!status.running) return 0;
        status = { ...status, lastHeartbeatAtMs: 20_000 };
        return 20_000;
      },
      stop: () => {
        status = { running: false, activeCount: 0, startedAtMs: 0, lastHeartbeatAtMs: 0 };
        return true;
      },
      getStatus: () => status,
    };

    setNativeBackgroundKeepaliveModuleForTest(mockNative);
    expect(isBackgroundKeepaliveHealthy(10_000)).toBe(false);

    expect(startBackgroundKeepalive(1, 10_000)).toBe(true);
    expect(isBackgroundKeepaliveHealthy(10_000 + 60_000)).toBe(true);
    expect(pulseBackgroundKeepaliveHeartbeat(20_000)).toBe(20_000);
    expect(getBackgroundKeepaliveStatus().lastHeartbeatAtMs).toBe(20_000);

    // Expired beyond freshness threshold -> unhealthy (fallback to full reconnect).
    expect(isBackgroundKeepaliveHealthy(20_000 + BACKGROUND_KEEPALIVE_FRESHNESS_MS + 1)).toBe(
      false,
    );

    expect(stopBackgroundKeepalive()).toBe(true);
    expect(isBackgroundKeepaliveHealthy(25_000)).toBe(false);
  });
});

describe("createBackgroundConnectivityController", () => {
  it("starts dataSync foreground service while active, keeps alive across backgrounding, and stops cleanly when empty", () => {
    let appState: AppStateStatus = "background";
    let envCount = 1;
    const appListeners = new Set<(state: AppStateStatus) => void>();
    const envListeners = new Set<(count: number) => void>();
    const timerState: { callback: (() => void) | null; cleared: boolean } = {
      callback: null,
      cleared: false,
    };

    const starts: Array<number> = [];
    const updates: Array<number> = [];
    let heartbeats = 0;
    let stops = 0;

    const adapter: BackgroundConnectivityAdapter = {
      isAndroid: true,
      getAppState: () => appState,
      addAppStateListener: (listener) => {
        appListeners.add(listener);
        return { remove: () => appListeners.delete(listener) };
      },
      getActiveEnvironmentCount: () => envCount,
      subscribeEnvironmentCount: (listener) => {
        envListeners.add(listener);
        return () => envListeners.delete(listener);
      },
      startKeepalive: (count) => {
        starts.push(count);
        return true;
      },
      updateKeepalive: (count) => {
        updates.push(count);
        return true;
      },
      heartbeatKeepalive: () => {
        heartbeats += 1;
        return 100_000 + heartbeats;
      },
      stopKeepalive: () => {
        stops += 1;
        return true;
      },
      setIntervalFn: (cb) => {
        timerState.callback = cb;
        timerState.cleared = false;
        return 1 as unknown as ReturnType<typeof setInterval>;
      },
      clearIntervalFn: () => {
        timerState.cleared = true;
        timerState.callback = null;
      },
    };

    const controller = createBackgroundConnectivityController(adapter);

    // Must NOT violate Android 12+ background FGS launch restriction while backgrounded.
    expect(starts).toHaveLength(0);
    expect(controller.isRunning()).toBe(false);

    // Entering active foreground starts the dataSync foreground service.
    appState = "active";
    for (const listener of appListeners) listener("active");
    expect(starts).toEqual([1]);
    expect(controller.isRunning()).toBe(true);

    // Backgrounding keeps service alive (renewing wake lock/heartbeat) and updates notification when env count changes.
    appState = "background";
    for (const listener of appListeners) listener("background");
    expect(stops).toBe(0);
    expect(controller.isRunning()).toBe(true);

    envCount = 2;
    for (const listener of envListeners) listener(2);
    expect(updates).toEqual([1, 2]);

    // Periodic heartbeat pulses while running.
    timerState.callback?.();
    expect(heartbeats).toBe(1);

    // Removing all environments stops the foreground service and clears heartbeat timer.
    envCount = 0;
    for (const listener of envListeners) listener(0);
    expect(stops).toBe(1);
    expect(controller.isRunning()).toBe(false);
    expect(timerState.cleared).toBe(true);

    controller.dispose();
    expect(appListeners.size).toBe(0);
    expect(envListeners.size).toBe(0);
  });

  it("stays a complete no-op on non-Android platforms", () => {
    const startSpy = vi.fn(() => true);
    const controller = createBackgroundConnectivityController({
      isAndroid: false,
      getAppState: () => "active",
      addAppStateListener: () => ({ remove: () => {} }),
      getActiveEnvironmentCount: () => 3,
      subscribeEnvironmentCount: () => () => {},
      startKeepalive: startSpy,
      updateKeepalive: () => true,
      heartbeatKeepalive: () => 0,
      stopKeepalive: () => true,
      setIntervalFn: () => 1 as unknown as ReturnType<typeof setInterval>,
      clearIntervalFn: () => {},
    });

    expect(startSpy).not.toHaveBeenCalled();
    expect(controller.isRunning()).toBe(false);
    controller.dispose();
  });
});
