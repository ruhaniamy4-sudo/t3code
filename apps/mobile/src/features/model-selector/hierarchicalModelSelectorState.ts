import {
  getPromptControlledTraits,
  getTraitSelectChange,
  isReasoningControl,
} from "@t3tools/client-runtime/model-traits";
import {
  normalizeProviderAccentColor,
  resolveProviderInstanceDisplayName,
} from "@t3tools/client-runtime/state/provider-instance-display";
import {
  isProviderDriverKind,
  PROVIDER_DISPLAY_NAMES,
  type ModelSelection,
  type ProviderInstanceId,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
  type ServerConfig as T3ServerConfig,
} from "@t3tools/contracts";
import type { ModelOption } from "../../lib/modelOptions";
import {
  applyProviderOptionSelection,
  resolveProviderOptionDescriptors,
} from "../../lib/providerOptions";
import { visibleCatalogModels } from "../threads/thread-settings-sheet-state";

export type ModelSelectorEntryMode = "new-thread" | "existing-thread";
export type ModelSelectorStep = "providers" | "detail";
export type ModelSelectorDetailTab = "account" | "model" | "thinking";
export type ModelSelectorLockKind = "session-locked" | "active-turn" | null;

export type SelectorAccountItem = {
  readonly instanceId: ProviderInstanceId;
  readonly driver: string;
  readonly label: string;
  readonly email?: string | undefined;
  readonly subtitle?: string | undefined;
  readonly iconUrl?: string | undefined;
  readonly accentColor?: string | undefined;
  readonly showBadge: boolean;
  readonly isConnected: boolean;
  readonly isLocked: boolean;
  readonly lockKind: ModelSelectorLockKind;
  readonly models: ReadonlyArray<ModelOption>;
  readonly selectableModelCount: number;
};

export type SelectorProviderFamily = {
  readonly familyKey: string;
  readonly driver: string;
  readonly label: string;
  readonly iconUrl?: string | undefined;
  readonly accentColor?: string | undefined;
  readonly accounts: ReadonlyArray<SelectorAccountItem>;
  readonly accountCount: number;
  readonly modelCount: number;
  readonly isLocked: boolean;
  readonly lockKind: ModelSelectorLockKind;
};

export type MobileHierarchicalSelectorState = {
  readonly entryMode: ModelSelectorEntryMode;
  readonly step: ModelSelectorStep;
  readonly tab: ModelSelectorDetailTab;
  readonly stagedFamilyKey: string | null;
  readonly stagedInstanceId: ProviderInstanceId | null;
  readonly stagedModel: ModelOption | null;
  readonly stagedPrompt: { readonly source: string; readonly prompt: string } | null;
  readonly searchQuery: string;
  readonly favoritesOnly: boolean;
  readonly showLegacy: boolean;
  readonly confirmingActiveTurn: boolean;
};

export const MOBILE_SELECTOR_PROVIDER_STEP_DETENT = 0.45;
export const MOBILE_SELECTOR_DETAIL_STEP_DETENT = 0.55;

export function resolveMobileSelectorDetent(step: ModelSelectorStep): number {
  return step === "providers"
    ? MOBILE_SELECTOR_PROVIDER_STEP_DETENT
    : MOBILE_SELECTOR_DETAIL_STEP_DETENT;
}

function readRegistryAgentId(
  config: T3ServerConfig | null | undefined,
  instanceId: ProviderInstanceId,
): string | undefined {
  const configValue = config?.settings?.providerInstances[instanceId]?.config;
  if (configValue === null || typeof configValue !== "object") return undefined;
  if ("source" in configValue && configValue.source === "local") return undefined;
  const agentId = "agentId" in configValue ? configValue.agentId : undefined;
  return typeof agentId === "string" && agentId.trim().length > 0 ? agentId.trim() : undefined;
}

export function providerFamilyKeyFor(input: {
  readonly driver: string;
  readonly instanceId: ProviderInstanceId;
  readonly acpRegistryAgentId?: string | undefined;
}): string {
  if (input.driver === "acpRegistry") {
    return `acpRegistry:${input.acpRegistryAgentId ?? input.instanceId}`;
  }
  return input.driver;
}

function resolveFamilyLabel(driver: string, fallbackLabel: string): string {
  if (driver !== "acpRegistry" && isProviderDriverKind(driver)) {
    return PROVIDER_DISPLAY_NAMES[driver] ?? fallbackLabel;
  }
  return fallbackLabel;
}

