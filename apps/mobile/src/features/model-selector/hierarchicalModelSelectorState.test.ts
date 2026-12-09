import { ProviderInstanceId, type ModelSelection, type ServerConfig } from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { describe, expect, it } from "vite-plus/test";

import { buildModelOptions } from "../../lib/modelOptions";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import {
  buildMobileProviderFamilies,
  createInitialMobileSelectorState,
  deriveRealModelCapabilityTags,
  goBackToProviderListInState,
  MOBILE_SELECTOR_DETAIL_STEP_DETENT,
  MOBILE_SELECTOR_PROVIDER_STEP_DETENT,
  resolveMobileSelectorCommit,
  resolveMobileSelectorDetent,
  selectAccountInState,
  selectDetailTabInState,
  selectModelInState,
  selectProviderFamilyInState,
  splitModelSelectorDescriptors,
  updateStagedThinkingOptionInState,
} from "./hierarchicalModelSelectorState";

function createMultiAccountServerConfig(): ServerConfig {
  const reasoningCaps = createModelCapabilities({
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
      {
        id: "fastMode",
        label: "Fast mode",
        type: "boolean",
        currentValue: false,
      },
    ],
  });

  return {
    providers: [
      {
        instanceId: "antigravity",
        driver: "antigravity",
        displayName: "Anayet_Primary",
        enabled: true,
        installed: true,
        status: "ready",
        availability: "available",
        auth: { status: "authenticated", email: "primary@example.com" },
        models: [
          {
            slug: "gemini-4-neon",
            name: "Gemini 4 Neon",
            isDefault: true,
            isCustom: false,
            capabilities: reasoningCaps,
          },
          {
            slug: "orchestrator-carbon",
            name: "Orchestrator (Carbon)",
            isCustom: false,
            capabilities: null,
          },
        ],
      },
      {
        instanceId: "antigravity_studio",
        driver: "antigravity",
        displayName: "Anayet_Studio",
        enabled: true,
        installed: true,
        status: "ready",
        availability: "available",
        auth: { status: "authenticated", email: "studio@example.com" },
        models: [
          {
            slug: "gemini-4-neon",
            name: "Gemini 4 Neon",
            isDefault: true,
            isCustom: false,
            capabilities: reasoningCaps,
          },
          {
            slug: "orchestrator-hydrogen",
            name: "Orchestrator (Hydrogen)",
            isCustom: false,
            capabilities: null,
          },
        ],
      },
      {
        instanceId: "antigravity_logged_out",
        driver: "antigravity",
        displayName: "SignedOutAccount",
        enabled: true,
        installed: true,
        status: "warning",
        availability: "available",
        auth: { status: "unauthenticated" },
        models: [
          {
            slug: "should-not-appear",
            name: "Should Not Appear",
            isCustom: false,
            capabilities: null,
          },
        ],
      },
      {
        instanceId: "codex",
        driver: "codex",
        enabled: true,
        installed: true,
        status: "ready",
        availability: "available",
        auth: { status: "authenticated" },
        models: [
          {
            slug: "gpt-6-sol",
            name: "GPT-6-Sol",
            isDefault: true,
            isCustom: false,
            capabilities: reasoningCaps,
          },
        ],
      },
    ],
  } as unknown as ServerConfig;
}

