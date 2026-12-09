import type { ServerProviderUsageLimits, ServerProviderUsageWindow } from "@t3tools/contracts";

export type AccountUsageGroupKey = "gemini" | "thirdParty" | "default";

export type AccountUsageWindowSummary = {
  readonly id: string;
  readonly kind: ServerProviderUsageWindow["kind"];
  readonly label: string;
  readonly durationMins: number | null;
  /** Epoch ms when this window's quota resets; null when the provider reports none. */
  readonly resetsAtMs: number | null;
  readonly remainingPercent: number;
};

export type AccountUsageGroup = {
  readonly key: AccountUsageGroupKey;
  readonly windows: ReadonlyArray<AccountUsageWindowSummary>;
};

export type AccountUsageSummary = {
  /** The binding (lowest) remaining percent across the summarized windows. */
  readonly headlineRemainingPercent: number;
  readonly groups: ReadonlyArray<AccountUsageGroup>;
};

const KIND_ORDER: Record<ServerProviderUsageWindow["kind"], number> = {
  session: 0,
  weekly: 1,
  monthly: 2,
  other: 3,
};

const GROUP_ORDER: Record<AccountUsageGroupKey, number> = {
  gemini: 0,
  thirdParty: 1,
  default: 2,
};

function parseResetMs(resetsAt: string | undefined): number | null {
  if (resetsAt === undefined) return null;
  const at = Date.parse(resetsAt);
  return Number.isFinite(at) ? at : null;
}

function clampRemaining(window: ServerProviderUsageWindow): number {
  return Math.round(100 - Math.max(0, Math.min(100, window.usedPercent)));
}

/** Antigravity meters Gemini and Claude/GPT ("3p-") models in separate quota buckets. */
export function usageWindowGroupKey(
  window: Pick<ServerProviderUsageWindow, "id" | "label">,
): AccountUsageGroupKey {
  const id = window.id.toLowerCase();
  const separator = window.label.indexOf(" · ");
  const labelGroup = separator > 0 ? window.label.slice(0, separator).trim().toLowerCase() : "";
  if (id.startsWith("gemini") || labelGroup.startsWith("gemini")) return "gemini";
  if (
    id.startsWith("3p") ||
    labelGroup.includes("claude") ||
    labelGroup.includes("gpt") ||
    labelGroup.startsWith("3p")
  ) {
    return "thirdParty";
  }
  return "default";
}

/**
 * Summarizes an account's usage windows for the model selector: the tightest remaining
 * percentage plus per-bucket session (e.g. 5h) and weekly windows.
 */
export function deriveAccountUsageSummary(
  usageLimits: ServerProviderUsageLimits | null | undefined,
): AccountUsageSummary | null {
  if (!usageLimits || usageLimits.unavailable) return null;
  const windows = usageLimits.windows ?? [];
  if (windows.length === 0) return null;

  const primary = windows.filter((window) => window.kind !== "other");
  const selected = primary.length > 0 ? primary : windows.slice(0, 2);

  const byGroup = new Map<AccountUsageGroupKey, AccountUsageWindowSummary[]>();
  for (const window of selected) {
    const key = usageWindowGroupKey(window);
    const list = byGroup.get(key) ?? [];
    list.push({
      id: window.id,
      kind: window.kind,
      label: window.label,
      durationMins: window.windowDurationMins ?? null,
      resetsAtMs: parseResetMs(window.resetsAt),
      remainingPercent: clampRemaining(window),
    });
    byGroup.set(key, list);
  }

  const groups = [...byGroup.entries()]
    .map(([key, list]) => ({
      key,
      windows: [...list].sort(
        (left, right) =>
          KIND_ORDER[left.kind] - KIND_ORDER[right.kind] || left.id.localeCompare(right.id),
      ),
    }))
    .sort((left, right) => GROUP_ORDER[left.key] - GROUP_ORDER[right.key]);

  const headlineRemainingPercent = Math.min(
    ...groups.flatMap((group) => group.windows.map((window) => window.remainingPercent)),
  );

  return { headlineRemainingPercent, groups };
}

export type UsageTone = "good" | "warning" | "critical";

export function usageTone(remainingPercent: number): UsageTone {
  if (remainingPercent <= 15) return "critical";
  if (remainingPercent <= 40) return "warning";
  return "good";
}
