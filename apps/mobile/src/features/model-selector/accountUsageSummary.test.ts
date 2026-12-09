import { describe, expect, it } from "@effect/vitest";
import type { ServerProviderUsageLimits } from "@t3tools/contracts";

import { deriveAccountUsageSummary, usageTone, usageWindowGroupKey } from "./accountUsageSummary";

function limits(windows: ServerProviderUsageLimits["windows"]): ServerProviderUsageLimits {
  return { checkedAt: "2026-12-10T00:00:00.000Z", windows } as ServerProviderUsageLimits;
}

describe("accountUsageSummary", () => {
  it("returns null without usable usage windows", () => {
    expect(deriveAccountUsageSummary(undefined)).toBeNull();
    expect(deriveAccountUsageSummary(limits([]))).toBeNull();
    expect(
      deriveAccountUsageSummary({
        ...limits([{ id: "five_hour", kind: "session", label: "5h", usedPercent: 10 }]),
        unavailable: { reason: "probeFailed" },
      } as ServerProviderUsageLimits),
    ).toBeNull();
  });

  it("groups Antigravity Gemini and Claude & GPT buckets with 5h and weekly remaining", () => {
    const summary = deriveAccountUsageSummary(
      limits([
        {
          id: "3p-weekly",
          kind: "weekly",
          label: "Claude & GPT · Weekly",
          usedPercent: 70,
        },
        {
          id: "gemini-session",
          kind: "session",
          label: "Gemini · 5h",
          usedPercent: 12,
          windowDurationMins: 300,
        },
        {
          id: "3p-session",
          kind: "session",
          label: "Claude & GPT · 5h",
          usedPercent: 40,
          windowDurationMins: 300,
        },
        { id: "gemini-weekly", kind: "weekly", label: "Gemini · Weekly", usedPercent: 35 },
      ] as ServerProviderUsageLimits["windows"]),
    );
    expect(summary).not.toBeNull();
    expect(summary!.headlineRemainingPercent).toBe(30);
    expect(summary!.groups.map((group) => group.key)).toEqual(["gemini", "thirdParty"]);
    expect(summary!.groups[0]!.windows.map((w) => [w.kind, w.remainingPercent])).toEqual([
      ["session", 88],
      ["weekly", 65],
    ]);
    expect(summary!.groups[1]!.windows.map((w) => [w.kind, w.remainingPercent])).toEqual([
      ["session", 60],
      ["weekly", 30],
    ]);
    expect(summary!.groups[0]!.windows[0]!.durationMins).toBe(300);
  });

  it("classifies window groups and tones", () => {
    expect(usageWindowGroupKey({ id: "five_hour", label: "Session" })).toBe("default");
    expect(usageWindowGroupKey({ id: "x", label: "Claude · Weekly" })).toBe("thirdParty");
    expect(usageTone(80)).toBe("good");
    expect(usageTone(30)).toBe("warning");
    expect(usageTone(5)).toBe("critical");
  });
});