export function buildMobileProviderFamilies(input: {
  readonly config: T3ServerConfig | null | undefined;
  readonly allModelOptions: ReadonlyArray<ModelOption>;
  readonly allowedInstanceIds?: ReadonlySet<ProviderInstanceId> | null | undefined;
  readonly activeInstanceId?: ProviderInstanceId | null | undefined;
  readonly hasActiveTurn?: boolean | undefined;
}): ReadonlyArray<SelectorProviderFamily> {
  const modelsByInstance = new Map<ProviderInstanceId, ModelOption[]>();
  for (const option of input.allModelOptions) {
    const instanceId = option.selection.instanceId;
    const bucket = modelsByInstance.get(instanceId);
    if (bucket) {
      bucket.push(option);
    } else {
      modelsByInstance.set(instanceId, [option]);
    }
  }

  const familiesMap = new Map<
    string,
    {
      readonly driver: string;
      readonly label: string;
      readonly iconUrl?: string | undefined;
      readonly accentColor?: string | undefined;
      readonly accounts: SelectorAccountItem[];
    }
  >();

  for (const [instanceId, models] of modelsByInstance) {
    const first = models[0];
    if (!first) continue;
    const snapshot = input.config?.providers.find((provider) => provider.instanceId === instanceId);
    const instanceConfig = input.config?.settings?.providerInstances[instanceId];
    const driver = snapshot?.driver ?? instanceConfig?.driver ?? first.providerDriver;
    const acpRegistryAgentId = readRegistryAgentId(input.config, instanceId);
    const familyKey = providerFamilyKeyFor({ driver, instanceId, acpRegistryAgentId });
    const familyLabel = resolveFamilyLabel(driver, first.providerLabel);
    const accountLabel = isProviderDriverKind(driver)
      ? resolveProviderInstanceDisplayName({
          instanceId,
          driver,
          displayName: snapshot?.displayName ?? instanceConfig?.displayName,
        })
      : (snapshot?.displayName ?? instanceConfig?.displayName ?? first.providerLabel);
    const email =
      snapshot?.auth.status === "authenticated"
        ? snapshot.auth.email?.trim() || undefined
        : undefined;
    const rawSubtitle =
      email ?? snapshot?.auth.label?.trim() ?? snapshot?.auth.endpoint?.trim() ?? undefined;
    const subtitle = rawSubtitle && rawSubtitle !== accountLabel ? rawSubtitle : undefined;
    const isConnected = Boolean(
      snapshot &&
      snapshot.enabled &&
      snapshot.installed &&
      snapshot.auth.status !== "unauthenticated" &&
      snapshot.availability !== "unavailable",
    );
    const disallowedBySession =
      input.allowedInstanceIds != null && !input.allowedInstanceIds.has(instanceId);
    const disallowedByActiveTurn =
      !disallowedBySession &&
      input.hasActiveTurn === true &&
      input.activeInstanceId != null &&
      input.activeInstanceId !== instanceId;
    const lockKind: ModelSelectorLockKind = disallowedBySession
      ? "session-locked"
      : disallowedByActiveTurn
        ? "active-turn"
        : null;
    const selectableModels = models.filter((model) => !model.isUnavailable && !model.isHidden);
    const accentColor = normalizeProviderAccentColor(
      snapshot?.accentColor ?? instanceConfig?.accentColor ?? first.providerBadge?.accentColor,
    );
    const account: SelectorAccountItem = {
      instanceId,
      driver,
      label: accountLabel,
      ...(email ? { email } : {}),
      ...(subtitle ? { subtitle } : {}),
      ...((snapshot?.iconUrl ?? first.providerIconUrl)
        ? { iconUrl: snapshot?.iconUrl ?? first.providerIconUrl }
        : {}),
      ...(accentColor ? { accentColor } : {}),
      showBadge: first.providerBadge?.showBadge ?? false,
      isConnected,
      isLocked: lockKind !== null,
      lockKind,
      models,
      selectableModelCount: selectableModels.length,
    };

    const existing = familiesMap.get(familyKey);
    if (existing) {
      existing.accounts.push(account);
    } else {
      familiesMap.set(familyKey, {
        driver,
        label: familyLabel,
        ...(account.iconUrl ? { iconUrl: account.iconUrl } : {}),
        ...(account.accentColor ? { accentColor: account.accentColor } : {}),
        accounts: [account],
      });
    }
  }

  return [...familiesMap.entries()].map(([familyKey, group]) => {
    const connectedAccounts = group.accounts.filter((account) => account.isConnected);
    const countedAccounts = connectedAccounts.length > 0 ? connectedAccounts : group.accounts;
    const distinctModelSlugs = new Set<string>();
    for (const account of countedAccounts) {
      for (const model of account.models) {
        if (!model.isUnavailable && !model.isHidden) {
          distinctModelSlugs.add(model.slug);
        }
      }
    }
    const isLocked = group.accounts.every((account) => account.isLocked);
    const lockKind: ModelSelectorLockKind = isLocked ? (group.accounts[0]?.lockKind ?? null) : null;
    return {
      familyKey,
      driver: group.driver,
      label: group.label,
      ...(group.iconUrl ? { iconUrl: group.iconUrl } : {}),
      ...(group.accentColor ? { accentColor: group.accentColor } : {}),
      accounts: group.accounts,
      accountCount: countedAccounts.length,
      modelCount: distinctModelSlugs.size,
      isLocked,
      lockKind,
    };
  });
}

