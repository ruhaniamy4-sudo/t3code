import {
  type EnvironmentId,
  type ModelSelection,
  type ProviderDriverKind,
  type ProviderInstanceId,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
  type RuntimeMode,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages } from "gt-react";
import {
  BoxIcon,
  BrainIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  InfoIcon,
  PlusIcon,
  SearchIcon,
  StarIcon,
  UserIcon,
  XIcon,
} from "lucide-react";
import { memo, useLayoutEffect, useState, type RefObject } from "react";

import {
  useEnvironmentModelPreferences,
  useToggleEnvironmentModelFavorite,
} from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { providerModelKey } from "../../modelOrdering";
import { registerModelPickerContent } from "../../modelPickerVisibility";
import { isProviderInstancePickerReady, type ProviderInstanceEntry } from "../../providerInstances";
import { InlineButton } from "../ui/button";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { ChatGptSharingControl } from "./ChatGptSharingControl";
import type { RuntimeModeOption } from "./ComposerFooterControls";
import {
  buildWebProviderFamilies,
  createInitialWebSelectorState,
  filterWebAccountModels,
  getWebStagedDescriptors,
  goBackToWebProviderList,
  readWebSelectCurrentValue,
  resolveWebSelectorCommit,
  selectableProviderOptionChoices,
  selectWebAccount,
  selectWebDetailTab,
  selectWebModel,
  selectWebProviderFamily,
  splitWebModelDescriptors,
  updateWebStagedOption,
  type WebSelectorAccountItem,
  type WebSelectorDetailTab,
  type WebSelectorEntryMode,
  type WebSelectorLockKind,
  type WebSelectorModelItem,
  type WebSelectorProviderFamily,
} from "./hierarchicalModelSelector.logic";
import { getDisplayModelName, type ModelEsque } from "./providerIconUtils";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { getProviderStatusMessage, hasProviderSetup } from "./ProviderStatusBanner";
import { ULTRATHINK_IN_BODY_NOTE, type PromptUltrathink } from "./TraitsPicker";
import { useProviderWorkspaceSnapshotRefresh } from "./useProviderWorkspaceSnapshotRefresh";

export type WebHierarchicalCommitPayload = {
  readonly instanceId: ProviderInstanceId;
  readonly driverKind: ProviderDriverKind;
  readonly model: string;
  readonly options: ReadonlyArray<ProviderOptionSelection>;
  readonly clearPromptUltrathink: boolean;
  readonly runtimeMode?: RuntimeMode | undefined;
};

export interface HierarchicalModelSelectorPopoverProps {
  readonly entryMode: WebSelectorEntryMode;
  readonly environmentId: EnvironmentId | null;
  readonly workspaceCwd?: string | null;
  readonly activeInstanceId: ProviderInstanceId;
  readonly model: string;
  readonly activeModelOptions?: ReadonlyArray<ProviderOptionSelection> | undefined;
  readonly reportedModelSelection?: ModelSelection | null | undefined;
  readonly promptUltrathink?: PromptUltrathink | undefined;
  readonly lockedProvider: ProviderDriverKind | null;
  readonly lockedContinuationGroupKey?: string | null;
  readonly hasActiveTurn?: boolean | undefined;
  readonly instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  readonly rememberedOptions?:
    | ((
        instanceId: ProviderInstanceId,
        modelSlug: string,
      ) => ReadonlyArray<ProviderOptionSelection> | undefined)
    | undefined;
  readonly runtimeMode?: RuntimeMode | undefined;
  readonly runtimeModeOptions?: ReadonlyArray<RuntimeModeOption> | undefined;
  readonly searchInputRef?: RefObject<HTMLInputElement | null> | undefined;
  readonly getModelDisabledReason?:
    | ((instanceId: ProviderInstanceId, model: string) => string | null)
    | undefined;
  readonly onOpenProviderSetup?: ((instanceId: ProviderInstanceId) => void) | undefined;
  readonly onAddProvider?: (() => void) | undefined;
  readonly onCommit: (payload: WebHierarchicalCommitPayload) => void;
  readonly onRequestClose: () => void;
}

function webLockDescription(
  kind: WebSelectorLockKind,
  gt: ReturnType<typeof useGT>,
): string | null {
  if (kind === "active-turn") {
    return gt`Locked while turn is running`;
  }
  if (kind === "session-locked") {
    return gt`Start a new thread to switch providers`;
  }
  return null;
}

function WebRadioDot(props: { readonly selected: boolean; readonly disabled?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors motion-reduce:transition-none",
        props.selected ? "border-primary bg-primary" : "border-muted-foreground/50 bg-transparent",
        props.disabled && "opacity-45",
      )}
    >
      {props.selected ? <span className="size-1.5 rounded-full bg-primary-foreground" /> : null}
    </span>
  );
}

function WebDefaultPill() {
  return (
    <span className="shrink-0 rounded-full border border-primary/40 bg-primary/15 px-2 py-0.5 text-3xs font-semibold text-primary">
      <T context="badge on the default model">Default</T>
    </span>
  );
}

