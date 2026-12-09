import { rankModelPickerSearch } from "@t3tools/client-runtime/model-search";
import {
  getDescriptorStringValue,
  getTraitSelectChange,
  isReasoningControl,
  replaceDescriptorCurrentValue,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import {
  ANTIGRAVITY_DEFAULT_MODEL,
  PROVIDER_DISPLAY_NAMES,
  type ModelCapabilities,
  type ModelSelection,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
  type ServerProviderModel,
} from "@t3tools/contracts";
import {
  buildProviderOptionSelectionsFromDescriptors,
  getProviderOptionDescriptors,
  resolveSelectableModel,
  withImplicitFastModeDefault,
} from "@t3tools/shared/model";
import { providerModelKey, sortProviderModelItems } from "../../modelOrdering";
import {
  isProviderInstancePickerReady,
  isProviderInstancePickerVisible,
  shouldShowInstanceBadge,
  type ProviderInstanceEntry,
} from "../../providerInstances";
import { getProviderModelCapabilities, hasRuntimeModelCatalog } from "../../providerModels";
import type { ModelEsque } from "./providerIconUtils";
import type { PromptUltrathink } from "./TraitsPicker";

export type WebSelectorEntryMode = "new-thread" | "existing-thread";
export type WebSelectorStep = "providers" | "detail";
export type WebSelectorDetailTab = "account" | "model" | "thinking";
export type WebSelectorLockKind = "session-locked" | "active-turn" | null;
export type WebModelCapabilityTag = "thinking" | "fast";

export type WebSelectorModelItem = {
  readonly slug: string;
  readonly name: string;
  readonly shortName?: string | undefined;
  readonly subProvider?: string | undefined;
  readonly badge?: "new" | undefined;
  readonly isDefault: boolean;
  readonly isLegacy: boolean;
  readonly isUnavailable: boolean;
  readonly disabledReason: string | null;
  readonly capabilities: ModelCapabilities | null;
  readonly capabilityTags: ReadonlyArray<WebModelCapabilityTag>;
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind;
};

export type WebSelectorAccountItem = {
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind;
  readonly label: string;
  readonly email?: string | undefined;
  readonly subtitle?: string | undefined;
  readonly accentColor?: string | undefined;
  readonly acpRegistryAgentId?: string | undefined;
  readonly acpRegistryIconUrl?: string | undefined;
  readonly showBadge: boolean;
  readonly isConnected: boolean;
  readonly isLocked: boolean;
  readonly lockKind: WebSelectorLockKind;
  readonly serverModels: ReadonlyArray<ServerProviderModel>;
  readonly models: ReadonlyArray<WebSelectorModelItem>;
  readonly selectableModelCount: number;
};

export type WebSelectorProviderFamily = {
  readonly familyKey: string;
  readonly driverKind: ProviderDriverKind;
  readonly label: string;
  readonly accentColor?: string | undefined;
  readonly acpRegistryAgentId?: string | undefined;
  readonly acpRegistryIconUrl?: string | undefined;
  readonly accounts: ReadonlyArray<WebSelectorAccountItem>;
  readonly accountCount: number;
  readonly modelCount: number;
  readonly isLocked: boolean;
  readonly lockKind: WebSelectorLockKind;
};

export type WebHierarchicalSelectorState = {
  readonly entryMode: WebSelectorEntryMode;
  readonly step: WebSelectorStep;
  readonly tab: WebSelectorDetailTab;
  readonly stagedFamilyKey: string | null;
  readonly stagedInstanceId: ProviderInstanceId | null;
  readonly stagedModelSlug: string;
  readonly stagedOptions: ReadonlyArray<ProviderOptionSelection>;
  readonly clearPromptUltrathink: boolean;
  readonly searchQuery: string;
  readonly favoritesOnly: boolean;
  readonly showLegacy: boolean;
  readonly confirmingActiveTurn: boolean;
};

export function webProviderFamilyKey(entry: {
  readonly driverKind: ProviderDriverKind;
  readonly instanceId: ProviderInstanceId;
  readonly acpRegistryAgentId?: string | undefined;
}): string {
  if (entry.driverKind === "acpRegistry") {
    return `acpRegistry:${entry.acpRegistryAgentId ?? entry.instanceId}`;
  }
  return entry.driverKind;
}

function shouldIncludeOptionForAccount(input: {
  readonly entry: ProviderInstanceEntry;
  readonly option: ModelEsque;
  readonly activeInstanceId: ProviderInstanceId;
  readonly activeModelSlug: string;
}): boolean {
  if (input.entry.driverKind === "antigravity" && input.option.slug === ANTIGRAVITY_DEFAULT_MODEL) {
    return false;
  }
  if (
    isProviderInstancePickerReady(input.entry) &&
    input.entry.installed &&
    input.entry.snapshot.auth.status !== "unauthenticated"
  ) {
    return true;
  }
  return (
    input.entry.enabled &&
    hasRuntimeModelCatalog(input.entry.driverKind) &&
    input.entry.instanceId === input.activeInstanceId &&
    input.option.slug === input.activeModelSlug
  );
}

export function deriveWebModelCapabilityTags(
  capabilities: ModelCapabilities | null,
): ReadonlyArray<WebModelCapabilityTag> {
  if (!capabilities) return [];
  const descriptors = getProviderOptionDescriptors({
    caps: capabilities,
    selections: withImplicitFastModeDefault(capabilities, undefined),
  });
  if (descriptors.length === 0) return [];
  const tags: WebModelCapabilityTag[] = [];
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

export function splitWebModelDescriptors(descriptors: ReadonlyArray<ProviderOptionDescriptor>): {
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

function resolveActiveModelSlug(input: {
  readonly entry: ProviderInstanceEntry | undefined;
  readonly model: string;
  readonly options: ReadonlyArray<ModelEsque>;
}): string {
  if (input.entry?.driverKind === "antigravity" && input.model === ANTIGRAVITY_DEFAULT_MODEL) {
    const available = input.options.filter(
      (option) => option.slug !== ANTIGRAVITY_DEFAULT_MODEL && !option.isUnavailable,
    );
    return (
      available.find((option) => option.aliases?.includes(ANTIGRAVITY_DEFAULT_MODEL))?.slug ??
      available.find((option) => option.isDefault)?.slug ??
      available[0]?.slug ??
      ""
    );
  }
  return input.model;
}

export function buildWebProviderFamilies(input: {
  readonly instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  readonly activeInstanceId: ProviderInstanceId;
  readonly activeModel: string;
  readonly lockedProvider: ProviderDriverKind | null;
  readonly lockedContinuationGroupKey?: string | null | undefined;
  readonly hasActiveTurn?: boolean | undefined;
  readonly getModelDisabledReason?:
    | ((instanceId: ProviderInstanceId, model: string) => string | null)
    | undefined;
}): ReadonlyArray<WebSelectorProviderFamily> {
  const activeEntry = input.instanceEntries.find(
    (candidate) => candidate.instanceId === input.activeInstanceId,
  );
  const activeModelSlug = resolveActiveModelSlug({
    entry: activeEntry,
    model: input.activeModel,
    options: input.modelOptionsByInstance.get(input.activeInstanceId) ?? [],
  });

  const matchesLockedProvider = (entry: ProviderInstanceEntry): boolean => {
    if (input.lockedProvider === null) return true;
    if (entry.driverKind !== input.lockedProvider) return false;
    if (!input.lockedContinuationGroupKey) return true;
    return entry.continuationGroupKey === input.lockedContinuationGroupKey;
  };

  const familiesMap = new Map<
    string,
    {
      readonly driverKind: ProviderDriverKind;
      readonly label: string;
      readonly accentColor?: string | undefined;
      readonly acpRegistryAgentId?: string | undefined;
      readonly acpRegistryIconUrl?: string | undefined;
      readonly accounts: WebSelectorAccountItem[];
    }
  >();

  for (const entry of input.instanceEntries) {
    if (!isProviderInstancePickerVisible(entry)) continue;
    const isConnected =
      isProviderInstancePickerReady(entry) &&
      entry.installed &&
      entry.snapshot.auth.status !== "unauthenticated";
    const rawOptions = input.modelOptionsByInstance.get(entry.instanceId) ?? [];
    const includedOptions = rawOptions.filter((option) =>
      shouldIncludeOptionForAccount({
        entry,
        option,
        activeInstanceId: input.activeInstanceId,
        activeModelSlug,
      }),
    );
    if (!isConnected && includedOptions.length === 0) {
      continue;
    }

    const serverModelBySlug = new Map(entry.models.map((model) => [model.slug, model] as const));
    const models: WebSelectorModelItem[] = includedOptions.map((option) => {
      const serverModel = serverModelBySlug.get(option.slug);
      const capabilities =
        serverModel?.capabilities ??
        getProviderModelCapabilities(entry.models, option.slug, entry.driverKind);
      const disabledReason = input.getModelDisabledReason?.(entry.instanceId, option.slug) ?? null;
      return {
        slug: option.slug,
        name: option.name,
        ...(option.shortName ? { shortName: option.shortName } : {}),
        ...(option.subProvider ? { subProvider: option.subProvider } : {}),
        ...(option.badge ? { badge: option.badge } : {}),
        isDefault: Boolean(option.isDefault ?? serverModel?.isDefault),
        isLegacy: Boolean(option.isLegacy ?? serverModel?.isLegacy),
        isUnavailable: Boolean(option.isUnavailable),
        disabledReason,
        capabilities,
        capabilityTags: deriveWebModelCapabilityTags(capabilities),
        instanceId: entry.instanceId,
        driverKind: entry.driverKind,
      };
    });

    if (models.length === 0) continue;

    const lockedByProvider = !matchesLockedProvider(entry);
    const allModelsBlockedBySession =
      !lockedByProvider &&
      entry.instanceId !== input.activeInstanceId &&
      models.every((model) => model.disabledReason !== null);
    const lockedByActiveTurn =
      !lockedByProvider &&
      !allModelsBlockedBySession &&
      input.hasActiveTurn === true &&
      entry.instanceId !== input.activeInstanceId;
    const lockKind: WebSelectorLockKind =
      lockedByProvider || allModelsBlockedBySession
        ? "session-locked"
        : lockedByActiveTurn
          ? "active-turn"
          : null;

    const email =
      entry.snapshot.auth.status === "authenticated"
        ? entry.snapshot.auth.email?.trim() || undefined
        : undefined;
    const rawSubtitle =
      email ??
      entry.snapshot.auth.label?.trim() ??
      entry.snapshot.auth.endpoint?.trim() ??
      undefined;
    const subtitle = rawSubtitle && rawSubtitle !== entry.displayName ? rawSubtitle : undefined;
    const selectableModels = models.filter(
      (model) => !model.isUnavailable && model.disabledReason === null,
    );

    const account: WebSelectorAccountItem = {
      instanceId: entry.instanceId,
      driverKind: entry.driverKind,
      label: entry.displayName,
      ...(email ? { email } : {}),
      ...(subtitle ? { subtitle } : {}),
      ...(entry.accentColor ? { accentColor: entry.accentColor } : {}),
      ...(entry.acpRegistryAgentId ? { acpRegistryAgentId: entry.acpRegistryAgentId } : {}),
      ...(entry.acpRegistryIconUrl ? { acpRegistryIconUrl: entry.acpRegistryIconUrl } : {}),
      showBadge: shouldShowInstanceBadge(entry, input.instanceEntries),
      isConnected,
      isLocked: lockKind !== null,
      lockKind,
      serverModels: entry.models,
      models,
      selectableModelCount:
        lockKind !== null
          ? models.filter((model) => !model.isUnavailable).length
          : selectableModels.length,
    };

    const familyKey = webProviderFamilyKey(entry);
    const familyLabel =
      entry.driverKind !== "acpRegistry"
        ? (PROVIDER_DISPLAY_NAMES[entry.driverKind] ?? entry.displayName)
        : entry.displayName;

    const existing = familiesMap.get(familyKey);
    if (existing) {
      existing.accounts.push(account);
    } else {
      familiesMap.set(familyKey, {
        driverKind: entry.driverKind,
        label: familyLabel,
        ...(entry.accentColor ? { accentColor: entry.accentColor } : {}),
        ...(entry.acpRegistryAgentId ? { acpRegistryAgentId: entry.acpRegistryAgentId } : {}),
        ...(entry.acpRegistryIconUrl ? { acpRegistryIconUrl: entry.acpRegistryIconUrl } : {}),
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
        if (!model.isUnavailable) {
          distinctModelSlugs.add(model.slug);
        }
      }
    }
    const isLocked = group.accounts.every((account) => account.isLocked);
    const lockKind: WebSelectorLockKind = isLocked ? (group.accounts[0]?.lockKind ?? null) : null;
    return {
      familyKey,
      driverKind: group.driverKind,
      label: group.label,
      ...(group.accentColor ? { accentColor: group.accentColor } : {}),
      ...(group.acpRegistryAgentId ? { acpRegistryAgentId: group.acpRegistryAgentId } : {}),
      ...(group.acpRegistryIconUrl ? { acpRegistryIconUrl: group.acpRegistryIconUrl } : {}),
      accounts: group.accounts,
      accountCount: countedAccounts.length,
      modelCount: distinctModelSlugs.size,
      isLocked,
      lockKind,
    };
  });
}

function resolveOptionsForAccountModel(input: {
  readonly account: WebSelectorAccountItem;
  readonly modelSlug: string;
  readonly committedInstanceId: ProviderInstanceId;
  readonly committedModelSlug: string;
  readonly committedOptions: ReadonlyArray<ProviderOptionSelection> | undefined;
  readonly rememberedOptions?:
    | ((
        instanceId: ProviderInstanceId,
        modelSlug: string,
      ) => ReadonlyArray<ProviderOptionSelection> | undefined)
    | undefined;
}): ReadonlyArray<ProviderOptionSelection> {
  const modelItem = input.account.models.find((candidate) => candidate.slug === input.modelSlug);
  const baseSelections =
    input.account.instanceId === input.committedInstanceId &&
    input.modelSlug === input.committedModelSlug
      ? input.committedOptions
      : input.rememberedOptions?.(input.account.instanceId, input.modelSlug);
  if (!modelItem?.capabilities) {
    return baseSelections ? [...baseSelections] : [];
  }
  const withDefaults = withImplicitFastModeDefault(modelItem.capabilities, baseSelections);
  const descriptors = getProviderOptionDescriptors({
    caps: modelItem.capabilities,
    selections: withDefaults,
  });
  return buildProviderOptionSelectionsFromDescriptors(descriptors) ?? [];
}

function pickBestWebModelForAccount(
  account: WebSelectorAccountItem,
  preferredSlug: string | null | undefined,
): WebSelectorModelItem | null {
  if (preferredSlug) {
    const exact = account.models.find(
      (candidate) => candidate.slug === preferredSlug && candidate.disabledReason === null,
    );
    if (exact) return exact;
  }
  return (
    account.models.find(
      (candidate) =>
        candidate.isDefault && !candidate.isUnavailable && candidate.disabledReason === null,
    ) ??
    account.models.find(
      (candidate) => !candidate.isUnavailable && candidate.disabledReason === null,
    ) ??
    account.models[0] ??
    null
  );
}

export function getWebStagedDescriptors(input: {
  readonly account: WebSelectorAccountItem | null;
  readonly modelSlug: string;
  readonly stagedOptions: ReadonlyArray<ProviderOptionSelection>;
}): ReadonlyArray<ProviderOptionDescriptor> {
  if (!input.account) return [];
  const modelItem = input.account.models.find((candidate) => candidate.slug === input.modelSlug);
  const caps =
    modelItem?.capabilities ??
    getProviderModelCapabilities(
      input.account.serverModels,
      input.modelSlug,
      input.account.driverKind,
    );
  if (!caps) return [];
  return getProviderOptionDescriptors({
    caps,
    selections: withImplicitFastModeDefault(caps, input.stagedOptions),
  });
}

export function createInitialWebSelectorState(input: {
  readonly entryMode: WebSelectorEntryMode;
  readonly families: ReadonlyArray<WebSelectorProviderFamily>;
  readonly activeInstanceId: ProviderInstanceId;
  readonly activeModel: string;
  readonly activeModelOptions: ReadonlyArray<ProviderOptionSelection> | undefined;
  readonly rememberedOptions?:
    | ((
        instanceId: ProviderInstanceId,
        modelSlug: string,
      ) => ReadonlyArray<ProviderOptionSelection> | undefined)
    | undefined;
}): WebHierarchicalSelectorState {
  const matchedFamily =
    input.families.find((family) =>
      family.accounts.some((account) => account.instanceId === input.activeInstanceId),
    ) ??
    input.families.find((family) => !family.isLocked) ??
    input.families[0] ??
    null;

  const matchedAccount =
    matchedFamily?.accounts.find((account) => account.instanceId === input.activeInstanceId) ??
    matchedFamily?.accounts.find((account) => !account.isLocked) ??
    matchedFamily?.accounts[0] ??
    null;

  const preferredSlug =
    matchedAccount?.driverKind === "antigravity" && input.activeModel === ANTIGRAVITY_DEFAULT_MODEL
      ? (matchedAccount.models.find((m) => m.isDefault && !m.isUnavailable)?.slug ??
        matchedAccount.models[0]?.slug ??
        "")
      : input.activeModel;

  const chosenModel = matchedAccount
    ? pickBestWebModelForAccount(matchedAccount, preferredSlug)
    : null;
  const stagedModelSlug = chosenModel?.slug ?? preferredSlug;
  const stagedOptions =
    matchedAccount && stagedModelSlug
      ? resolveOptionsForAccountModel({
          account: matchedAccount,
          modelSlug: stagedModelSlug,
          committedInstanceId: input.activeInstanceId,
          committedModelSlug:
            stagedModelSlug === preferredSlug ? stagedModelSlug : input.activeModel,
          committedOptions: input.activeModelOptions,
          rememberedOptions: input.rememberedOptions,
        })
      : [];

  return {
    entryMode: input.entryMode,
    step: input.entryMode === "existing-thread" && matchedFamily !== null ? "detail" : "providers",
    tab: "model",
    stagedFamilyKey: matchedFamily?.familyKey ?? null,
    stagedInstanceId: matchedAccount?.instanceId ?? null,
    stagedModelSlug,
    stagedOptions,
    clearPromptUltrathink: false,
    searchQuery: "",
    favoritesOnly: false,
    showLegacy: Boolean(chosenModel?.isLegacy),
    confirmingActiveTurn: false,
  };
}

export function selectWebProviderFamily(input: {
  readonly state: WebHierarchicalSelectorState;
  readonly families: ReadonlyArray<WebSelectorProviderFamily>;
  readonly familyKey: string;
  readonly committedInstanceId: ProviderInstanceId;
  readonly committedModelSlug: string;
  readonly committedOptions: ReadonlyArray<ProviderOptionSelection> | undefined;
  readonly rememberedOptions?:
    | ((
        instanceId: ProviderInstanceId,
        modelSlug: string,
      ) => ReadonlyArray<ProviderOptionSelection> | undefined)
    | undefined;
}): {
  readonly state: WebHierarchicalSelectorState;
  readonly blocked: WebSelectorLockKind;
} {
  const family = input.families.find((candidate) => candidate.familyKey === input.familyKey);
  if (!family) return { state: input.state, blocked: null };
  if (family.isLocked) return { state: input.state, blocked: family.lockKind };

  const retainedAccount =
    input.state.stagedFamilyKey === family.familyKey
      ? family.accounts.find(
          (account) => account.instanceId === input.state.stagedInstanceId && !account.isLocked,
        )
      : undefined;
  const nextAccount =
    retainedAccount ??
    family.accounts.find(
      (account) => account.instanceId === input.committedInstanceId && !account.isLocked,
    ) ??
    family.accounts.find((account) => !account.isLocked) ??
    family.accounts[0] ??
    null;

  const chosenModel =
    retainedAccount && input.state.stagedModelSlug
      ? (retainedAccount.models.find((m) => m.slug === input.state.stagedModelSlug) ??
        pickBestWebModelForAccount(retainedAccount, input.state.stagedModelSlug))
      : nextAccount
        ? pickBestWebModelForAccount(nextAccount, input.state.stagedModelSlug)
        : null;
  const nextModelSlug = chosenModel?.slug ?? "";
  const nextOptions =
    retainedAccount && nextModelSlug === input.state.stagedModelSlug
      ? input.state.stagedOptions
      : nextAccount && nextModelSlug
        ? resolveOptionsForAccountModel({
            account: nextAccount,
            modelSlug: nextModelSlug,
            committedInstanceId: input.committedInstanceId,
            committedModelSlug: input.committedModelSlug,
            committedOptions: input.committedOptions,
            rememberedOptions: input.rememberedOptions,
          })
        : [];
  const unlockedAccounts = family.accounts.filter((account) => !account.isLocked);
  const initialTab: WebSelectorDetailTab =
    input.state.entryMode === "new-thread" && unlockedAccounts.length > 1 ? "account" : "model";

  return {
    blocked: null,
    state: {
      ...input.state,
      step: "detail",
      tab: initialTab,
      stagedFamilyKey: family.familyKey,
      stagedInstanceId: nextAccount?.instanceId ?? null,
      stagedModelSlug: nextModelSlug,
      stagedOptions: nextOptions,
      searchQuery: "",
      confirmingActiveTurn: false,
    },
  };
}

export function goBackToWebProviderList(
  state: WebHierarchicalSelectorState,
): WebHierarchicalSelectorState {
  return {
    ...state,
    step: "providers",
    confirmingActiveTurn: false,
  };
}

export function selectWebDetailTab(
  state: WebHierarchicalSelectorState,
  tab: WebSelectorDetailTab,
  thinkingSupported: boolean,
): WebHierarchicalSelectorState {
  if (tab === "thinking" && !thinkingSupported) {
    return state;
  }
  return {
    ...state,
    tab,
    confirmingActiveTurn: false,
  };
}

export function selectWebAccount(input: {
  readonly state: WebHierarchicalSelectorState;
  readonly families: ReadonlyArray<WebSelectorProviderFamily>;
  readonly instanceId: ProviderInstanceId;
  readonly committedInstanceId: ProviderInstanceId;
  readonly committedModelSlug: string;
  readonly committedOptions: ReadonlyArray<ProviderOptionSelection> | undefined;
  readonly rememberedOptions?:
    | ((
        instanceId: ProviderInstanceId,
        modelSlug: string,
      ) => ReadonlyArray<ProviderOptionSelection> | undefined)
    | undefined;
}): {
  readonly state: WebHierarchicalSelectorState;
  readonly blocked: WebSelectorLockKind;
} {
  const family = input.families.find(
    (candidate) => candidate.familyKey === input.state.stagedFamilyKey,
  );
  const account = family?.accounts.find((candidate) => candidate.instanceId === input.instanceId);
  if (!family || !account) return { state: input.state, blocked: null };
  if (account.isLocked) return { state: input.state, blocked: account.lockKind };

  const chosenModel = pickBestWebModelForAccount(account, input.state.stagedModelSlug);
  const nextModelSlug = chosenModel?.slug ?? "";
  const nextOptions =
    input.state.stagedInstanceId === account.instanceId &&
    nextModelSlug === input.state.stagedModelSlug
      ? input.state.stagedOptions
      : nextModelSlug
        ? resolveOptionsForAccountModel({
            account,
            modelSlug: nextModelSlug,
            committedInstanceId: input.committedInstanceId,
            committedModelSlug: input.committedModelSlug,
            committedOptions: input.committedOptions,
            rememberedOptions: input.rememberedOptions,
          })
        : [];

  return {
    blocked: null,
    state: {
      ...input.state,
      tab: "model",
      stagedInstanceId: account.instanceId,
      stagedModelSlug: nextModelSlug,
      stagedOptions: nextOptions,
      confirmingActiveTurn: false,
    },
  };
}

export function selectWebModel(input: {
  readonly state: WebHierarchicalSelectorState;
  readonly account: WebSelectorAccountItem;
  readonly modelSlug: string;
  readonly committedInstanceId: ProviderInstanceId;
  readonly committedModelSlug: string;
  readonly committedOptions: ReadonlyArray<ProviderOptionSelection> | undefined;
  readonly rememberedOptions?:
    | ((
        instanceId: ProviderInstanceId,
        modelSlug: string,
      ) => ReadonlyArray<ProviderOptionSelection> | undefined)
    | undefined;
}): WebHierarchicalSelectorState {
  const modelItem = input.account.models.find((candidate) => candidate.slug === input.modelSlug);
  if (!modelItem || modelItem.isUnavailable || modelItem.disabledReason !== null) {
    return input.state;
  }
  const resolvedSlug = resolveSelectableModel(
    input.account.driverKind,
    modelItem.slug,
    input.account.models,
  );
  if (!resolvedSlug) return input.state;
  const nextOptions =
    resolvedSlug === input.state.stagedModelSlug
      ? input.state.stagedOptions
      : resolveOptionsForAccountModel({
          account: input.account,
          modelSlug: resolvedSlug,
          committedInstanceId: input.committedInstanceId,
          committedModelSlug: input.committedModelSlug,
          committedOptions: input.committedOptions,
          rememberedOptions: input.rememberedOptions,
        });
  const descriptors = getWebStagedDescriptors({
    account: input.account,
    modelSlug: resolvedSlug,
    stagedOptions: nextOptions,
  });
  const { thinkingSupported } = splitWebModelDescriptors(descriptors);
  return {
    ...input.state,
    tab: input.state.tab === "thinking" && !thinkingSupported ? "model" : input.state.tab,
    stagedModelSlug: resolvedSlug,
    stagedOptions: nextOptions,
    clearPromptUltrathink:
      resolvedSlug === input.state.stagedModelSlug ? input.state.clearPromptUltrathink : false,
    confirmingActiveTurn: false,
  };
}

export function updateWebStagedOption(input: {
  readonly state: WebHierarchicalSelectorState;
  readonly account: WebSelectorAccountItem | null;
  readonly id: string;
  readonly value: string | boolean;
  readonly promptUltrathink: PromptUltrathink;
}): {
  readonly state: WebHierarchicalSelectorState;
  readonly blockedByPromptUltrathink: boolean;
} {
  if (!input.account) return { state: input.state, blockedByPromptUltrathink: false };
  const descriptors = getWebStagedDescriptors({
    account: input.account,
    modelSlug: input.state.stagedModelSlug,
    stagedOptions: input.state.stagedOptions,
  });
  const descriptor = descriptors.find((candidate) => candidate.id === input.id);
  if (!descriptor) return { state: input.state, blockedByPromptUltrathink: false };

  const primarySelectDescriptor =
    descriptors.find(
      (candidate): candidate is Extract<ProviderOptionDescriptor, { type: "select" }> =>
        candidate.type === "select",
    ) ?? null;
  const effectivePromptUltrathink: PromptUltrathink = input.state.clearPromptUltrathink
    ? "none"
    : input.promptUltrathink;
  const ultrathinkPromptControlled =
    (primarySelectDescriptor?.promptInjectedValues?.length ?? 0) > 0 &&
    effectivePromptUltrathink !== "none";
  const ultrathinkInBodyText = ultrathinkPromptControlled && effectivePromptUltrathink === "body";

  if (descriptor.type === "select") {
    if (typeof input.value !== "string") {
      return { state: input.state, blockedByPromptUltrathink: false };
    }
    if (ultrathinkInBodyText && descriptor.id === primarySelectDescriptor?.id) {
      return { state: input.state, blockedByPromptUltrathink: true };
    }
    const change = getTraitSelectChange(
      {
        descriptors,
        primarySelectDescriptor,
        ultrathinkPromptControlled,
        ultrathinkInBodyText,
      },
      descriptor,
      ultrathinkPromptControlled ? "Ultrathink: task" : "",
      input.value,
    );
    if (!change) return { state: input.state, blockedByPromptUltrathink: false };
    return {
      blockedByPromptUltrathink: false,
      state: {
        ...input.state,
        stagedOptions: change.modelOptions ?? [],
        clearPromptUltrathink:
          input.state.clearPromptUltrathink ||
          (ultrathinkPromptControlled && descriptor.id === primarySelectDescriptor?.id),
        confirmingActiveTurn: false,
      },
    };
  }

  if (typeof input.value !== "boolean") {
    return { state: input.state, blockedByPromptUltrathink: false };
  }
  const nextOptions =
    buildProviderOptionSelectionsFromDescriptors(
      replaceDescriptorCurrentValue(descriptors, descriptor.id, input.value),
    ) ?? [];
  return {
    blockedByPromptUltrathink: false,
    state: {
      ...input.state,
      stagedOptions: nextOptions,
      confirmingActiveTurn: false,
    },
  };
}

function serializeWebOptions(options: ReadonlyArray<ProviderOptionSelection> | undefined): string {
  if (!options || options.length === 0) return "";
  return JSON.stringify([...options].toSorted((a, b) => a.id.localeCompare(b.id)));
}

export type WebSelectorCommitDecision =
  | { readonly kind: "unavailable" }
  | { readonly kind: "locked"; readonly lockKind: Exclude<WebSelectorLockKind, null> }
  | { readonly kind: "confirm-active-turn"; readonly nextState: WebHierarchicalSelectorState }
  | {
      readonly kind: "commit";
      readonly instanceId: ProviderInstanceId;
      readonly driverKind: ProviderDriverKind;
      readonly model: string;
      readonly options: ReadonlyArray<ProviderOptionSelection>;
      readonly clearPromptUltrathink: boolean;
    };

export function resolveWebSelectorCommit(input: {
  readonly state: WebHierarchicalSelectorState;
  readonly families: ReadonlyArray<WebSelectorProviderFamily>;
  readonly committedInstanceId: ProviderInstanceId;
  readonly committedModelSlug: string;
  readonly committedOptions: ReadonlyArray<ProviderOptionSelection> | undefined;
  readonly hasActiveTurn: boolean;
}): WebSelectorCommitDecision {
  const family = input.families.find(
    (candidate) => candidate.familyKey === input.state.stagedFamilyKey,
  );
  const account = family?.accounts.find(
    (candidate) => candidate.instanceId === input.state.stagedInstanceId,
  );
  if (!account) return { kind: "unavailable" };
  if (account.isLocked && account.lockKind !== null) {
    return { kind: "locked", lockKind: account.lockKind };
  }
  const modelItem = account.models.find(
    (candidate) => candidate.slug === input.state.stagedModelSlug,
  );
  if (!modelItem || modelItem.isUnavailable || modelItem.disabledReason !== null) {
    return { kind: "unavailable" };
  }

  const normalizedCommittedOptions = resolveOptionsForAccountModel({
    account,
    modelSlug: input.committedModelSlug,
    committedInstanceId: input.committedInstanceId,
    committedModelSlug: input.committedModelSlug,
    committedOptions: input.committedOptions,
  });
  const changed =
    account.instanceId !== input.committedInstanceId ||
    modelItem.slug !== input.committedModelSlug ||
    input.state.clearPromptUltrathink ||
    serializeWebOptions(input.state.stagedOptions) !==
      serializeWebOptions(normalizedCommittedOptions);

  if (input.hasActiveTurn && changed && !input.state.confirmingActiveTurn) {
    return {
      kind: "confirm-active-turn",
      nextState: {
        ...input.state,
        confirmingActiveTurn: true,
      },
    };
  }

  return {
    kind: "commit",
    instanceId: account.instanceId,
    driverKind: account.driverKind,
    model: modelItem.slug,
    options: input.state.stagedOptions,
    clearPromptUltrathink: input.state.clearPromptUltrathink,
  };
}

export function filterWebAccountModels(input: {
  readonly account: WebSelectorAccountItem | null;
  readonly providerLabel: string;
  readonly searchQuery: string;
  readonly favoriteKeys: ReadonlySet<string>;
  readonly favoritesOnly: boolean;
  readonly showLegacy: boolean;
  readonly stagedModelSlug: string;
}): ReadonlyArray<WebSelectorModelItem> {
  if (!input.account) return [];
  const trimmed = input.searchQuery.trim();
  const base = input.account.models.filter((model) => {
    const isFav = input.favoriteKeys.has(providerModelKey(model.instanceId, model.slug));
    if (input.favoritesOnly && !isFav) return false;
    if (
      !input.showLegacy &&
      !input.favoritesOnly &&
      trimmed.length === 0 &&
      model.isLegacy &&
      !isFav &&
      model.slug !== input.stagedModelSlug
    ) {
      return false;
    }
    return true;
  });

  if (trimmed.length > 0) {
    return rankModelPickerSearch(base, trimmed, (model) => ({
      name: model.name,
      slug: model.slug,
      ...(model.shortName ? { shortName: model.shortName } : {}),
      ...(model.subProvider ? { subProvider: model.subProvider } : {}),
      driverKind: model.driverKind,
      providerDisplayName: input.providerLabel,
      isFavorite: input.favoriteKeys.has(providerModelKey(model.instanceId, model.slug)),
    }));
  }

  return sortProviderModelItems(base, {
    favoriteModelKeys: input.favoriteKeys,
    groupFavorites: !input.favoritesOnly,
    instanceOrder: [],
  });
}

export function readWebSelectCurrentValue(input: {
  readonly descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>;
  readonly primarySelectId: string | null;
  readonly ultrathinkControlled: boolean;
  readonly stagedSelection: ModelSelection | null;
  readonly reportedSelection: ModelSelection | null | undefined;
}): string {
  if (input.ultrathinkControlled && input.descriptor.id === input.primarySelectId) {
    return "ultrathink";
  }
  return (
    getDescriptorStringValue(input.descriptor, input.stagedSelection, input.reportedSelection) ?? ""
  );
}

export { selectableProviderOptionChoices };