describe("mobile hierarchical model selector state", () => {
  it("groups only real connected accounts and deduplicates model counts without placeholder data", () => {
    const config = createMultiAccountServerConfig();
    const options = buildModelOptions(config, null, undefined, null);
    const families = buildMobileProviderFamilies({
      config,
      allModelOptions: options,
    });

    expect(families).toHaveLength(2);
    const antigravity = families.find((family) => family.familyKey === "antigravity")!;
    expect(antigravity.label).toBe("Antigravity");
    expect(antigravity.accountCount).toBe(2);
    // 2 accounts share gemini-4-neon + 1 unique each = 3 distinct selectable models
    expect(antigravity.modelCount).toBe(3);
    expect(antigravity.accounts.map((account) => account.label)).toEqual([
      "Anayet_Primary",
      "Anayet_Studio",
    ]);
    expect(antigravity.accounts.map((account) => account.email)).toEqual([
      "primary@example.com",
      "studio@example.com",
    ]);

    const codex = families.find((family) => family.familyKey === "codex")!;
    expect(codex.accountCount).toBe(1);
    expect(codex.modelCount).toBe(1);
    // Codex has no email reported on auth -> never fabricates an email
    expect(codex.accounts[0]?.email).toBeUndefined();
    expect(codex.accounts[0]?.subtitle).toBeUndefined();
  });

  it("opens new threads at Select Provider (~45% detent) and walks Provider -> Account -> Model -> Thinking", () => {
    const config = createMultiAccountServerConfig();
    const options = buildModelOptions(config, null, undefined, null);
    const families = buildMobileProviderFamilies({ config, allModelOptions: options });

    const initial = createInitialMobileSelectorState({
      entryMode: "new-thread",
      families,
      selectedModel: {
        instanceId: ProviderInstanceId.make("antigravity"),
        model: "gemini-4-neon",
      },
    });

    expect(initial.step).toBe("providers");
    expect(resolveMobileSelectorDetent(initial.step)).toBe(MOBILE_SELECTOR_PROVIDER_STEP_DETENT);

    // Selecting multi-account Antigravity enters detail at 55% detent on the Account tab
    const enteredProvider = selectProviderFamilyInState(initial, families, "antigravity", null);
    expect(enteredProvider.blocked).toBeNull();
    expect(enteredProvider.state.step).toBe("detail");
    expect(resolveMobileSelectorDetent(enteredProvider.state.step)).toBe(
      MOBILE_SELECTOR_DETAIL_STEP_DETENT,
    );
    expect(enteredProvider.state.tab).toBe("account");

    // Picking second connected account advances to Model tab
    const pickedAccount = selectAccountInState(
      enteredProvider.state,
      families,
      ProviderInstanceId.make("antigravity_studio"),
      null,
    );
    expect(pickedAccount.blocked).toBeNull();
    expect(pickedAccount.state.tab).toBe("model");
    expect(pickedAccount.state.stagedInstanceId).toBe("antigravity_studio");

    // Staged gemini-4-neon supports thinking -> Thinking tab enabled
    const neonDescriptors = resolveProviderOptionDescriptors({
      capabilities: pickedAccount.state.stagedModel?.capabilities,
      selections: pickedAccount.state.stagedModel?.selection.options,
    });
    const neonSplit = splitModelSelectorDescriptors(neonDescriptors);
    expect(neonSplit.thinkingSupported).toBe(true);
    expect(deriveRealModelCapabilityTags(pickedAccount.state.stagedModel!)).toEqual([
      "thinking",
      "fast",
    ]);

    const onThinking = selectDetailTabInState(
      pickedAccount.state,
      "thinking",
      neonSplit.thinkingSupported,
    );
    expect(onThinking.tab).toBe("thinking");

    const updatedThinking = updateStagedThinkingOptionInState({
      state: onThinking,
      id: "reasoningEffort",
      value: "high",
      livePrompt: "",
    });
    expect(updatedThinking.blockedByPromptUltrathink).toBe(false);
    expect(updatedThinking.state.stagedModel?.selection).toEqual({
      instanceId: "antigravity_studio",
      model: "gemini-4-neon",
      options: [
        { id: "reasoningEffort", value: "high" },
        { id: "fastMode", value: false },
      ],
    });
  });

  it("opens existing threads directly at Model step with Back to Select Provider, and disables Thinking when unsupported", () => {
    const config = createMultiAccountServerConfig();
    const committed = {
      instanceId: ProviderInstanceId.make("antigravity"),
      model: "gemini-4-neon",
    };
    const options = buildModelOptions(config, committed, undefined, null);
    const families = buildMobileProviderFamilies({ config, allModelOptions: options });

    const initial = createInitialMobileSelectorState({
      entryMode: "existing-thread",
      families,
      selectedModel: committed,
    });

    expect(initial.step).toBe("detail");
    expect(initial.tab).toBe("model");
    expect(initial.stagedFamilyKey).toBe("antigravity");

    // Switching to Orchestrator (Carbon) which has null capabilities disables Thinking and drops back to Model tab
    const carbon = families[0]!.accounts[0]!.models.find((m) => m.slug === "orchestrator-carbon")!;
    expect(deriveRealModelCapabilityTags(carbon)).toEqual([]);
    const onThinkingFirst = selectDetailTabInState(initial, "thinking", true);
    expect(onThinkingFirst.tab).toBe("thinking");

    const afterPickingCarbon = selectModelInState(onThinkingFirst, carbon, committed);
    expect(afterPickingCarbon.tab).toBe("model");
    const carbonSplit = splitModelSelectorDescriptors(
      resolveProviderOptionDescriptors({
        capabilities: carbon.capabilities,
        selections: carbon.selection.options,
      }),
    );
    expect(carbonSplit.thinkingSupported).toBe(false);
    expect(
      selectDetailTabInState(afterPickingCarbon, "thinking", carbonSplit.thinkingSupported).tab,
    ).toBe("model");

    // Back returns to Select Provider while keeping staged pick uncommitted
    const backState = goBackToProviderListInState(afterPickingCarbon);
    expect(backState.step).toBe("providers");
    expect(backState.stagedModel?.slug).toBe("orchestrator-carbon");
  });

  it("commits atomically via CTA, cancels cleanly with zero partial mutation, and guards active sessions", () => {
    const config = createMultiAccountServerConfig();
    const committed: ModelSelection = {
      instanceId: ProviderInstanceId.make("antigravity"),
      model: "gemini-4-neon",
      options: [{ id: "reasoningEffort", value: "medium" }],
    };
    let persistedSelection: ModelSelection = committed;
    const options = buildModelOptions(config, committed, undefined, null);
    const families = buildMobileProviderFamilies({
      config,
      allModelOptions: options,
      allowedInstanceIds: new Set([ProviderInstanceId.make("antigravity")]),
      activeInstanceId: ProviderInstanceId.make("antigravity"),
      hasActiveTurn: true,
    });

    // Cross-provider family & other accounts are locked during active turn / locked session
    const codexFamily = families.find((f) => f.familyKey === "codex")!;
    expect(codexFamily.isLocked).toBe(true);
    expect(codexFamily.lockKind).toBe("session-locked");

    const initial = createInitialMobileSelectorState({
      entryMode: "existing-thread",
      families,
      selectedModel: committed,
    });

    // Trying to switch to locked provider or locked account is blocked without mutating state
    const blockedProvider = selectProviderFamilyInState(initial, families, "codex", committed);
    expect(blockedProvider.blocked).toBe("session-locked");
    expect(blockedProvider.state.stagedInstanceId).toBe("antigravity");

    const blockedAccount = selectAccountInState(
      initial,
      families,
      ProviderInstanceId.make("antigravity_studio"),
      committed,
    );
    expect(blockedAccount.blocked).toBe("session-locked");
    expect(blockedAccount.state.stagedInstanceId).toBe("antigravity");

    // Staging a new model + thinking does NOT mutate persistedSelection if user cancels
    const stagedHigh = updateStagedThinkingOptionInState({
      state: initial,
      id: "reasoningEffort",
      value: "high",
      livePrompt: "",
    }).state;
    expect(persistedSelection.options).toEqual([{ id: "reasoningEffort", value: "medium" }]);

    // First CTA press while active turn is running requires explicit confirmation
    const firstAttempt = resolveMobileSelectorCommit({
      state: stagedHigh,
      families,
      committedSelection: persistedSelection,
      livePrompt: "",
      hasActiveTurn: true,
    });
    expect(firstAttempt.kind).toBe("confirm-active-turn");
    expect(persistedSelection.options).toEqual([{ id: "reasoningEffort", value: "medium" }]);

    // Confirming commits atomically
    if (firstAttempt.kind === "confirm-active-turn") {
      const confirmed = resolveMobileSelectorCommit({
        state: firstAttempt.nextState,
        families,
        committedSelection: persistedSelection,
        livePrompt: "",
        hasActiveTurn: true,
      });
      expect(confirmed.kind).toBe("commit");
      if (confirmed.kind === "commit") {
        persistedSelection = {
          instanceId: confirmed.selection.instanceId,
          model: confirmed.selection.model,
          options: [...(confirmed.selection.options ?? [])],
        };
      }
    }

    expect(persistedSelection).toEqual({
      instanceId: "antigravity",
      model: "gemini-4-neon",
      options: [
        { id: "reasoningEffort", value: "high" },
        { id: "fastMode", value: false },
      ],
    });
  });
});
