import type { Wakeups } from "@t3tools/client-runtime/connection";

const MOBILE_LONG_BACKGROUND_AFTER_MS = 10_000;

export type MobileApplicationActiveWakeup = Extract<
  Wakeups.ConnectionWakeup,
  "application-active-probe" | "application-active-long"
>;

export interface MobileWakeupOptions {
  /**
   * True when Android's dataSync foreground service kept the process alive across
   * the background period so sockets can resume with a lightweight probe rather
   * than forcing a full long-background teardown/reconnect.
   */
  readonly keepaliveActive?: boolean;
}

export interface MobileResumeSyncPlan {
  readonly wakeup: MobileApplicationActiveWakeup | null;
  readonly shouldReplayAfterSequence: boolean;
  readonly afterSequence: number;
}

export function mobileApplicationActiveWakeup(
  backgroundedAtMs: number | null,
  activeAtMs: number,
  options?: MobileWakeupOptions,
): MobileApplicationActiveWakeup | null {
  // iOS goes inactive without suspending for Control Center, alerts, and the app switcher.
  if (backgroundedAtMs === null) return null;
  if (options?.keepaliveActive === true) {
    return "application-active-probe";
  }
  return activeAtMs - backgroundedAtMs >= MOBILE_LONG_BACKGROUND_AFTER_MS
    ? "application-active-long"
    : "application-active-probe";
}

export function resolveMobileResumeSyncPlan(input: {
  readonly backgroundedAtMs: number | null;
  readonly activeAtMs: number;
  readonly keepaliveActive?: boolean;
  readonly lastEventSequence: number;
}): MobileResumeSyncPlan {
  const wakeup = mobileApplicationActiveWakeup(
    input.backgroundedAtMs,
    input.activeAtMs,
    input.keepaliveActive !== undefined ? { keepaliveActive: input.keepaliveActive } : undefined,
  );
  const afterSequence =
    Number.isFinite(input.lastEventSequence) && input.lastEventSequence > 0
      ? Math.floor(input.lastEventSequence)
      : 0;
  return {
    wakeup,
    shouldReplayAfterSequence: wakeup !== null && afterSequence > 0,
    afterSequence,
  };
}
