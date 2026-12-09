import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

import { deriveProviderInstanceEntries } from "../../providerInstances";
import type { ModelEsque } from "./providerIconUtils";

vi.mock("gt-react", () => import("gt-react/testing"));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => () => Promise.resolve(),
}));
vi.mock("~/hooks/useSettings", () => ({
  useEnvironmentModelPreferences: () => ({ favorites: [] }),
  useToggleEnvironmentModelFavorite: () => () => {},
}));
vi.mock("./useProviderWorkspaceSnapshotRefresh", () => ({
  useProviderWorkspaceSnapshotRefresh: () => ({ scanning: false, refresh: () => {} }),
}));
vi.mock("./ChatGptSharingControl", () => ({
  ChatGptSharingControl: () => null,
}));

import { HierarchicalModelSelectorPopover } from "./HierarchicalModelSelectorPopover";

const antigravityId = ProviderInstanceId.make("antigravity");
const antigravityTeamId = ProviderInstanceId.make("antigravity_team");
const codexId = ProviderInstanceId.make("codex");

const thinkingCaps = createModelCapabilities({
  optionDescriptors: [
    {
      id: "reasoningEffort",
      label: "Thinking",
      type: "select",
      role: "reasoning",
      currentValue: "medium",
      options: [
        { id: "low", label: "Low" },
        { id: "medium", label: "Medium", isDefault: true },
        { id: "high", label: "High" },
      ],
    },
  ],
});

const providers: ReadonlyArray<ServerProvider> = [
  {
    instanceId: antigravityId,
    driver: ProviderDriverKind.make("antigravity"),
    displayName: "Anayet_Primary",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: "primary@antigravity.test" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [
      {
        slug: "gemini-4-neon",
        name: "Gemini 4 Neon",
        isCustom: false,
        isDefault: true,
        capabilities: thinkingCaps,
      },
      {
        slug: "orchestrator-hydrogen",
        name: "Orchestrator (Hydrogen)",
        isCustom: false,
        capabilities: null,
      },
    ],
    slashCommands: [],
    skills: [],
  },
  {
    instanceId: antigravityTeamId,
    driver: ProviderDriverKind.make("antigravity"),
    displayName: "Anayet_Team",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: "team@antigravity.test" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [
      {
        slug: "gemini-4-neon",
        name: "Gemini 4 Neon",
        isCustom: false,
        isDefault: true,
        capabilities: thinkingCaps,
      },
    ],
    slashCommands: [],
    skills: [],
  },
  {
    instanceId: codexId,
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [
      {
        slug: "gpt-6-sol",
        name: "GPT-6-Sol",
        isCustom: false,
        isDefault: true,
        capabilities: thinkingCaps,
      },
    ],
    slashCommands: [],
    skills: [],
  },
];

const entries = deriveProviderInstanceEntries(providers);
const modelOptionsByInstance = new Map<ProviderInstanceId, ReadonlyArray<ModelEsque>>(
  entries.map((entry) => [
    entry.instanceId,
    entry.models.map((model) => ({
      slug: model.slug,
      name: model.name,
      ...(model.isDefault ? { isDefault: true } : {}),
    })),
  ]),
);

describe("HierarchicalModelSelectorPopover SSR & compact layout contract", () => {
  it("renders compact anchored popover at Select Provider for new threads with real account and model counts", () => {
    const html = renderToStaticMarkup(
      <HierarchicalModelSelectorPopover
        entryMode="new-thread"
        environmentId={null}
        activeInstanceId={antigravityId}
        model="gemini-4-neon"
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={modelOptionsByInstance}
        onCommit={() => {}}
        onRequestClose={() => {}}
      />,
    );

    expect(html).toContain('data-testid="web-hierarchical-model-selector"');
    expect(html).toContain('data-step="providers"');
    // Compact anchored popover width class, never full-screen dialog
    expect(html).toContain("w-[22.5rem]");
    expect(html).toContain("Select Provider");
    expect(html).toContain("2 accounts · 2 models");
    expect(html).toContain("1 account · 1 model");
  });

  it("renders existing thread directly at Model step with Back arrow, pill tabs, real account email, and CTA", () => {
    const html = renderToStaticMarkup(
      <HierarchicalModelSelectorPopover
        entryMode="existing-thread"
        environmentId={null}
        activeInstanceId={antigravityId}
        model="gemini-4-neon"
        lockedProvider={ProviderDriverKind.make("antigravity")}
        hasActiveTurn
        instanceEntries={entries}
        modelOptionsByInstance={modelOptionsByInstance}
        onCommit={() => {}}
        onRequestClose={() => {}}
      />,
    );

    expect(html).toContain('data-step="detail"');
    expect(html).toContain('aria-label="Back to providers"');
    expect(html).toContain("Anayet_Primary");
    expect(html).toContain("primary@antigravity.test");
    expect(html).toContain("Turn in progress");
    expect(html).toContain("Use Gemini 4 Neon");
  });

  it("disables Thinking tab when the active model does not support thinking options", () => {
    const html = renderToStaticMarkup(
      <HierarchicalModelSelectorPopover
        entryMode="existing-thread"
        environmentId={null}
        activeInstanceId={antigravityId}
        model="orchestrator-hydrogen"
        lockedProvider={ProviderDriverKind.make("antigravity")}
        instanceEntries={entries}
        modelOptionsByInstance={modelOptionsByInstance}
        onCommit={() => {}}
        onRequestClose={() => {}}
      />,
    );

    // Thinking tab button is rendered disabled
    expect(html).toMatch(/<button[^>]*role="tab"[^>]*disabled=""[^>]*>.*Thinking/);
    expect(html).toContain("Use Orchestrator (Hydrogen)");
  });
});
