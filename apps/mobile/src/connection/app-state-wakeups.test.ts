import { describe, expect, it } from "@effect/vitest";

import { mobileApplicationActiveWakeup, resolveMobileResumeSyncPlan } from "./app-state-wakeups";

describe("mobileApplicationActiveWakeup", () => {
  it.each([
    ["inactive without background", null, 5_000, undefined, null],
    ["background just under 10 s", 0, 9_999, undefined, "application-active-probe"],
    [
      "background of 10 s or more without keepalive",
      0,
      10_000,
      undefined,
      "application-active-long",
    ],
    [
      "long background (5 min) with Android dataSync keepalive stays instant probe",
      0,
      300_000,
      { keepaliveActive: true },
      "application-active-probe",
    ],
    [
      "long background with keepalive explicitly inactive falls back to long wakeup",
      0,
      300_000,
      { keepaliveActive: false },
      "application-active-long",
    ],
  ] as const)("%s", (_case, backgroundedAtMs, activeAtMs, options, expected) => {
    expect(mobileApplicationActiveWakeup(backgroundedAtMs, activeAtMs, options)).toBe(expected);
  });
});

describe("resolveMobileResumeSyncPlan", () => {
  it("requests instant probe + afterSequence replay when Android keepalive kept the session alive", () => {
    expect(
      resolveMobileResumeSyncPlan({
        backgroundedAtMs: 1_000,
        activeAtMs: 125_000,
        keepaliveActive: true,
        lastEventSequence: 42,
      }),
    ).toEqual({
      wakeup: "application-active-probe",
      shouldReplayAfterSequence: true,
      afterSequence: 42,
    });
  });

  it("skips afterSequence replay when no background transition occurred or sequence is 0", () => {
    expect(
      resolveMobileResumeSyncPlan({
        backgroundedAtMs: null,
        activeAtMs: 5_000,
        keepaliveActive: true,
        lastEventSequence: 12,
      }),
    ).toEqual({
      wakeup: null,
      shouldReplayAfterSequence: false,
      afterSequence: 12,
    });

    expect(
      resolveMobileResumeSyncPlan({
        backgroundedAtMs: 0,
        activeAtMs: 25_000,
        keepaliveActive: false,
        lastEventSequence: 0,
      }),
    ).toEqual({
      wakeup: "application-active-long",
      shouldReplayAfterSequence: false,
      afterSequence: 0,
    });
  });
});