function pickBestModelForAccount(
  account: SelectorAccountItem,
  preferredModelSlug: string | null | undefined,
  committedSelection: ModelSelection | null,
  restoreSelection?: ((selection: ModelSelection) => ModelSelection) | undefined,
): ModelOption | null {
  const exactCommitted =
    committedSelection && committedSelection.instanceId === account.instanceId
      ? account.models.find(
          (candidate) =>
            candidate.selection.model === committedSelection.model ||
            candidate.slug === committedSelection.model,
        )
      : undefined;
  if (exactCommitted) {
    return {
      ...exactCommitted,
      selection: {
        ...exactCommitted.selection,
        model: committedSelection!.model,
        ...(committedSelection!.options ? { options: committedSelection!.options } : {}),
      },
    };
  }
  const byPreferred = preferredModelSlug
    ? account.models.find(
        (candidate) =>
          !candidate.isUnavailable &&
          !candidate.isHidden &&
          (candidate.slug === preferredModelSlug ||
            candidate.selection.model === preferredModelSlug),
      )
    : undefined;
  const chosen =
    byPreferred ??
    account.models.find(
      (candidate) => candidate.isDefault && !candidate.isUnavailable && !candidate.isHidden,
    ) ??
    account.models.find((candidate) => !candidate.isUnavailable && !candidate.isHidden) ??
    account.models[0] ??
    null;
  if (!chosen) return null;
  return restoreSelection ? { ...chosen, selection: restoreSelection(chosen.selection) } : chosen;
}

export function splitModelSelectorDescriptors(
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
): {
  readonly thinkingDescriptors: ReadonlyArray<ProviderOptionDescriptor>;
  readonly otherDescriptors: ReadonlyArray<ProviderOptionDescriptor>;
  readonly thinkingSupported: boolean;
} {
  const thinkingDescriptors: ProviderOptionDescriptor[] = [];
  const otherDescriptors: ProviderOptionDescriptor[] = [];
  for (const descriptor of descriptors) {
    if (isReasoningControl(descriptor)) {
      thinkingDescriptors.push(descriptor);
    } else {
      otherDescriptors.push(descriptor);
    }
  }
  return {
    thinkingDescriptors,
    otherDescriptors,
    thinkingSupported: thinkingDescriptors.length > 0,
  };
}

export type ModelCapabilityTag = "thinking" | "fast";

export function deriveRealModelCapabilityTags(
  option: ModelOption,
): ReadonlyArray<ModelCapabilityTag> {
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: option.capabilities,
    selections: option.selection.options,
  });
  if (descriptors.length === 0) return [];
  const tags: ModelCapabilityTag[] = [];
  if (descriptors.some(isReasoningControl)) {
    tags.push("thinking");
  }
  if (
    descriptors.some(
      (descriptor) =>
        (descriptor.id === "fastMode" && descriptor.type === "boolean") ||
        (descriptor.id === "serviceTier" &&
          descriptor.type === "select" &&
          descriptor.options.some(
            (choice) => choice.label === "Fast" || choice.label === "Ultrafast",
          )),
    )
  ) {
    tags.push("fast");
  }
  return tags;
}

