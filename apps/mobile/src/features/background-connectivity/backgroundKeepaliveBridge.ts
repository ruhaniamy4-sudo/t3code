import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

export interface BackgroundKeepaliveStatus {
  readonly running: boolean;
  readonly activeCount: number;
  readonly startedAtMs: number;
  readonly lastHeartbeatAtMs: number;
}

export interface NativeBackgroundKeepaliveModule {
  readonly start: (activeCount: number) => boolean;
  readonly update: (activeCount: number) => boolean;
  readonly heartbeat: () => number;
  readonly stop: () => boolean;
  readonly getStatus: () => BackgroundKeepaliveStatus;
}

const EMPTY_STATUS: BackgroundKeepaliveStatus = {
  running: false,
  activeCount: 0,
  startedAtMs: 0,
  lastHeartbeatAtMs: 0,
};

/**
 * If a keepalive heartbeat was recorded within this window, the Android dataSync
 * foreground service kept the process alive during backgrounding.
 */
export const BACKGROUND_KEEPALIVE_FRESHNESS_MS = 10 * 60 * 1000;

let nativeModuleOverride: NativeBackgroundKeepaliveModule | null | undefined;
let cachedStatus: BackgroundKeepaliveStatus = EMPTY_STATUS;

function resolveNativeModule(): NativeBackgroundKeepaliveModule | null {
  if (nativeModuleOverride !== undefined) {
    return nativeModuleOverride;
  }
  if (Platform.OS !== "android") {
    return null;
  }
  return requireOptionalNativeModule<NativeBackgroundKeepaliveModule>("T3BackgroundKeepalive");
}

export function setNativeBackgroundKeepaliveModuleForTest(
  mockModule: NativeBackgroundKeepaliveModule | null | undefined,
): void {
  nativeModuleOverride = mockModule;
  cachedStatus = EMPTY_STATUS;
}

export function startBackgroundKeepalive(activeCount: number, nowMs: number = Date.now()): boolean {
  const native = resolveNativeModule();
  if (native === null) {
    return false;
  }
  const started = native.start(activeCount);
  if (started) {
    cachedStatus = {
      running: true,
      activeCount: Math.max(0, activeCount),
      startedAtMs:
        cachedStatus.running && cachedStatus.startedAtMs > 0 ? cachedStatus.startedAtMs : nowMs,
      lastHeartbeatAtMs: nowMs,
    };
  } else {
    cachedStatus = EMPTY_STATUS;
  }
  return started;
}

export function updateBackgroundKeepalive(
  activeCount: number,
  nowMs: number = Date.now(),
): boolean {
  const native = resolveNativeModule();
  if (native === null) {
    return false;
  }
  const updated = native.update(activeCount);
  if (updated) {
    cachedStatus = {
      running: true,
      activeCount: Math.max(0, activeCount),
      startedAtMs: cachedStatus.startedAtMs > 0 ? cachedStatus.startedAtMs : nowMs,
      lastHeartbeatAtMs: nowMs,
    };
  }
  return updated;
}

export function pulseBackgroundKeepaliveHeartbeat(nowMs: number = Date.now()): number {
  const native = resolveNativeModule();
  if (native === null) {
    return 0;
  }
  const recordedAt = native.heartbeat();
  if (recordedAt > 0) {
    cachedStatus = {
      ...cachedStatus,
      running: true,
      lastHeartbeatAtMs: recordedAt,
    };
    return recordedAt;
  }
  if (cachedStatus.running) {
    cachedStatus = {
      ...cachedStatus,
      running: false,
      lastHeartbeatAtMs: Math.min(cachedStatus.lastHeartbeatAtMs, nowMs),
    };
  }
  return 0;
}

export function stopBackgroundKeepalive(): boolean {
  const native = resolveNativeModule();
  cachedStatus = EMPTY_STATUS;
  if (native === null) {
    return false;
  }
  return native.stop();
}

export function getBackgroundKeepaliveStatus(): BackgroundKeepaliveStatus {
  const native = resolveNativeModule();
  if (native === null) {
    return EMPTY_STATUS;
  }
  try {
    const status = native.getStatus();
    cachedStatus = status;
    return status;
  } catch {
    return cachedStatus;
  }
}

export function isBackgroundKeepaliveHealthy(
  nowMs: number = Date.now(),
  maxAgeMs: number = BACKGROUND_KEEPALIVE_FRESHNESS_MS,
): boolean {
  const status = getBackgroundKeepaliveStatus();
  if (!status.running) {
    return false;
  }
  if (status.lastHeartbeatAtMs <= 0) {
    return true;
  }
  return nowMs - status.lastHeartbeatAtMs <= maxAgeMs;
}
