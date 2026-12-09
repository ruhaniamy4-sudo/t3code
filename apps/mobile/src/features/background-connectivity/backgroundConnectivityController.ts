import {
  enabledEnvironmentIds,
  type EnvironmentCatalogState,
} from "@t3tools/client-runtime/state/connections";
import { AppState, Platform, type AppStateStatus } from "react-native";

import { environmentCatalog } from "../../connection/catalog";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  pulseBackgroundKeepaliveHeartbeat,
  startBackgroundKeepalive,
  stopBackgroundKeepalive,
  updateBackgroundKeepalive,
} from "./backgroundKeepaliveBridge";

export interface BackgroundConnectivityAdapter {
  readonly isAndroid: boolean;
  readonly getAppState: () => AppStateStatus;
  readonly addAppStateListener: (listener: (state: AppStateStatus) => void) => {
    readonly remove: () => void;
  };
  readonly getActiveEnvironmentCount: () => number;
  readonly subscribeEnvironmentCount: (listener: (count: number) => void) => () => void;
  readonly startKeepalive: (activeCount: number) => boolean;
  readonly updateKeepalive: (activeCount: number) => boolean;
  readonly heartbeatKeepalive: () => number;
  readonly stopKeepalive: () => boolean;
  readonly setIntervalFn: (callback: () => void, ms: number) => ReturnType<typeof setInterval>;
  readonly clearIntervalFn: (id: ReturnType<typeof setInterval>) => void;
}

const KEEPALIVE_HEARTBEAT_INTERVAL_MS = 60_000;

/**
 * Maintains Android's dataSync foreground service while at least one environment
 * is configured so sockets survive brief app switches without Android freezing JS.
 * Starts while foregrounded to comply with Android 12+ background FGS restrictions.
 */
export function createBackgroundConnectivityController(adapter: BackgroundConnectivityAdapter) {
  let disposed = false;
  let running = false;
  let activeCount = Math.max(0, adapter.getActiveEnvironmentCount());
  let appState: AppStateStatus = adapter.getAppState();
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  const stopHeartbeat = () => {
    if (heartbeatTimer !== null) {
      adapter.clearIntervalFn(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  const ensureHeartbeat = () => {
    if (heartbeatTimer !== null || disposed) {
      return;
    }
    heartbeatTimer = adapter.setIntervalFn(() => {
      if (disposed || !running) {
        stopHeartbeat();
        return;
      }
      const recorded = adapter.heartbeatKeepalive();
      if (recorded <= 0) {
        running = false;
        stopHeartbeat();
      }
    }, KEEPALIVE_HEARTBEAT_INTERVAL_MS);
  };

  const reconcile = () => {
    if (disposed || !adapter.isAndroid) {
      return;
    }

    if (activeCount <= 0) {
      if (running) {
        running = false;
        stopHeartbeat();
        adapter.stopKeepalive();
      }
      return;
    }

    if (running) {
      const updated = adapter.updateKeepalive(activeCount);
      if (updated) {
        ensureHeartbeat();
        return;
      }
      // Service stopped externally (e.g. OS timeout); only restart while active.
      running = false;
      stopHeartbeat();
    }

    // Android 12+ blocks starting a foreground service from background state.
    if (appState === "active") {
      const started = adapter.startKeepalive(activeCount);
      if (started) {
        running = true;
        ensureHeartbeat();
      }
    }
  };

  const appStateSub = adapter.addAppStateListener((nextState) => {
    appState = nextState;
    if (nextState === "active" && running) {
      adapter.heartbeatKeepalive();
    }
    reconcile();
  });

  const unsubscribeCatalog = adapter.subscribeEnvironmentCount((nextCount) => {
    activeCount = Math.max(0, nextCount);
    reconcile();
  });

  reconcile();

  return {
    reconcile,
    isRunning: () => running,
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      stopHeartbeat();
      appStateSub.remove();
      unsubscribeCatalog();
      if (running) {
        running = false;
        adapter.stopKeepalive();
      }
    },
  };
}

export function installBackgroundConnectivity(): () => void {
  if (Platform.OS !== "android") {
    return () => {};
  }

  const countEnabledEnvironments = (catalog: EnvironmentCatalogState): number => {
    let count = 0;
    for (const _id of enabledEnvironmentIds(catalog)) {
      count += 1;
    }
    return count;
  };

  const readAppState = (): AppStateStatus => {
    const current = AppState.currentState;
    if (current === "active" || current === "background" || current === "inactive") {
      return current;
    }
    return "unknown";
  };

  const readEnvironmentCount = (): number =>
    countEnabledEnvironments(appAtomRegistry.get(environmentCatalog.catalogValueAtom));

  const controller = createBackgroundConnectivityController({
    isAndroid: true,
    getAppState: readAppState,
    addAppStateListener: (listener) => AppState.addEventListener("change", listener),
    getActiveEnvironmentCount: readEnvironmentCount,
    subscribeEnvironmentCount: (listener) =>
      appAtomRegistry.subscribe(environmentCatalog.catalogValueAtom, (catalog) => {
        listener(countEnabledEnvironments(catalog));
      }),
    startKeepalive: (count) => startBackgroundKeepalive(count),
    updateKeepalive: (count) => updateBackgroundKeepalive(count),
    heartbeatKeepalive: () => pulseBackgroundKeepaliveHeartbeat(),
    stopKeepalive: () => stopBackgroundKeepalive(),
    setIntervalFn: (callback, ms) => setInterval(callback, ms),
    clearIntervalFn: (id) => clearInterval(id),
  });

  return () => controller.dispose();
}