export function createInitialMobileSelectorState(input: {
  readonly entryMode: ModelSelectorEntryMode;
  readonly families: ReadonlyArray<SelectorProviderFamily>;
  readonly selectedModel: ModelSelection | null;
  readonly restoreSelection?: ((selection: ModelSelection) => ModelSelection) | undefined;
}): MobileHierarchicalSelectorState {
  const matchedFamily =
    (input.selectedModel
      ? input.families.find((family) =>
          family.accounts.some((account) => account.instanceId === input.selectedModel?.instanceId),
        )
      : undefined) ??
    input.families.find((family) => !family.isLocked) ??
    input.families[0] ??
    null;

  const matchedAccount =
    (matchedFamily && input.selectedModel
      ? matchedFamily.accounts.find(
          (account) => account.instanceId === input.selectedModel?.instanceId,
        )
      : undefined) ??
    matchedFamily?.accounts.find((account) => !account.isLocked) ??
    matchedFamily?.accounts[0] ??
    null;

  const stagedModel = matchedAccount
    ? pickBestModelForAccount(
        matchedAccount,
        input.selectedModel?.model,
        input.selectedModel,
        input.restoreSelection,
      )
    : null;

  const step: ModelSelectorStep =
    input.entryMode === "existing-thread" && matchedFamily !== null ? "detail" : "providers";

  return {
    entryMode: input.entryMode,
    step,
    tab: "model",
    stagedFamilyKey: matchedFamily?.familyKey ?? null,
    stagedInstanceId: matchedAccount?.instanceId ?? null,
    stagedModel,
    stagedPrompt: null,
    searchQuery: "",
    favoritesOnly: false,
    showLegacy: false,
    confirmingActiveTurn: false,
  };
}

export function selectProviderFamilyInState(
  state: MobileHierarchicalSelectorState,
  families: ReadonlyArray<SelectorProviderFamily>,
  familyKey: string,
  committedSelection: ModelSelection | null,
  restoreSelection?: ((selection: ModelSelection) => ModelSelection) | undefined,
): {
  readonly state: MobileHierarchicalSelectorState;
  readonly blocked: ModelSelectorLockKind;
} {
  const family = families.find((candidate) => candidate.familyKey === familyKey);
  if (!family) {
    return { state, blocked: null };
  }
  if (family.isLocked) {
    return { state, blocked: family.lockKind };
  }
  const keepCurrentAccount =
    state.stagedFamilyKey === familyKey
      ? family.accounts.find(
          (account) => account.instanceId === state.stagedInstanceId && !account.isLocked,
        )
      : undefined;
  const nextAccount =
    keepCurrentAccount ??
    (committedSelection
      ? family.accounts.find(
          (account) => account.instanceId === committedSelection.instanceId && !account.isLocked,
        )
      : undefined) ??
    family.accounts.find((account) => !account.isLocked) ??
    family.accounts[0] ??
    null;
  const nextModel =
    keepCurrentAccount && state.stagedModel
      ? state.stagedModel
      : nextAccount
        ? pickBestModelForAccount(
            nextAccount,
            state.stagedModel?.slug,
            committedSelection,
            restoreSelection,
          )
        : null;
  const unlockedAccounts = family.accounts.filter((account) => !account.isLocked);
  const initialTab: ModelSelectorDetailTab =
    state.entryMode === "new-thread" && unlockedAccounts.length > 1 ? "account" : "model";

  return {
    blocked: null,
    state: {
      ...state,
      step: "detail",
      tab: initialTab,
      stagedFamilyKey: family.familyKey,
      stagedInstanceId: nextAccount?.instanceId ?? null,
      stagedModel: nextModel,
      stagedPrompt: nextModel?.key === state.stagedModel?.key ? state.stagedPrompt : null,
      searchQuery: "",
      confirmingActiveTurn: false,
    },
  };
}

export function goBackToProviderListInState(
  state: MobileHierarchicalSelectorState,
): MobileHierarchicalSelectorState {
  return {
    ...state,
    step: "providers",
    confirmingActiveTurn: false,
  };
}

export function selectDetailTabInState(
  state: MobileHierarchicalSelectorState,
  tab: ModelSelectorDetailTab,
  thinkingSupported: boolean,
): MobileHierarchicalSelectorState {
  if (tab === "thinking" && !thinkingSupported) {
    return state;
  }
  return {
    ...state,
    tab,
    confirmingActiveTurn: false,
  };
}