function WebProviderFamilyCard(props: {
  readonly family: WebSelectorProviderFamily;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const gt = useGT();
  const countsText = gt`${plural(
    { accountCount: props.family.accountCount },
    {
      one: part`${{ accountCount: props.family.accountCount }} account`,
      other: part`${{ accountCount: props.family.accountCount }} accounts`,
    },
  )} · ${plural(
    { modelCount: props.family.modelCount },
    {
      one: part`${{ modelCount: props.family.modelCount }} model`,
      other: part`${{ modelCount: props.family.modelCount }} models`,
    },
  )}`;
  const lockedText = props.family.isLocked ? webLockDescription(props.family.lockKind, gt) : null;

  return (
    <button
      type="button"
      onClick={props.onSelect}
      aria-label={[props.family.label, countsText, lockedText].filter(Boolean).join(", ")}
      aria-disabled={props.family.isLocked || undefined}
      data-provider-family={props.family.familyKey}
      className={cn(
        "flex w-full cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-left outline-none transition-colors motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        props.selected
          ? "border-primary bg-primary/10"
          : "border-border/80 bg-muted/30 hover:bg-muted/55",
        props.family.isLocked && "cursor-not-allowed opacity-55",
      )}
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-background/80">
        <ProviderInstanceIcon
          driverKind={props.family.driverKind}
          displayName={props.family.label}
          accentColor={props.family.accentColor}
          acpRegistryAgentId={props.family.acpRegistryAgentId}
          acpRegistryIconUrl={props.family.acpRegistryIconUrl}
          className="size-5"
          iconClassName="size-5"
        />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-semibold text-foreground">{props.family.label}</span>
        <span className="truncate text-xs text-muted-foreground">
          {lockedText ? `${countsText} · ${lockedText}` : countsText}
        </span>
      </span>
      {props.selected ? (
        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <CheckIcon className="size-3 stroke-2" aria-hidden="true" />
        </span>
      ) : null}
      <ChevronRightIcon
        aria-hidden="true"
        className={cn("size-4 shrink-0", props.selected ? "text-primary" : "text-muted-foreground")}
      />
    </button>
  );
}

function WebDetailPillTabs(props: {
  readonly activeTab: WebSelectorDetailTab;
  readonly thinkingSupported: boolean;
  readonly onSelectTab: (tab: WebSelectorDetailTab) => void;
}) {
  const gt = useGT();
  const tabs: ReadonlyArray<{
    readonly id: WebSelectorDetailTab;
    readonly label: string;
    readonly Icon: typeof UserIcon;
    readonly disabled?: boolean;
  }> = [
    { id: "account", label: gt`Account`, Icon: UserIcon },
    { id: "model", label: gt`Model`, Icon: BoxIcon },
    { id: "thinking", label: gt`Thinking`, Icon: BrainIcon, disabled: !props.thinkingSupported },
  ];

  return (
    <div
      role="tablist"
      aria-label={gt`Model selector steps`}
      className="flex items-center gap-1.5 px-3 pb-2 pt-1"
    >
      {tabs.map((tab) => {
        const active = props.activeTab === tab.id;
        const Icon = tab.Icon;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={tab.disabled}
            onClick={() => props.onSelectTab(tab.id)}
            className={cn(
              "flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full border px-2.5 text-xs font-medium outline-none transition-colors motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              active
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border/80 bg-muted/30 text-muted-foreground hover:bg-muted/55 hover:text-foreground",
              tab.disabled &&
                "cursor-not-allowed opacity-40 hover:bg-muted/30 hover:text-muted-foreground",
            )}
          >
            <Icon aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="truncate">{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function WebAccountRow(props: {
  readonly account: WebSelectorAccountItem;
  readonly selected: boolean;
  readonly isLast: boolean;
  readonly onSelect: () => void;
}) {
  const gt = useGT();
  const lockedText = props.account.isLocked ? webLockDescription(props.account.lockKind, gt) : null;
  const modelsCountText = gt`${plural(
    { count: props.account.selectableModelCount },
    {
      one: part`${{ count: props.account.selectableModelCount }} model`,
      other: part`${{ count: props.account.selectableModelCount }} models`,
    },
  )}`;
  const subtitleText = [props.account.subtitle, modelsCountText, lockedText]
    .filter(Boolean)
    .join(" · ");

  return (
    <button
      type="button"
      role="radio"
      aria-checked={props.selected}
      disabled={props.account.isLocked}
      onClick={props.onSelect}
      className={cn(
        "flex w-full cursor-pointer items-center gap-2.5 px-3 py-2.5 text-left outline-none transition-colors motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        props.selected ? "bg-primary/10" : "hover:bg-muted/45",
        !props.isLast && "border-b border-border/60",
        props.account.isLocked && "cursor-not-allowed opacity-50",
      )}
    >
      <WebRadioDot selected={props.selected} disabled={props.account.isLocked} />
      <ProviderInstanceIcon
        driverKind={props.account.driverKind}
        displayName={props.account.label}
        accentColor={props.account.accentColor}
        acpRegistryAgentId={props.account.acpRegistryAgentId}
        acpRegistryIconUrl={props.account.acpRegistryIconUrl}
        showBadge={props.account.showBadge}
        className="size-4 shrink-0"
        iconClassName="size-4"
        indicatorBackground="var(--popover)"
        badgeClassName="right-[-0.125rem] bottom-[-0.125rem] h-3 min-w-3 px-0.5 text-5xs"
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium text-foreground">{props.account.label}</span>
        {subtitleText ? (
          <span className="truncate text-xs text-muted-foreground">{subtitleText}</span>
        ) : null}
      </span>
    </button>
  );
}

function WebModelRow(props: {
  readonly item: WebSelectorModelItem;
  readonly selected: boolean;
  readonly isFavorite: boolean;
  readonly isLast: boolean;
  readonly onSelect: () => void;
  readonly onToggleFavorite: () => void;
}) {
  const gt = useGT();
  const disabled = props.item.isUnavailable || props.item.disabledReason !== null;
  const displayName = getDisplayModelName({
    slug: props.item.slug,
    name: props.item.name,
    subProvider: props.item.subProvider,
  });

  return (
    <div
      className={cn(
        "flex items-center pl-3 pr-1.5 transition-colors motion-reduce:transition-none",
        props.selected ? "bg-primary/10" : "hover:bg-muted/45",
        !props.isLast && "border-b border-border/60",
      )}
    >
      <button
        type="button"
        role="radio"
        aria-checked={props.selected}
        disabled={disabled}
        onClick={props.onSelect}
        className={cn(
          "flex min-h-10 min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          disabled && "cursor-not-allowed opacity-50",
        )}
      >
        <WebRadioDot selected={props.selected} disabled={disabled} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="min-w-0 truncate text-sm font-medium text-foreground">
              {displayName}
            </span>
            {props.item.isDefault ? <WebDefaultPill /> : null}
            {props.item.badge === "new" ? (
              <span className="shrink-0 rounded border border-update/35 bg-update/15 px-1 py-px text-3xs font-bold uppercase leading-none text-update-foreground">
                <T context="badge on a newly added model">New</T>
              </span>
            ) : null}
            {props.item.capabilityTags.includes("thinking") ? (
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-3xs font-medium text-muted-foreground">
                <T context="model capability badge">Thinking</T>
              </span>
            ) : null}
            {props.item.capabilityTags.includes("fast") ? (
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-3xs font-medium text-muted-foreground">
                <T context="model capability badge">Fast</T>
              </span>
            ) : null}
            {props.item.isLegacy ? (
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-3xs font-medium text-muted-foreground">
                <T context="badge on an older model">Legacy</T>
              </span>
            ) : null}
            {props.item.isUnavailable ? (
              <span className="shrink-0 text-xs text-destructive">
                <T context="badge on a model that cannot be selected">Unavailable</T>
              </span>
            ) : null}
          </span>
          {props.item.subProvider ? (
            <span className="truncate text-xs text-muted-foreground">{props.item.subProvider}</span>
          ) : null}
        </span>
      </button>
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          props.onToggleFavorite();
        }}
        disabled={disabled}
        aria-label={props.isFavorite ? gt`Remove from favorites` : gt`Add to favorites`}
        className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-not-allowed disabled:opacity-40"
      >
        <StarIcon
          aria-hidden="true"
          className={cn("size-3.5", props.isFavorite && "fill-current text-warning")}
        />
      </button>
    </div>
  );
}

function WebThinkingDescriptorCard(props: {
  readonly descriptor: ProviderOptionDescriptor;
  readonly primarySelectId: string | null;
  readonly ultrathinkControlled: boolean;
  readonly ultrathinkInBody: boolean;
  readonly stagedSelection: ModelSelection | null;
  readonly reportedSelection: ModelSelection | null | undefined;
  readonly onChange: (id: string, value: string | boolean) => void;
}) {
  const messages = useMessages();
  if (props.descriptor.type === "boolean") {
    return (
      <div
        role="radiogroup"
        aria-label={props.descriptor.label}
        className="overflow-hidden rounded-xl border border-border/80 bg-muted/25"
      >
        {([true, false] as const).map((value, index) => {
          const selected = (props.descriptor.currentValue === true) === value;
          return (
            <button
              key={String(value)}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => props.onChange(props.descriptor.id, value)}
              className={cn(
                "flex min-h-10 w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                selected ? "bg-primary/10 text-foreground" : "text-foreground hover:bg-muted/45",
                index === 0 && "border-b border-border/60",
              )}
            >
              <WebRadioDot selected={selected} />
              <span>
                {value ? <T context="toggle state">On</T> : <T context="toggle state">Off</T>}
              </span>
            </button>
          );
        })}
      </div>
    );
  }

  const isPrimary = props.descriptor.id === props.primarySelectId;
  const currentValue = readWebSelectCurrentValue({
    descriptor: props.descriptor,
    primarySelectId: props.primarySelectId,
    ultrathinkControlled: props.ultrathinkControlled,
    stagedSelection: props.stagedSelection,
    reportedSelection: props.reportedSelection,
  });
  const choices = selectableProviderOptionChoices(props.descriptor);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="px-1 text-xs font-medium text-muted-foreground">{props.descriptor.label}</div>
      {isPrimary && props.ultrathinkInBody ? (
        <div className="px-1 text-xs text-muted-foreground">
          {messages(ULTRATHINK_IN_BODY_NOTE)}
        </div>
      ) : null}
      <div
        role="radiogroup"
        aria-label={props.descriptor.label}
        className="overflow-hidden rounded-xl border border-border/80 bg-muted/25"
      >
        {choices.map((choice, index) => {
          const selected = choice.id === currentValue;
          const disabled = isPrimary && props.ultrathinkInBody;
          return (
            <button
              key={choice.id}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => props.onChange(props.descriptor.id, choice.id)}
              className={cn(
                "flex min-h-10 w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                selected ? "bg-primary/10" : "hover:bg-muted/45",
                index < choices.length - 1 && "border-b border-border/60",
                disabled && "cursor-not-allowed opacity-50",
              )}
            >
              <WebRadioDot selected={selected} disabled={disabled} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-medium text-foreground">
                    {choice.label}
                  </span>
                  {choice.isDefault ? <WebDefaultPill /> : null}
                </span>
                {choice.description ? (
                  <span className="text-xs text-muted-foreground">{choice.description}</span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export const HierarchicalModelSelectorPopover = memo(function HierarchicalModelSelectorPopover({
  searchInputRef,
  ...props
}: HierarchicalModelSelectorPopoverProps) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes this picker's mount to global keydown handlers
  useLayoutEffect(() => registerModelPickerContent(), []);

  const families = buildWebProviderFamilies({
    instanceEntries: props.instanceEntries,
    modelOptionsByInstance: props.modelOptionsByInstance,
    activeInstanceId: props.activeInstanceId,
    activeModel: props.model,
    lockedProvider: props.lockedProvider,
    lockedContinuationGroupKey: props.lockedContinuationGroupKey,
    hasActiveTurn: props.hasActiveTurn,
    getModelDisabledReason: props.getModelDisabledReason,
  });

  const [state, setState] = useState(() =>
    createInitialWebSelectorState({
      entryMode: props.entryMode,
      families,
      activeInstanceId: props.activeInstanceId,
      activeModel: props.model,
      activeModelOptions: props.activeModelOptions,
      rememberedOptions: props.rememberedOptions,
    }),
  );
  const [stagedRuntimeMode, setStagedRuntimeMode] = useState<RuntimeMode | undefined>(
    props.runtimeMode,
  );
  const [searchExpanded, setSearchExpanded] = useState(false);

  const activeFamily =
    families.find((family) => family.familyKey === state.stagedFamilyKey) ?? families[0] ?? null;
  const activeAccount =
    activeFamily?.accounts.find((account) => account.instanceId === state.stagedInstanceId) ??
    activeFamily?.accounts[0] ??
    null;
  const activeEntry =
    props.instanceEntries.find((entry) => entry.instanceId === activeAccount?.instanceId) ?? null;

  useProviderWorkspaceSnapshotRefresh({
    environmentId: props.environmentId,
    gitCwd: props.workspaceCwd ?? null,
    instanceId: activeAccount?.instanceId,
  });

  const { favorites } = useEnvironmentModelPreferences(props.environmentId);
  const toggleFavorite = useToggleEnvironmentModelFavorite(props.environmentId);
  const favoritesSet = new Set(favorites.map((fav) => providerModelKey(fav.provider, fav.model)));

  const stagedModel =
    activeAccount?.models.find((candidate) => candidate.slug === state.stagedModelSlug) ??
    activeAccount?.models[0] ??
    null;
  const stagedDescriptors = getWebStagedDescriptors({
    account: activeAccount,
    modelSlug: stagedModel?.slug ?? state.stagedModelSlug,
    stagedOptions: state.stagedOptions,
  });
  const { thinkingDescriptors, otherDescriptors, thinkingSupported } =
    splitWebModelDescriptors(stagedDescriptors);

  const primarySelectDescriptor =
    stagedDescriptors.find(
      (candidate): candidate is Extract<ProviderOptionDescriptor, { type: "select" }> =>
        candidate.type === "select",
    ) ?? null;
  const effectivePromptUltrathink: PromptUltrathink = state.clearPromptUltrathink
    ? "none"
    : (props.promptUltrathink ?? "none");
  const ultrathinkPromptControlled =
    (primarySelectDescriptor?.promptInjectedValues?.length ?? 0) > 0 &&
    effectivePromptUltrathink !== "none";
  const ultrathinkInBodyText = ultrathinkPromptControlled && effectivePromptUltrathink === "body";

  const stagedSelection: ModelSelection | null =
    activeAccount && stagedModel
      ? {
          instanceId: activeAccount.instanceId,
          model: stagedModel.slug,
          options: state.stagedOptions,
        }
      : null;

  const visibleModels = filterWebAccountModels({
    account: activeAccount,
    providerLabel: activeFamily?.label ?? "",
    searchQuery: state.searchQuery,
    favoriteKeys: favoritesSet,
    favoritesOnly: state.favoritesOnly,
    showLegacy: state.showLegacy,
    stagedModelSlug: stagedModel?.slug ?? state.stagedModelSlug,
  });
  const hasLegacyModels = activeAccount?.models.some((model) => model.isLegacy) ?? false;
  const hasFavoritesInAccount =
    activeAccount?.models.some((model) =>
      favoritesSet.has(providerModelKey(model.instanceId, model.slug)),
    ) ?? false;

  const setupEntries = props.onOpenProviderSetup
    ? props.instanceEntries.filter(
        (entry) =>
          entry.enabled &&
          entry.status !== "disabled" &&
          hasProviderSetup(entry.snapshot) &&
          (!isProviderInstancePickerReady(entry) ||
            !entry.installed ||
            entry.snapshot.auth.status === "unauthenticated"),
      )
    : [];

  const handleSelectFamily = (family: WebSelectorProviderFamily) => {
    const result = selectWebProviderFamily({
      state,
      families,
      familyKey: family.familyKey,
      committedInstanceId: props.activeInstanceId,
      committedModelSlug: props.model,
      committedOptions: props.activeModelOptions,
      rememberedOptions: props.rememberedOptions,
    });
    if (result.blocked !== null) {
      toastManager.add({
        type: "warning",
        title: gt`Provider locked`,
        description:
          webLockDescription(result.blocked, gt) ?? gt`Start a new thread to switch providers.`,
      });
      return;
    }
    setState(result.state);
  };

  const handleSelectAccount = (account: WebSelectorAccountItem) => {
    const result = selectWebAccount({
      state,
      families,
      instanceId: account.instanceId,
      committedInstanceId: props.activeInstanceId,
      committedModelSlug: props.model,
      committedOptions: props.activeModelOptions,
      rememberedOptions: props.rememberedOptions,
    });
    if (result.blocked !== null) {
      toastManager.add({
        type: "warning",
        title: gt`Account locked`,
        description:
          webLockDescription(result.blocked, gt) ?? gt`Start a new thread to switch accounts.`,
      });
      return;
    }
    setState(result.state);
  };

  const handleSelectModel = (item: WebSelectorModelItem) => {
    if (!activeAccount) return;
    setState((current) =>
      selectWebModel({
        state: current,
        account: activeAccount,
        modelSlug: item.slug,
        committedInstanceId: props.activeInstanceId,
        committedModelSlug: props.model,
        committedOptions: props.activeModelOptions,
        rememberedOptions: props.rememberedOptions,
      }),
    );
  };

  const handleOptionChange = (id: string, value: string | boolean) => {
    const result = updateWebStagedOption({
      state,
      account: activeAccount,
      id,
      value,
      promptUltrathink: props.promptUltrathink ?? "none",
    });
    if (result.blockedByPromptUltrathink) {
      toastManager.add({
        type: "warning",
        title: gt`Reasoning controlled by prompt`,
        description: messages(ULTRATHINK_IN_BODY_NOTE),
      });
      return;
    }
    setState(result.state);
  };

  const handlePressCommit = () => {
    const decision = resolveWebSelectorCommit({
      state,
      families,
      committedInstanceId: props.activeInstanceId,
      committedModelSlug: props.model,
      committedOptions: props.activeModelOptions,
      hasActiveTurn: props.hasActiveTurn === true,
    });
    if (decision.kind === "unavailable") {
      toastManager.add({
        type: "warning",
        title: gt`Model unavailable`,
        description: gt`Select an available connected model.`,
      });
      return;
    }
    if (decision.kind === "locked") {
      toastManager.add({
        type: "warning",
        title: gt`Selection locked`,
        description:
          webLockDescription(decision.lockKind, gt) ?? gt`Start a new thread to switch providers.`,
      });
      return;
    }
    if (decision.kind === "confirm-active-turn") {
      setState(decision.nextState);
      return;
    }
    props.onCommit({
      instanceId: decision.instanceId,
      driverKind: decision.driverKind,
      model: decision.model,
      options: decision.options,
      clearPromptUltrathink: decision.clearPromptUltrathink,
      ...(stagedRuntimeMode !== undefined ? { runtimeMode: stagedRuntimeMode } : {}),
    });
    props.onRequestClose();
  };

  const ctaModelLabel = stagedModel ? stagedModel.name : gt`Choose model`;
  const ctaDisabled =
    stagedModel === null ||
    stagedModel.isUnavailable ||
    stagedModel.disabledReason !== null ||
    activeAccount?.isLocked === true;

  return (
    <div
      data-model-picker-content="true"
      data-testid="web-hierarchical-model-selector"
      data-step={state.step}
      className="flex w-[22.5rem] max-w-[calc(100vw-1.5rem)] max-h-[min(31rem,var(--available-height,72vh))] flex-col overflow-hidden bg-popover text-popover-foreground"
    >
      {state.step === "providers" ? (
        <>
          <div className="flex shrink-0 items-center justify-between border-b border-border/60 px-3.5 py-2.5">
            <span className="text-sm font-semibold text-foreground">
              <T>Select Provider</T>
            </span>
            <div className="flex items-center gap-1">
              {props.onAddProvider ? (
                <button
                  type="button"
                  onClick={() => {
                    props.onRequestClose();
                    props.onAddProvider?.();
                  }}
                  aria-label={gt`Add provider`}
                  className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <PlusIcon aria-hidden="true" className="size-4" />
                </button>
              ) : null}
              <button
                type="button"
                onClick={props.onRequestClose}
                aria-label={gt`Close model selector`}
                className="flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <XIcon aria-hidden="true" className="size-4" />
              </button>
            </div>
          </div>

          <div
            data-model-picker-effort
            className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain p-3"
          >
            {families.length === 0 ? (
              <div className="rounded-xl border border-border/70 bg-muted/25 px-4 py-6 text-center text-xs text-muted-foreground">
                <T>No connected providers available.</T>
                <div className="mt-2">
                  <InlineButton
                    onClick={() => {
                      props.onRequestClose();
                      void navigate({ to: "/settings/providers" });
                    }}
                  >
                    <T>Provider settings</T>
                  </InlineButton>
                </div>
              </div>
            ) : (
              families.map((family) => (
                <WebProviderFamilyCard
                  key={family.familyKey}
                  family={family}
                  selected={family.familyKey === activeFamily?.familyKey}
                  onSelect={() => handleSelectFamily(family)}
                />
              ))
            )}

            {setupEntries.length > 0 ? (
              <div className="mt-1 rounded-xl border border-border/60 bg-muted/20 p-2.5">
                {setupEntries.map((entry) => (
                  <div key={entry.instanceId} className="py-1 text-xs">
                    <p className="line-clamp-2 text-muted-foreground">
                      {getProviderStatusMessage(entry.snapshot, messages)}
                    </p>
                    <InlineButton
                      className="mt-1"
                      onClick={() => {
                        props.onRequestClose();
                        props.onOpenProviderSetup?.(entry.instanceId);
                      }}
                    >
                      {gt`Set up ${{ provider: entry.displayName }}`}
                    </InlineButton>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </>
      ) : (
        <>
          <div className="flex shrink-0 items-center gap-1.5 px-2.5 pb-1.5 pt-2.5">
            <button
              type="button"
              onClick={() => setState(goBackToWebProviderList)}
              aria-label={gt`Back to providers`}
              className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <ChevronLeftIcon aria-hidden="true" className="size-4" />
            </button>
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {activeFamily ? (
                <ProviderInstanceIcon
                  driverKind={activeFamily.driverKind}
                  displayName={activeFamily.label}
                  accentColor={activeFamily.accentColor}
                  acpRegistryAgentId={activeFamily.acpRegistryAgentId}
                  acpRegistryIconUrl={activeFamily.acpRegistryIconUrl}
                  className="size-4 shrink-0"
                  iconClassName="size-4"
                />
              ) : null}
              <span className="truncate text-sm font-semibold text-foreground">
                {activeFamily?.label ?? gt`Choose model`}
              </span>
            </div>
            {state.tab === "model" && (activeAccount?.models.length ?? 0) > 3 ? (
              <button
                type="button"
                onClick={() => setSearchExpanded((open) => !open)}
                aria-label={gt`Search models`}
                className={cn(
                  "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  searchExpanded || state.searchQuery.length > 0
                    ? "text-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <SearchIcon aria-hidden="true" className="size-3.5" />
              </button>
            ) : null}
            <button
              type="button"
              onClick={props.onRequestClose}
              aria-label={gt`Close model selector`}
              className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <XIcon aria-hidden="true" className="size-4" />
            </button>
          </div>

          <WebDetailPillTabs
            activeTab={state.tab}
            thinkingSupported={thinkingSupported}
            onSelectTab={(tab) =>
              setState((current) => selectWebDetailTab(current, tab, thinkingSupported))
            }
          />

          {props.hasActiveTurn ? (
            <div className="mx-3 mb-2 flex shrink-0 items-center gap-2 rounded-lg border border-primary/35 bg-primary/10 px-2.5 py-1.5 text-xs text-primary">
              <InfoIcon aria-hidden="true" className="size-3.5 shrink-0" />
              <span>
                <T>Turn in progress · Model changes apply to the next turn.</T>
              </span>
            </div>
          ) : null}

          <div
            data-model-picker-effort
            className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3 pb-3 pt-1"
          >
            {state.tab === "account" ? (
              <div className="flex flex-col gap-1.5">
                <div className="px-1 text-xs font-medium text-muted-foreground">
                  <T>Connected Accounts</T>
                </div>
                <div
                  role="radiogroup"
                  aria-label={gt`Connected accounts`}
                  className="overflow-hidden rounded-xl border border-border/80 bg-muted/25"
                >
                  {(activeFamily?.accounts ?? []).map((account, index, list) => (
                    <WebAccountRow
                      key={account.instanceId}
                      account={account}
                      selected={account.instanceId === activeAccount?.instanceId}
                      isLast={index === list.length - 1}
                      onSelect={() => handleSelectAccount(account)}
                    />
                  ))}
                </div>
              </div>
            ) : null}

            {state.tab === "model" ? (
              <>
                {activeAccount ? (
                  <div className="flex flex-col gap-1">
                    <div className="px-1 text-xs font-medium text-muted-foreground">
                      <T>Account</T>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setState((current) =>
                          selectWebDetailTab(current, "account", thinkingSupported),
                        )
                      }
                      aria-label={gt`Account: ${{ account: activeAccount.label }}`}
                      className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl border border-border/80 bg-muted/25 px-3 py-2 text-left outline-none hover:bg-muted/45 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    >
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-background/80 text-muted-foreground">
                        <UserIcon aria-hidden="true" className="size-3.5" />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-sm font-medium text-foreground">
                          {activeAccount.label}
                        </span>
                        {activeAccount.subtitle ? (
                          <span className="truncate text-xs text-muted-foreground">
                            {activeAccount.subtitle}
                          </span>
                        ) : null}
                      </span>
                      <ChevronDownIcon
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                    </button>
                  </div>
                ) : null}

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-xs font-medium text-muted-foreground">
                      <T>Model</T>
                    </span>
                    <div className="flex items-center gap-1.5">
                      {hasFavoritesInAccount ? (
                        <button
                          type="button"
                          aria-pressed={state.favoritesOnly}
                          onClick={() =>
                            setState((current) => ({
                              ...current,
                              favoritesOnly: !current.favoritesOnly,
                            }))
                          }
                          className={cn(
                            "flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-2xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                            state.favoritesOnly
                              ? "border-primary bg-primary/15 text-primary"
                              : "border-border/80 bg-muted/25 text-muted-foreground hover:text-foreground",
                          )}
                        >
                          <StarIcon
                            aria-hidden="true"
                            className={cn(
                              "size-2.5",
                              state.favoritesOnly && "fill-current text-warning",
                            )}
                          />
                          <T>Favorites</T>
                        </button>
                      ) : null}
                      {hasLegacyModels ? (
                        <button
                          type="button"
                          aria-pressed={state.showLegacy}
                          onClick={() =>
                            setState((current) => ({
                              ...current,
                              showLegacy: !current.showLegacy,
                            }))
                          }
                          className={cn(
                            "cursor-pointer rounded-full border px-2 py-0.5 text-2xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                            state.showLegacy
                              ? "border-primary bg-primary/15 text-primary"
                              : "border-border/80 bg-muted/25 text-muted-foreground hover:text-foreground",
                          )}
                        >
                          <T>Legacy</T>
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {searchExpanded || state.searchQuery.length > 0 ? (
                    <div className="flex items-center gap-2 rounded-lg border border-border/80 bg-background/80 px-2.5 py-1.5">
                      <SearchIcon
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                      <input
                        ref={searchInputRef}
                        type="search"
                        value={state.searchQuery}
                        onChange={(event) => {
                          const nextQuery = event.target.value;
                          setState((current) => ({ ...current, searchQuery: nextQuery }));
                        }}
                        placeholder={gt`Search models...`}
                        aria-label={gt`Search models...`}
                        className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
                      />
                    </div>
                  ) : null}

                  {visibleModels.length === 0 ? (
                    <div className="rounded-xl border border-border/70 bg-muted/25 px-4 py-6 text-center text-xs text-muted-foreground">
                      {state.favoritesOnly ? (
                        <T>No favorite models for this account</T>
                      ) : state.searchQuery.trim().length > 0 ? (
                        <T>No matching models</T>
                      ) : (
                        <T>No available models</T>
                      )}
                    </div>
                  ) : (
                    <div
                      role="radiogroup"
                      aria-label={gt`Models`}
                      className="overflow-hidden rounded-xl border border-border/80 bg-muted/25"
                    >
                      {visibleModels.map((item, index) => (
                        <WebModelRow
                          key={`${item.instanceId}:${item.slug}`}
                          item={item}
                          selected={item.slug === stagedModel?.slug}
                          isFavorite={favoritesSet.has(
                            providerModelKey(item.instanceId, item.slug),
                          )}
                          isLast={index === visibleModels.length - 1}
                          onSelect={() => handleSelectModel(item)}
                          onToggleFavorite={() => toggleFavorite(item.instanceId, item.slug)}
                        />
                      ))}
                    </div>
                  )}
                </div>

                <ChatGptSharingControl provider={activeEntry?.snapshot ?? null} />
              </>
            ) : null}

            {state.tab === "thinking" ? (
              <>
                {thinkingDescriptors.length === 0 ? (
                  <div className="rounded-xl border border-border/70 bg-muted/25 px-4 py-6 text-center text-xs text-muted-foreground">
                    <T>This model does not expose configurable thinking options.</T>
                  </div>
                ) : (
                  thinkingDescriptors.map((descriptor) => (
                    <WebThinkingDescriptorCard
                      key={descriptor.id}
                      descriptor={descriptor}
                      primarySelectId={primarySelectDescriptor?.id ?? null}
                      ultrathinkControlled={ultrathinkPromptControlled}
                      ultrathinkInBody={ultrathinkInBodyText}
                      stagedSelection={stagedSelection}
                      reportedSelection={
                        stagedSelection?.instanceId === props.activeInstanceId &&
                        stagedSelection.model === props.model
                          ? props.reportedModelSelection
                          : null
                      }
                      onChange={handleOptionChange}
                    />
                  ))
                )}

                {otherDescriptors.length > 0 ? (
                  <div className="flex flex-col gap-1.5">
                    <div className="px-1 text-xs font-medium text-muted-foreground">
                      <T>Additional Capabilities</T>
                    </div>
                    <div className="overflow-hidden rounded-xl border border-border/80 bg-muted/25">
                      {otherDescriptors.map((descriptor, index) =>
                        descriptor.type === "boolean" ? (
                          <label
                            key={descriptor.id}
                            className={cn(
                              "flex min-h-10 cursor-pointer items-center justify-between px-3 py-1.5 text-sm font-medium text-foreground",
                              index < otherDescriptors.length - 1 && "border-b border-border/60",
                            )}
                          >
                            <span>{descriptor.label}</span>
                            <Switch
                              size="sm"
                              checked={descriptor.currentValue === true}
                              onCheckedChange={(next) => handleOptionChange(descriptor.id, next)}
                              aria-label={descriptor.label}
                            />
                          </label>
                        ) : (
                          <div
                            key={descriptor.id}
                            className={cn(
                              "flex flex-col gap-1.5 px-3 py-2",
                              index < otherDescriptors.length - 1 && "border-b border-border/60",
                            )}
                          >
                            <span className="text-xs font-medium text-muted-foreground">
                              {descriptor.label}
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {selectableProviderOptionChoices(descriptor).map((choice) => {
                                const current = readWebSelectCurrentValue({
                                  descriptor,
                                  primarySelectId: primarySelectDescriptor?.id ?? null,
                                  ultrathinkControlled: false,
                                  stagedSelection,
                                  reportedSelection: null,
                                });
                                const selected = choice.id === current;
                                return (
                                  <button
                                    key={choice.id}
                                    type="button"
                                    role="radio"
                                    aria-checked={selected}
                                    onClick={() => handleOptionChange(descriptor.id, choice.id)}
                                    className={cn(
                                      "cursor-pointer rounded-full border px-2.5 py-0.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                                      selected
                                        ? "border-primary bg-primary text-primary-foreground"
                                        : "border-border/80 bg-background/80 text-foreground hover:bg-muted",
                                    )}
                                  >
                                    {choice.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ),
                      )}
                    </div>
                  </div>
                ) : null}

                {props.runtimeModeOptions &&
                props.runtimeModeOptions.length > 1 &&
                stagedRuntimeMode !== undefined ? (
                  <div className="flex flex-col gap-1.5">
                    <div className="px-1 text-xs font-medium text-muted-foreground">
                      <T>Permissions</T>
                    </div>
                    <div
                      role="radiogroup"
                      aria-label={gt`Permissions`}
                      className="flex flex-wrap gap-1.5"
                    >
                      {props.runtimeModeOptions.map((option) => {
                        const selected = option.mode === stagedRuntimeMode;
                        const disabled = option.disabledReason !== undefined;
                        return (
                          <button
                            key={option.mode}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            disabled={disabled}
                            onClick={() => setStagedRuntimeMode(option.mode)}
                            className={cn(
                              "cursor-pointer rounded-full border px-2.5 py-1 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                              selected
                                ? "border-primary bg-primary/15 text-primary"
                                : "border-border/80 bg-muted/25 text-muted-foreground hover:text-foreground",
                              disabled && "cursor-not-allowed opacity-40",
                            )}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>

          <div className="shrink-0 border-t border-border/60 bg-popover px-3 py-2.5">
            {state.confirmingActiveTurn ? (
              <div className="flex flex-col gap-2">
                <p className="text-center text-xs text-muted-foreground">
                  <T>Active turn running. Apply this selection to the next turn?</T>
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setState((current) => ({ ...current, confirmingActiveTurn: false }))
                    }
                    className="flex h-9 flex-1 cursor-pointer items-center justify-center rounded-lg border border-border/80 bg-muted/30 px-3 text-xs font-medium text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    <T>Cancel</T>
                  </button>
                  <button
                    type="button"
                    onClick={handlePressCommit}
                    className="flex h-9 flex-[1.5] cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    <CheckIcon aria-hidden="true" className="size-3.5 stroke-2" />
                    <span className="truncate">{gt`Use ${{ model: ctaModelLabel }}`}</span>
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={ctaDisabled}
                onClick={handlePressCommit}
                className={cn(
                  "flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg px-4 text-sm font-semibold outline-none transition-colors motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  ctaDisabled
                    ? "cursor-not-allowed bg-muted text-muted-foreground"
                    : "bg-primary text-primary-foreground hover:bg-primary/90",
                )}
              >
                <CheckIcon aria-hidden="true" className="size-4 stroke-2" />
                <span className="truncate">{gt`Use ${{ model: ctaModelLabel }}`}</span>
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
});
