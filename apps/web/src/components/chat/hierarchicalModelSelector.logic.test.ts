import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { describe, expect, it } from "vite-plus/test";

import { deriveProviderInstanceEntries } from "../../providerInstances";
import type { ModelEsque } from "./providerIconUtils";
import {
  buildWebProviderFamilies,
  createInitialWebSelectorState,
  goBackToWebProviderList,
  getWebStagedDescriptors,
  resolveWebSelectorCommit,
  selectWebAccount,
  selectWebDetailTab,
  selectWebModel,
  selectWebProviderFamily,
  splitWebModelDescriptors,
  updateWebStagedOption,
} from "./hierarchicalModelSelector.logic";

function createTestEntries() {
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
      instanceId: ProviderInstanceId.make("antigravity"),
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
      instanceId: ProviderInstanceId.make("antigravity_team"),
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
      instanceId: ProviderInstanceId.make("antigravity_unauth"),
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "LoggedOut",
      enabled: true,
      installed: true,
      version: null,
      status: "warning",
      auth: { status: "unauthenticated" },
      checkedAt: "2026-01-01T00:00:00.000Z",
      models: [
        {
          slug: "gemini-4-neon",
          name: "Gemini 4 Neon",
          isCustom: false,
          capabilities: null,
        },
      ],
      slashCommands: [],
      skills: [],
    },
    {
      instanceId: ProviderInstanceId.make("codex"),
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
  return { entries, modelOptionsByInstance };
}

describe("web hierarchical model selector logic", () => {
  it("groups connected accounts per provider family with real counts and zero fabricated emails", () => {
    const { entries, modelOptionsByInstance } = createTestEntries();
    const families = buildWebProviderFamilies({
      instanceEntries: entries,
      modelOptionsByInstance,
      activeInstanceId: ProviderInstanceId.make("antigravity"),
      activeModel: "gemini-4-neon",
      lockedProvider: null,
    });

    expect(families).toHaveLength(2);
    const ag = families.find((f) => f.familyKey === "antigravity")!;
    expect(ag.accountCount).toBe(2);
    expect(ag.modelCount).toBe(2);
    expect(ag.accounts.map((a) => a.label)).toEqual(["Anayet_Primary", "Anayet_Team"]);

    const codex = families.find((f) => f.familyKey === "codex")!;
    expect(codex.accountCount).toBe(1);
    expect(codex.modelCount).toBe(1);
    expect(codex.accounts[0]?.email).toBeUndefined();
  });

  it("opens new threads at Select Provider and existing threads at Model step with Back and real capability gating", () => {
    const { entries, modelOptionsByInstance } = createTestEntries();
    const activeId = ProviderInstanceId.make("antigravity");
    const families = buildWebProviderFamilies({
      instanceEntries: entries,
      modelOptionsByInstance,
      activeInstanceId: activeId,
      activeModel: "gemini-4-neon",
      lockedProvider: null,
    });

    const newThreadState = createInitialWebSelectorState({
      entryMode: "new-thread",
      families,
      activeInstanceId: activeId,
      activeModel: "gemini-4-neon",
      activeModelOptions: undefined,
    });
    expect(newThreadState.step).toBe("providers");

    // Multi-account provider enters on Account tab on new thread
    const entered = selectWebProviderFamily({
      state: newThreadState,
      families,
      familyKey: "antigravity",
      committedInstanceId: activeId,
      committedModelSlug: "gemini-4-neon",
      committedOptions: undefined,
    });
    expect(entered.state.step).toBe("detail");
    expect(entered.state.tab).toBe("account");

    // Selecting team account advances to Model tab
    const teamPicked = selectWebAccount({
      state: entered.state,
      families,
      instanceId: ProviderInstanceId.make("antigravity_team"),
      committedInstanceId: activeId,
      committedModelSlug: "gemini-4-neon",
      committedOptions: undefined,
    });
    expect(teamPicked.state.tab).toBe("model");
    expect(teamPicked.state.stagedInstanceId).toBe("antigravity_team");

    // Existing thread opens directly at Model step
    const existingState = createInitialWebSelectorState({
      entryMode: "existing-thread",
      families,
      activeInstanceId: activeId,
      activeModel: "gemini-4-neon",
      activeModelOptions: undefined,
    });
    expect(existingState.step).toBe("detail");
    expect(existingState.tab).toBe("model");

    // Switching to Orchestrator (Hydrogen) disables Thinking tab
    const primaryAccount = families[0]!.accounts[0]!;
    const onThinking = selectWebDetailTab(existingState, "thinking", true);
    expect(onThinking.tab).toBe("thinking");
    const afterHydrogen = selectWebModel({
      state: onThinking,
      account: primaryAccount,
      modelSlug: "orchestrator-hydrogen",
      committedInstanceId: activeId,
      committedModelSlug: "gemini-4-neon",
      committedOptions: undefined,
    });
    expect(afterHydrogen.tab).toBe("model");
    const hydrogenSplit = splitWebModelDescriptors(
      getWebStagedDescriptors({
        account: primaryAccount,
        modelSlug: "orchestrator-hydrogen",
        stagedOptions: afterHydrogen.stagedOptions,
      }),
    );
    expect(hydrogenSplit.thinkingSupported).toBe(false);
    expect(goBackToWebProviderList(afterHydrogen).step).toBe("providers");
  });

  it("stages thinking changes cleanly until CTA commit and enforces active-turn guard", () => {
    const { entries, modelOptionsByInstance } = createTestEntries();
    const activeId = ProviderInstanceId.make("antigravity");
    const families = buildWebProviderFamilies({
      instanceEntries: entries,
      modelOptionsByInstance,
      activeInstanceId: activeId,
      activeModel: "gemini-4-neon",
      lockedProvider: ProviderDriverKind.make("antigravity"),
      hasActiveTurn: true,
    });

    const codexFamily = families.find((f) => f.familyKey === "codex")!;
    expect(codexFamily.isLocked).toBe(true);

    const initial = createInitialWebSelectorState({
      entryMode: "existing-thread",
      families,
      activeInstanceId: activeId,
      activeModel: "gemini-4-neon",
      activeModelOptions: [{ id: "reasoningEffort", value: "medium" }],
    });

    const primaryAccount = families[0]!.accounts[0]!;
    const updated = updateWebStagedOption({
      state: initial,
      account: primaryAccount,
      id: "reasoningEffort",
      value: "high",
      promptUltrathink: "none",
    });

    const firstCommit = resolveWebSelectorCommit({
      state: updated.state,
      families,
      committedInstanceId: activeId,
      committedModelSlug: "gemini-4-neon",
      committedOptions: [{ id: "reasoningEffort", value: "medium" }],
      hasActiveTurn: true,
    });
    expect(firstCommit.kind).toBe("confirm-active-turn");

    if (firstCommit.kind === "confirm-active-turn") {
      const secondCommit = resolveWebSelectorCommit({
        state: firstCommit.nextState,
        families,
        committedInstanceId: activeId,
        committedModelSlug: "gemini-4-neon",
        committedOptions: [{ id: "reasoningEffort", value: "medium" }],
        hasActiveTurn: true,
      });
      expect(secondCommit).toEqual({
        kind: "commit",
        instanceId: "antigravity",
        driverKind: "antigravity",
        model: "gemini-4-neon",
        options: [{ id: "reasoningEffort", value: "high" }],
        clearPromptUltrathink: false,
      });
    }
  });
});