export function selectAccountInState(
  state: MobileHierarchicalSelectorState,
  families: ReadonlyArray<SelectorProviderFamily>,
  instanceId: ProviderInstanceId,
  committedSelection: ModelSelection | null,
  restoreSelection?: ((selection: ModelSelection) => ModelSelection) | undefined,
): {
  readonly state: MobileHierarchicalSelectorState;
  readonly blocked: ModelSelectorLockKind;
} {
  const family = families.find((candidate) => candidate.familyKey === state.stagedFamilyKey);
  const account = family?.accounts.find((candidate) => candidate.instanceId === instanceId);
  if (!family || !account) {
    return { state, blocked: null };
  }
  if (account.isLocked) {
    return { state, blocked: account.lockKind };
  }
  const nextModel =
    state.stagedInstanceId === instanceId && state.stagedModel
      ? state.stagedModel
      : pickBestModelForAccount(
          account,
          state.stagedModel?.slug,
          committedSelection,
          restoreSelection,
        );
  return {
    blocked: null,
    state: {
      ...state,
      tab: "model",
      stagedInstanceId: account.instanceId,
      stagedModel: nextModel,
      stagedPrompt: nextModel?.key === state.stagedModel?.key ? state.stagedPrompt : null,
      confirmingActiveTurn: false,
    },
  };
}

export function selectModelInState(
  state: MobileHierarchicalSelectorState,
  option: ModelOption,
  committedSelection: ModelSelection | null,
  restoreSelection?: ((selection: ModelSelection) => ModelSelection) | undefined,
): MobileHierarchicalSelectorState {
  if (option.isUnavailable || option.isHidden) {
    return state;
  }
  const matchesCommitted =
    committedSelection !== null &&
    committedSelection.instanceId === option.selection.instanceId &&
    (committedSelection.model === option.selection.model ||
      committedSelection.model === option.slug);
  const restored = matchesCommitted
    ? {
        ...option,
        selection: {
          ...option.selection,
          model: committedSelection.model,
          ...(committedSelection.options ? { options: committedSelection.options } : {}),
        },
      }
    : restoreSelection
      ? { ...option, selection: restoreSelection(option.selection) }
      : option;
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: restored.capabilities,
    selections: restored.selection.options,
  });
  const { thinkingSupported } = splitModelSelectorDescriptors(descriptors);
  return {
    ...state,
    tab: state.tab === "thinking" && !thinkingSupported ? "model" : state.tab,
    stagedModel: restored,
    stagedPrompt: state.stagedModel?.key === restored.key ? state.stagedPrompt : null,
    confirmingActiveTurn: false,
  };
}

export function updateStagedThinkingOptionInState(input: {
  readonly state: MobileHierarchicalSelectorState;
  readonly id: string;
  readonly value: string | boolean;
  readonly livePrompt: string;
}): {
  readonly state: MobileHierarchicalSelectorState;
  readonly blockedByPromptUltrathink: boolean;
} {
  const stagedModel = input.state.stagedModel;
  if (!stagedModel) {
    return { state: input.state, blockedByPromptUltrathink: false };
  }
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: stagedModel.capabilities,
    selections: stagedModel.selection.options,
  });
  const displayedPrompt =
    input.state.stagedPrompt !== null && input.state.stagedPrompt.source === input.livePrompt
      ? input.state.stagedPrompt.prompt
      : input.livePrompt;
  const promptTraits = getPromptControlledTraits(descriptors, displayedPrompt);
  const descriptor = descriptors.find((candidate) => candidate.id === input.id);
  if (!descriptor) {
    return { state: input.state, blockedByPromptUltrathink: false };
  }

  if (descriptor.type === "select") {
    if (typeof input.value !== "string") {
      return { state: input.state, blockedByPromptUltrathink: false };
    }
    if (
      promptTraits.ultrathinkInBodyText &&
      descriptor.id === promptTraits.primarySelectDescriptor?.id
    ) {
      return { state: input.state, blockedByPromptUltrathink: true };
    }
    const change = getTraitSelectChange(
      { ...promptTraits, descriptors },
      descriptor,
      displayedPrompt,
      input.value,
    );
    if (!change) {
      return { state: input.state, blockedByPromptUltrathink: false };
    }
    const nextStagedPrompt =
      change.prompt !== input.livePrompt
        ? { source: input.livePrompt, prompt: change.prompt }
        : null;
    return {
      blockedByPromptUltrathink: false,
      state: {
        ...input.state,
        stagedPrompt: nextStagedPrompt,
        confirmingActiveTurn: false,
        stagedModel: {
          ...stagedModel,
          selection: {
            ...stagedModel.selection,
            options: change.modelOptions ?? [],
          },
        },
      },
    };
  }

  const nextOptions = applyProviderOptionSelection(descriptors, {
    id: input.id,
    value: input.value,
  });
  if (!nextOptions) {
    return { state: input.state, blockedByPromptUltrathink: false };
  }
  return {
    blockedByPromptUltrathink: false,
    state: {
      ...input.state,
      confirmingActiveTurn: false,
      stagedModel: {
        ...stagedModel,
        selection: {
          ...stagedModel.selection,
          options: nextOptions,
        },
      },
    },
  };
}

function serializeOptions(options: ReadonlyArray<ProviderOptionSelection> | undefined): string {
  if (!options || options.length === 0) return "";
  return JSON.stringify([...options].sort((left, right) => left.id.localeCompare(right.id)));
}

export function hasStagedSelectionChanged(input: {
  readonly state: MobileHierarchicalSelectorState;
  readonly committedSelection: ModelSelection | null;
  readonly livePrompt: string;
}): boolean {
  const staged = input.state.stagedModel?.selection ?? null;
  const committed = input.committedSelection;
  if (!staged) return false;
  if (!committed) return true;
  if (staged.instanceId !== committed.instanceId || staged.model !== committed.model) {
    return true;
  }
  if (serializeOptions(staged.options) !== serializeOptions(committed.options)) {
    return true;
  }
  return (
    input.state.stagedPrompt !== null &&
    input.state.stagedPrompt.source === input.livePrompt &&
    input.state.stagedPrompt.prompt !== input.livePrompt
  );
}

export type SelectorCommitDecision =
  | { readonly kind: "unavailable" }
  | { readonly kind: "locked"; readonly lockKind: Exclude<ModelSelectorLockKind, null> }
  | {
      readonly kind: "confirm-active-turn";
      readonly nextState: MobileHierarchicalSelectorState;
    }
  | {
      readonly kind: "commit";
      readonly modelOption: ModelOption;
      readonly selection: ModelSelection;
      readonly nextPrompt: string | null;
    };

export function resolveMobileSelectorCommit(input: {
  readonly state: MobileHierarchicalSelectorState;
  readonly families: ReadonlyArray<SelectorProviderFamily>;
  readonly committedSelection: ModelSelection | null;
  readonly livePrompt: string;
  readonly hasActiveTurn: boolean;
}): SelectorCommitDecision {
  const stagedModel = input.state.stagedModel;
  if (!stagedModel || stagedModel.isUnavailable || stagedModel.isHidden) {
    return { kind: "unavailable" };
  }
  const family = input.families.find(
    (candidate) => candidate.familyKey === input.state.stagedFamilyKey,
  );
  const account = family?.accounts.find(
    (candidate) => candidate.instanceId === stagedModel.selection.instanceId,
  );
  if (!account || stagedModel.isUnavailable) {
    return { kind: "unavailable" };
  }
  if (account.isLocked && account.lockKind !== null) {
    return { kind: "locked", lockKind: account.lockKind };
  }
  const changed = hasStagedSelectionChanged({
    state: input.state,
    committedSelection: input.committedSelection,
    livePrompt: input.livePrompt,
  });
  if (input.hasActiveTurn && changed && !input.state.confirmingActiveTurn) {
    return {
      kind: "confirm-active-turn",
      nextState: {
        ...input.state,
        confirmingActiveTurn: true,
      },
    };
  }
  const nextPrompt =
    input.state.stagedPrompt !== null &&
    input.state.stagedPrompt.source === input.livePrompt &&
    input.state.stagedPrompt.prompt !== input.livePrompt
      ? input.state.stagedPrompt.prompt
      : null;
  return {
    kind: "commit",
    modelOption: stagedModel,
    selection: stagedModel.selection,
    nextPrompt,
  };
}

export function visibleAccountModels(input: {
  readonly account: SelectorAccountItem | null;
  readonly providerLabel: string;
  readonly searchQuery: string;
  readonly favoriteKeys: ReadonlySet<string>;
  readonly favoritesOnly: boolean;
  readonly showLegacy: boolean;
  readonly stagedModelKey: string | null;
}): ReadonlyArray<ModelOption> {
  if (!input.account) return [];
  return visibleCatalogModels({
    models: input.account.models,
    providerLabel: input.providerLabel,
    query: input.searchQuery,
    favoriteKeys: input.favoriteKeys,
    favoritesOnly: input.favoritesOnly,
    showLegacy: input.showLegacy,
    isDisplayed: (model) => model.key === input.stagedModelKey,
  });
}
