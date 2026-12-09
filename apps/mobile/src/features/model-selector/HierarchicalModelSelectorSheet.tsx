import { selectableProviderOptionChoices } from "@t3tools/client-runtime/model-traits";
import type {
  EnvironmentId,
  ModelSelection,
  ProjectId,
  ProviderInstanceId,
  ProviderOptionDescriptor,
  RuntimeMode,
  ServerSettings,
} from "@t3tools/contracts";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";
import { getProviderOptionCurrentValue } from "@t3tools/shared/model";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import {
  modelFavoriteChanges,
  resolveModelFavoriteSlug,
  resolveModelPreferences,
} from "@t3tools/shared/serverSettings";
import { RegistryContext, useAtomMount, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { part, plural, T, useGT, useMessages } from "gt-react-native";
import { use, useEffect, useEffectEvent, useRef, useState } from "react";
import { Pressable, ScrollView, TextInput, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, LinearTransition, useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ProviderIcon, ProviderInstanceIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useReduceMotionEnabled } from "../../lib/appState";
import { cn } from "../../lib/cn";
import { serverConfigForCwd, type ModelOption } from "../../lib/modelOptions";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { mobilePreferencesAtom } from "../../state/preferences";
import { providerWorkspaceSnapshotRefresh } from "../../state/provider-workspace-snapshot-refresh";
import { useEnvironmentQuery } from "../../state/query";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  compatibleRuntimeModeForChoices,
  runtimeModeChoicesForSupportedModes,
  withManagedRuntimeModeLimits,
  withProviderRuntimeModeLimits,
} from "../threads/thread-settings-options";
import { modelFavoriteKey } from "../threads/thread-settings-sheet-state";
import {
  buildMobileProviderFamilies,
  createInitialMobileSelectorState,
  deriveRealModelCapabilityTags,
  goBackToProviderListInState,
  MOBILE_SELECTOR_PROVIDER_STEP_DETENT,
  resolveMobileSelectorCommit,
  resolveMobileSelectorDetent,
  selectAccountInState,
  selectDetailTabInState,
  selectModelInState,
  selectProviderFamilyInState,
  splitModelSelectorDescriptors,
  updateStagedThinkingOptionInState,
  visibleAccountModels,
  type ModelSelectorDetailTab,
  type ModelSelectorEntryMode,
  type ModelSelectorLockKind,
  type SelectorAccountItem,
  type SelectorProviderFamily,
} from "./hierarchicalModelSelectorState";
import {
  deriveAccountUsageSummary,
  usageTone,
  type AccountUsageGroup,
  type AccountUsageSummary,
  type AccountUsageWindowSummary,
} from "./accountUsageSummary";

const STEP_FADE_IN = FadeIn.duration(150);
const LIST_LAYOUT_TRANSITION = LinearTransition.duration(160);
const EMPTY_FAVORITES: ReadonlyArray<{
  readonly provider: ProviderInstanceId;
  readonly model: string;
}> = [];

export type HierarchicalModelSelectorCommitPayload = {
  readonly modelOption: ModelOption;
  readonly selection: ModelSelection;
  readonly nextPrompt: string | null;
  readonly runtimeMode: RuntimeMode;
};

export type HierarchicalModelSelectorSheetProps = {
  readonly entryMode: ModelSelectorEntryMode;
  readonly environmentId: EnvironmentId | null;
  readonly projectId: ProjectId | null;
  readonly cwd: string | null;
  readonly allModelOptions: ReadonlyArray<ModelOption>;
  readonly allowedInstanceIds?: ReadonlySet<ProviderInstanceId> | null | undefined;
  readonly selectedModel: ModelSelection | null;
  readonly reportedModelSelection?: ModelSelection | null | undefined;
  readonly prompt: string;
  readonly runtimeMode: RuntimeMode;
  readonly hasActiveTurn?: boolean | undefined;
  readonly restoreSelection?: ((selection: ModelSelection) => ModelSelection) | undefined;
  readonly onCommit: (payload: HierarchicalModelSelectorCommitPayload) => void;
  readonly onClose: () => void;
};

function ProviderWorkspaceScanMount(props: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly cwd: string;
}) {
  useAtomMount(providerWorkspaceSnapshotRefresh(props));
  return null;
}

function RadioDot(props: { readonly selected: boolean; readonly disabled?: boolean }) {
  return (
    <View
      className={cn(
        "h-5 w-5 shrink-0 items-center justify-center rounded-full border",
        props.selected ? "border-primary bg-primary" : "border-foreground-muted/60 bg-transparent",
        props.disabled && "opacity-45",
      )}
    >
      {props.selected ? <View className="h-2 w-2 rounded-full bg-primary-foreground" /> : null}
    </View>
  );
}

function DefaultModelPill() {
  return (
    <View className="rounded-full border border-inline-skill-border bg-update px-2 py-0.5">
      <Text className="text-3xs font-t3-bold text-update-foreground">
        <T context="badge on the default model">Default</T>
      </Text>
    </View>
  );
}

function lockDescription(kind: ModelSelectorLockKind, gt: ReturnType<typeof useGT>): string | null {
  if (kind === "active-turn") {
    return gt`Locked while turn is running`;
  }
  if (kind === "session-locked") {
    return gt`Start a new thread to switch providers`;
  }
  return null;
}

function ProviderFamilyRow(props: {
  readonly family: SelectorProviderFamily;
  readonly selected: boolean;
  readonly onPress: () => void;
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
  const lockedText = props.family.isLocked ? lockDescription(props.family.lockKind, gt) : null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[props.family.label, countsText, lockedText].filter(Boolean).join(", ")}
      accessibilityState={{ selected: props.selected, disabled: props.family.isLocked }}
      onPress={props.onPress}
      className={cn(
        "min-h-[60px] flex-row items-center gap-3 rounded-2xl border px-3.5 py-2.5 active:opacity-75",
        props.selected ? "border-primary bg-update" : "border-border bg-grouped-card",
        props.family.isLocked && "opacity-55",
      )}
    >
      <View className="h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-card">
        <ProviderIcon iconUrl={props.family.iconUrl} provider={props.family.driver} size={22} />
      </View>
      <View className="min-w-0 flex-1">
        <Text className="text-base font-t3-bold text-foreground" numberOfLines={1}>
          {props.family.label}
        </Text>
        <Text className="text-xs text-foreground-muted" numberOfLines={1}>
          {lockedText ? `${countsText} · ${lockedText}` : countsText}
        </Text>
      </View>
      {props.selected ? (
        <View className="h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary">
          <SymbolView
            name="checkmark"
            size={13}
            tintColorClassName="accent-primary-foreground"
            weight="bold"
          />
        </View>
      ) : null}
      <SymbolView
        name="chevron.right"
        size={14}
        tintColorClassName={props.selected ? "accent-primary-text" : "accent-icon-subtle"}
      />
    </Pressable>
  );
}

function DetailPillTabs(props: {
  readonly activeTab: ModelSelectorDetailTab;
  readonly thinkingSupported: boolean;
  readonly onSelectTab: (tab: ModelSelectorDetailTab) => void;
}) {
  const gt = useGT();
  const tabs: ReadonlyArray<{
    readonly id: ModelSelectorDetailTab;
    readonly label: string;
    readonly icon: "person.crop.circle" | "cube" | "brain";
    readonly disabled?: boolean;
  }> = [
    { id: "account", label: gt`Account`, icon: "person.crop.circle" },
    { id: "model", label: gt`Model`, icon: "cube" },
    {
      id: "thinking",
      label: gt`Thinking`,
      icon: "brain",
      disabled: !props.thinkingSupported,
    },
  ];

  return (
    <View accessibilityRole="tablist" className="flex-row items-center gap-2 px-4 pb-2.5 pt-1">
      {tabs.map((tab) => {
        const active = props.activeTab === tab.id;
        return (
          <Pressable
            key={tab.id}
            accessibilityRole="tab"
            accessibilityLabel={
              tab.disabled ? gt`${{ tab: tab.label }}, unavailable for this model` : tab.label
            }
            accessibilityState={{ selected: active, disabled: Boolean(tab.disabled) }}
            disabled={tab.disabled}
            onPress={() => props.onSelectTab(tab.id)}
            className={cn(
              "min-h-9 flex-1 flex-row items-center justify-center gap-1.5 rounded-full border px-3 py-1.5 active:opacity-75",
              active ? "border-primary bg-primary" : "border-border bg-grouped-card",
              tab.disabled && "opacity-40",
            )}
          >
            <SymbolView
              name={tab.icon}
              size={14}
              tintColorClassName={active ? "accent-primary-foreground" : "accent-icon-subtle"}
            />
            <Text
              className={cn(
                "text-xs font-t3-medium",
                active ? "text-primary-foreground" : "text-foreground-secondary",
              )}
              numberOfLines={1}
            >
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const USAGE_TONE_CLASSES = {
  good: { pill: "bg-emerald-500/15 border-emerald-500/40", text: "text-emerald-500" },
  warning: { pill: "bg-warning/15 border-warning/40", text: "text-warning-foreground" },
  critical: { pill: "bg-danger/15 border-danger/40", text: "text-danger-foreground" },
} as const;

function UsagePercentPill(props: { readonly remainingPercent: number }) {
  const gt = useGT();
  const tone = USAGE_TONE_CLASSES[usageTone(props.remainingPercent)];
  return (
    <View
      accessibilityLabel={gt`${{ remaining: props.remainingPercent }}% usage left`}
      className={cn("rounded-full border px-2 py-0.5", tone.pill)}
    >
      <Text className={cn("text-3xs font-t3-bold tabular-nums", tone.text)}>
        {gt`${{ remaining: props.remainingPercent }}% left`}
      </Text>
    </View>
  );
}

function usageWindowLabel(window: AccountUsageWindowSummary, gt: ReturnType<typeof useGT>): string {
  if (window.kind === "weekly") return gt`Weekly`;
  if (window.kind === "monthly") return gt`Monthly`;
  if (window.kind === "session" && window.durationMins !== null && window.durationMins > 0) {
    const hours = Math.max(1, Math.round(window.durationMins / 60));
    return gt`${{ hours }}h`;
  }
  const separator = window.label.indexOf(" · ");
  return separator > 0 ? window.label.slice(separator + 3).trim() : window.label;
}

function usageGroupLabel(
  group: AccountUsageGroup,
  fallback: string,
  gt: ReturnType<typeof useGT>,
): string {
  if (group.key === "gemini") return gt`Gemini`;
  if (group.key === "thirdParty") return gt`Claude & GPT`;
  return fallback;
}

function AccountUsageSummaryCard(props: {
  readonly summary: AccountUsageSummary;
  readonly accountLabel: string;
}) {
  const gt = useGT();
  const m = useMessages();
  // Captured once per open: the sheet is short-lived and a fresh clock read per render is impure.
  const [now] = useState(() => Date.now());
  return (
    <View className="gap-1.5">
      <View className="flex-row items-center justify-between px-1">
        <Text className="text-xs font-t3-medium text-foreground-muted">
          <T>Usage left</T>
        </Text>
        <Text className="text-3xs text-foreground-muted" numberOfLines={1}>
          {props.accountLabel}
        </Text>
      </View>
      <View className="overflow-hidden rounded-2xl border border-border bg-grouped-card">
        {props.summary.groups.map((group, index) => (
          <View
            key={group.key}
            className={cn(
              "min-h-[40px] flex-row flex-wrap items-center gap-2 px-3.5 py-2",
              index < props.summary.groups.length - 1 && "border-b border-border-subtle",
            )}
          >
            <Text
              className="min-w-0 flex-1 text-xs font-t3-medium text-foreground"
              numberOfLines={1}
            >
              {usageGroupLabel(group, props.accountLabel, gt)}
            </Text>
            {group.windows.map((window) => {
              const tone = USAGE_TONE_CLASSES[usageTone(window.remainingPercent)];
              const resetMs = window.resetsAtMs === null ? null : window.resetsAtMs - now;
              return (
                <View
                  key={window.id}
                  className={cn(
                    "flex-row items-center gap-1 rounded-full border px-2 py-0.5",
                    tone.pill,
                  )}
                >
                  <Text className="text-3xs font-t3-medium text-foreground-secondary">
                    {usageWindowLabel(window, gt)}
                  </Text>
                  <Text className={cn("text-3xs font-t3-bold tabular-nums", tone.text)}>
                    {gt`${{ remaining: window.remainingPercent }}%`}
                  </Text>
                  {resetMs !== null ? (
                    <Text className="text-3xs tabular-nums text-foreground-muted">
                      {resetMs <= 0
                        ? gt`· resets now`
                        : gt`· resets in ${{ duration: formatDuration(resetMs, m) }}`}
                    </Text>
                  ) : null}
                </View>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}

function AccountRadioRow(props: {
  readonly account: SelectorAccountItem;
  readonly selected: boolean;
  readonly isLast: boolean;
  readonly usage: AccountUsageSummary | null;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const lockedText = props.account.isLocked ? lockDescription(props.account.lockKind, gt) : null;
  const modelsCountLabel = gt`${plural(
    { count: props.account.selectableModelCount },
    {
      one: part`${{ count: props.account.selectableModelCount }} model`,
      other: part`${{ count: props.account.selectableModelCount }} models`,
    },
  )}`;
  const secondaryLine = [props.account.subtitle, modelsCountLabel, lockedText]
    .filter(Boolean)
    .join(" · ");

  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={[props.account.label, secondaryLine].filter(Boolean).join(", ")}
      accessibilityState={{ checked: props.selected, disabled: props.account.isLocked }}
      disabled={props.account.isLocked}
      onPress={props.onPress}
      className={cn(
        "min-h-[54px] flex-row items-center gap-3 px-3.5 py-2.5 active:opacity-75",
        props.selected ? "bg-update" : "bg-grouped-card",
        !props.isLast && "border-b border-border-subtle",
        props.account.isLocked && "opacity-50",
      )}
    >
      <RadioDot selected={props.selected} disabled={props.account.isLocked} />
      {props.account.showBadge ? (
        <ProviderInstanceIcon
          iconUrl={props.account.iconUrl}
          provider={props.account.driver}
          displayName={props.account.label}
          accentColor={props.account.accentColor}
          showBadge
          surfaceClassName="border-grouped-card"
          size={18}
        />
      ) : (
        <SymbolView name="person.crop.circle" size={18} tintColorClassName="accent-icon-subtle" />
      )}
      <View className="min-w-0 flex-1">
        <Text className="text-sm font-t3-medium text-foreground" numberOfLines={1}>
          {props.account.label}
        </Text>
        {secondaryLine ? (
          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
            {secondaryLine}
          </Text>
        ) : null}
      </View>
      {props.usage ? (
        <UsagePercentPill remainingPercent={props.usage.headlineRemainingPercent} />
      ) : null}
    </Pressable>
  );
}

function ModelRadioRow(props: {
  readonly option: ModelOption;
  readonly selected: boolean;
  readonly isFavorite: boolean;
  readonly favoritesLoaded: boolean;
  readonly isLast: boolean;
  readonly onSelect: () => void;
  readonly onToggleFavorite: () => void;
}) {
  const gt = useGT();
  const capabilityTags = deriveRealModelCapabilityTags(props.option);
  const disabled = Boolean(props.option.isUnavailable || props.option.isHidden);

  return (
    <View
      className={cn(
        "min-h-[50px] flex-row items-center pl-3.5 pr-1.5",
        props.selected ? "bg-update" : "bg-grouped-card",
        !props.isLast && "border-b border-border-subtle",
      )}
    >
      <Pressable
        accessibilityRole="radio"
        accessibilityLabel={[props.option.label, props.option.subtitle].filter(Boolean).join(", ")}
        accessibilityState={{ checked: props.selected, disabled }}
        disabled={disabled}
        onPress={props.onSelect}
        className="min-h-[50px] min-w-0 flex-1 flex-row items-center gap-3 py-2 active:opacity-75"
      >
        <RadioDot selected={props.selected} disabled={disabled} />
        <View className="min-w-0 flex-1">
          <View className="flex-row flex-wrap items-center gap-1.5">
            <Text
              className="min-w-0 shrink text-sm font-t3-medium text-foreground"
              numberOfLines={1}
            >
              {props.option.label}
            </Text>
            {props.option.isDefault ? <DefaultModelPill /> : null}
            {capabilityTags.includes("thinking") ? (
              <View className="rounded-md bg-subtle px-1.5 py-0.5">
                <Text className="text-3xs font-t3-medium text-foreground-muted">
                  <T context="model capability badge">Thinking</T>
                </Text>
              </View>
            ) : null}
            {capabilityTags.includes("fast") ? (
              <View className="rounded-md bg-subtle px-1.5 py-0.5">
                <Text className="text-3xs font-t3-medium text-foreground-muted">
                  <T context="model capability badge">Fast</T>
                </Text>
              </View>
            ) : null}
            {props.option.isLegacy ? (
              <View className="rounded-md bg-subtle px-1.5 py-0.5">
                <Text className="text-3xs font-t3-medium text-foreground-muted">
                  <T context="badge on an older model">Legacy</T>
                </Text>
              </View>
            ) : null}
            {props.option.isUnavailable ? (
              <Text className="text-xs text-danger-foreground">
                <T context="model cannot be used">Unavailable</T>
              </Text>
            ) : null}
          </View>
          {props.option.subtitle ? (
            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
              {props.option.subtitle}
            </Text>
          ) : null}
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          props.isFavorite
            ? gt`Remove from favorites: ${{ provider: props.option.providerLabel }}, ${{ model: props.option.label }}`
            : gt`Add to favorites: ${{ provider: props.option.providerLabel }}, ${{ model: props.option.label }}`
        }
        accessibilityState={{ disabled: !props.favoritesLoaded, selected: props.isFavorite }}
        disabled={!props.favoritesLoaded}
        onPress={props.onToggleFavorite}
        className="min-h-[42px] min-w-[40px] items-center justify-center active:opacity-70"
      >
        <SymbolView
          name={props.isFavorite ? "star.fill" : "star"}
          size={17}
          tintColorClassName={props.isFavorite ? "accent-warning-foreground" : "accent-icon-subtle"}
        />
      </Pressable>
    </View>
  );
}

function ThinkingDescriptorSection(props: {
  readonly descriptor: ProviderOptionDescriptor;
  readonly stagedSelection: ModelSelection | null;
  readonly reportedSelection: ModelSelection | null | undefined;
  readonly ultrathinkPromptControlled: boolean;
  readonly ultrathinkInBodyText: boolean;
  readonly primarySelectDescriptorId: string | null;
  readonly onChange: (id: string, value: string | boolean) => void;
}) {
  if (props.descriptor.type === "boolean") {
    return (
      <View className="overflow-hidden rounded-2xl border border-border bg-grouped-card">
        {([true, false] as const).map((choice, index) => {
          const selected = (props.descriptor.currentValue === true) === choice;
          return (
            <Pressable
              key={String(choice)}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              onPress={() => props.onChange(props.descriptor.id, choice)}
              className={cn(
                "min-h-[48px] flex-row items-center gap-3 px-3.5 py-2.5 active:opacity-75",
                selected ? "bg-update" : "bg-grouped-card",
                index === 0 && "border-b border-border-subtle",
              )}
            >
              <RadioDot selected={selected} />
              <Text className="text-sm font-t3-medium text-foreground">
                {choice ? <T context="toggle state">On</T> : <T context="toggle state">Off</T>}
              </Text>
            </Pressable>
          );
        })}
      </View>
    );
  }

  const isPrimary = props.descriptor.id === props.primarySelectDescriptorId;
  const currentValue =
    isPrimary && props.ultrathinkPromptControlled
      ? "ultrathink"
      : getProviderOptionCurrentValue(
          props.descriptor,
          props.stagedSelection,
          props.reportedSelection,
        );
  const choices = selectableProviderOptionChoices(props.descriptor);

  return (
    <View className="gap-1.5">
      <Text className="px-1 text-xs font-t3-medium text-foreground-muted">
        {props.descriptor.label}
      </Text>
      {isPrimary && props.ultrathinkInBodyText ? (
        <Text className="px-1 text-xs text-foreground-muted">
          <T>Remove "ultrathink" from your prompt text to change this setting.</T>
        </Text>
      ) : null}
      <View className="overflow-hidden rounded-2xl border border-border bg-grouped-card">
        {choices.map((choice, index) => {
          const selected = choice.id === currentValue;
          const disabled = isPrimary && props.ultrathinkInBodyText;
          return (
            <Pressable
              key={choice.id}
              accessibilityRole="radio"
              accessibilityLabel={
                choice.description ? `${choice.label}. ${choice.description}` : choice.label
              }
              accessibilityState={{ checked: selected, disabled }}
              disabled={disabled}
              onPress={() => props.onChange(props.descriptor.id, choice.id)}
              className={cn(
                "min-h-[48px] flex-row items-center gap-3 px-3.5 py-2.5 active:opacity-75",
                selected ? "bg-update" : "bg-grouped-card",
                index < choices.length - 1 && "border-b border-border-subtle",
                disabled && "opacity-50",
              )}
            >
              <RadioDot selected={selected} disabled={disabled} />
              <View className="min-w-0 flex-1">
                <View className="flex-row items-center gap-2">
                  <Text className="text-sm font-t3-medium text-foreground">{choice.label}</Text>
                  {choice.isDefault ? <DefaultModelPill /> : null}
                </View>
                {choice.description ? (
                  <Text className="text-xs text-foreground-muted">{choice.description}</Text>
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function HierarchicalModelSelectorSheet(props: HierarchicalModelSelectorSheetProps) {
  const gt = useGT();
  const messages = useMessages();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const registry = use(RegistryContext);
  const systemReducedMotion = useReducedMotion();
  const appReducedMotion = useReduceMotionEnabled();
  const allowMotion = !systemReducedMotion && !appReducedMotion;

  const configs = useAtomValue(environmentServerConfigsAtom);
  const rawConfig = props.environmentId ? configs.get(props.environmentId) : undefined;
  const config = serverConfigForCwd(rawConfig, props.cwd);

  const families = buildMobileProviderFamilies({
    config,
    allModelOptions: props.allModelOptions,
    allowedInstanceIds: props.allowedInstanceIds,
    activeInstanceId: props.selectedModel?.instanceId ?? null,
    hasActiveTurn: props.hasActiveTurn,
  });

  const [state, setState] = useState(() =>
    createInitialMobileSelectorState({
      entryMode: props.entryMode,
      families,
      selectedModel: props.selectedModel,
      restoreSelection: props.restoreSelection,
    }),
  );
  const [stagedRuntimeMode, setStagedRuntimeMode] = useState<RuntimeMode>(props.runtimeMode);
  const [searchExpanded, setSearchExpanded] = useState(false);

  const refreshProvidersCommand = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const refreshModelCatalog = useEffectEvent(() => {
    const environmentId = props.environmentId;
    if (!environmentId) return;
    const latestConfig = registry.get(environmentServerConfigsAtom).get(environmentId);
    if (latestConfig?.environment.capabilities.modelCatalogRefresh !== true) return;
    void refreshProvidersCommand({ environmentId, input: { modelCatalogOnly: true } });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes model catalog once when the selector opens
  useEffect(() => {
    refreshModelCatalog();
  }, []);

  const preferences = useAtomValue(mobilePreferencesAtom);
  const settings = config?.settings;
  const legacyFavorites = AsyncResult.isSuccess(preferences)
    ? (preferences.value.modelFavorites ?? EMPTY_FAVORITES)
    : EMPTY_FAVORITES;
  const favoritesLoaded =
    settings !== undefined && (settings.favorites !== null || AsyncResult.isSuccess(preferences));
  const modelFavorites = resolveModelPreferences(settings ?? DEFAULT_SERVER_SETTINGS, {
    favorites: legacyFavorites,
  }).favorites;
  const catalogProviders = config?.providers ?? [];
  const favoriteKeys = new Set(
    modelFavorites.map((favorite) =>
      modelFavoriteKey(favorite.provider, resolveModelFavoriteSlug(catalogProviders, favorite)),
    ),
  );
  const pendingFavorites = useRef(
    new Map<string, { favorite: boolean; settings: ServerSettings; pending: boolean }>(),
  );
  const saveSettings = useAtomCommand(serverEnvironment.updateSettings, "model favorites update");

  const toggleFavorite = async (option: ModelOption) => {
    const environmentId = props.environmentId;
    if (!favoritesLoaded || !environmentId) return;
    const currentConfig = registry.get(environmentServerConfigsAtom).get(environmentId);
    const currentSettings = currentConfig?.settings;
    if (!currentSettings) return;
    const providers = serverConfigForCwd(currentConfig, props.cwd)?.providers ?? [];
    const row = { provider: option.selection.instanceId, model: option.slug };
    const favorites = resolveModelPreferences(currentSettings, {
      favorites: legacyFavorites,
    }).favorites;
    const key = JSON.stringify([environmentId, option.selection.instanceId, option.slug]);
    const previous = pendingFavorites.current.get(key);
    const previousFavorite =
      previous && (previous.pending || previous.settings.favorites === currentSettings.favorites)
        ? previous.favorite
        : favorites.some(
            (favorite) =>
              favorite.provider === row.provider &&
              resolveModelFavoriteSlug(providers, favorite) === row.model,
          );
    const pending = { favorite: !previousFavorite, settings: currentSettings, pending: true };
    pendingFavorites.current.set(key, pending);
    void Haptics.selectionAsync();
    await saveSettings({
      environmentId,
      input: {
        patch: {
          setModelFavorites: modelFavoriteChanges(providers, favorites, row, pending.favorite),
          ...(currentSettings.favorites === null ? { migrateModelPreferences: { favorites } } : {}),
        },
      },
    });
    pending.pending = false;
  };

  const activeFamily =
    families.find((family) => family.familyKey === state.stagedFamilyKey) ?? families[0] ?? null;
  const activeAccount =
    activeFamily?.accounts.find((account) => account.instanceId === state.stagedInstanceId) ??
    activeFamily?.accounts[0] ??
    null;

  const stagedModel = state.stagedModel;
  const stagedDescriptors = resolveProviderOptionDescriptors({
    capabilities: stagedModel?.capabilities,
    selections: stagedModel?.selection.options,
  });
  const { thinkingDescriptors, otherDescriptors, thinkingSupported } =
    splitModelSelectorDescriptors(stagedDescriptors);

  const displayedPrompt =
    state.stagedPrompt !== null && state.stagedPrompt.source === props.prompt
      ? state.stagedPrompt.prompt
      : props.prompt;
  const primarySelectDescriptor =
    stagedDescriptors.find((descriptor) => descriptor.type === "select") ?? null;
  const ultrathinkPromptControlled =
    (primarySelectDescriptor?.promptInjectedValues?.length ?? 0) > 0 &&
    /^ultrathink:\s*|\bultrathink\b/iu.test(displayedPrompt);
  const ultrathinkInBodyText =
    ultrathinkPromptControlled &&
    /\bultrathink\b/iu.test(displayedPrompt.replace(/^Ultrathink:\s*/i, ""));

  const runtimeModeLimitsQuery =
    props.environmentId && props.cwd && stagedModel
      ? serverEnvironment.providerRuntimeModeLimits({
          environmentId: props.environmentId,
          input: { instanceId: stagedModel.selection.instanceId, cwd: props.cwd },
        })
      : null;
  const runtimeModeLimits = useEnvironmentQuery(runtimeModeLimitsQuery).data?.limits;
  const runtimeModeChoices = withProviderRuntimeModeLimits(
    withManagedRuntimeModeLimits(
      runtimeModeChoicesForSupportedModes(stagedModel?.supportedRuntimeModes),
      [config?.managedPolicy],
      messages,
    ),
    runtimeModeLimits,
    messages,
  );
  const compatibleRuntimeMode = compatibleRuntimeModeForChoices(
    stagedRuntimeMode,
    runtimeModeChoices,
  );

  const detent = resolveMobileSelectorDetent(state.step);
  const boundedMaxHeight = windowHeight > 0 ? Math.round(windowHeight * detent) : undefined;
  const workspaceScan =
    props.environmentId && props.cwd && activeAccount
      ? { environmentId: props.environmentId, instanceId: activeAccount.instanceId, cwd: props.cwd }
      : null;

  const visibleModels = visibleAccountModels({
    account: activeAccount,
    providerLabel: activeFamily?.label ?? "",
    searchQuery: state.searchQuery,
    favoriteKeys,
    favoritesOnly: state.favoritesOnly,
    showLegacy: state.showLegacy,
    stagedModelKey: stagedModel?.key ?? null,
  });
  const usageByInstance = new Map<string, AccountUsageSummary | null>();
  for (const provider of config?.providers ?? []) {
    usageByInstance.set(
      String(provider.instanceId),
      deriveAccountUsageSummary(provider.usageLimits),
    );
  }
  const usageFor = (instanceId: ProviderInstanceId): AccountUsageSummary | null =>
    usageByInstance.get(String(instanceId)) ?? null;
  const activeAccountUsage = activeAccount ? usageFor(activeAccount.instanceId) : null;
  const primaryThinkingSelectId =
    thinkingDescriptors.find((descriptor) => descriptor.type === "select")?.id ?? null;
  const hasLegacyModels = activeAccount?.models.some((model) => model.isLegacy) ?? false;
  const hasFavoriteInAccount =
    activeAccount?.models.some((model) => favoriteKeys.has(model.key)) ?? false;

  const handleSelectProviderFamily = (family: SelectorProviderFamily) => {
    const result = selectProviderFamilyInState(
      state,
      families,
      family.familyKey,
      props.selectedModel,
      props.restoreSelection,
    );
    if (result.blocked !== null) {
      Dialog.alert(
        gt`Provider locked`,
        lockDescription(result.blocked, gt) ?? gt`Start a new thread to switch providers.`,
      );
      return;
    }
    void Haptics.selectionAsync();
    setState(result.state);
  };

  const handleSelectAccount = (account: SelectorAccountItem) => {
    const result = selectAccountInState(
      state,
      families,
      account.instanceId,
      props.selectedModel,
      props.restoreSelection,
    );
    if (result.blocked !== null) {
      Dialog.alert(
        gt`Account locked`,
        lockDescription(result.blocked, gt) ?? gt`Start a new thread to switch accounts.`,
      );
      return;
    }
    void Haptics.selectionAsync();
    setState(result.state);
  };

  const runtimeModeFor = (model: ModelOption): RuntimeMode => {
    if (model.key === stagedModel?.key) return compatibleRuntimeMode;
    return compatibleRuntimeModeForChoices(
      stagedRuntimeMode,
      withManagedRuntimeModeLimits(
        runtimeModeChoicesForSupportedModes(model.supportedRuntimeModes),
        [config?.managedPolicy],
        messages,
      ),
    );
  };

  // Selections apply directly (no confirm CTA); an active turn simply picks them up next turn.
  const commitState = (nextState: typeof state) => {
    const decision = resolveMobileSelectorCommit({
      state: nextState,
      families,
      committedSelection: props.selectedModel,
      livePrompt: props.prompt,
      hasActiveTurn: false,
    });
    if (decision.kind === "unavailable") {
      Dialog.alert(
        gt`Model unavailable`,
        gt`Set up this provider on web or desktop, or select another model.`,
      );
      return;
    }
    if (decision.kind === "locked") {
      Dialog.alert(
        gt`Selection locked`,
        lockDescription(decision.lockKind, gt) ?? gt`Start a new thread to switch providers.`,
      );
      return;
    }
    if (decision.kind === "confirm-active-turn") {
      setState(decision.nextState);
      return;
    }
    void Haptics.selectionAsync();
    props.onCommit({
      modelOption: decision.modelOption,
      selection: decision.selection,
      nextPrompt: decision.nextPrompt,
      runtimeMode: runtimeModeFor(decision.modelOption),
    });
    props.onClose();
  };

  // Like Claude's selector: tapping a model selects it and moves on to Thinking when the model
  // exposes reasoning controls; otherwise the choice applies immediately.
  const handleSelectModel = (option: ModelOption) => {
    const next = selectModelInState(state, option, props.selectedModel, props.restoreSelection);
    const nextSplit = splitModelSelectorDescriptors(
      resolveProviderOptionDescriptors({
        capabilities: next.stagedModel?.capabilities,
        selections: next.stagedModel?.selection.options,
      }),
    );
    if (nextSplit.thinkingSupported) {
      void Haptics.selectionAsync();
      setState(selectDetailTabInState(next, "thinking", true));
      return;
    }
    commitState(next);
  };

  const handleOptionChange = (id: string, value: string | boolean) => {
    const result = updateStagedThinkingOptionInState({
      state,
      id,
      value,
      livePrompt: props.prompt,
    });
    if (result.blockedByPromptUltrathink) {
      Dialog.alert(
        gt`Reasoning controlled by prompt`,
        gt`Your prompt contains "ultrathink" in the text. Remove it to change this option.`,
      );
      return;
    }
    if (id === primaryThinkingSelectId && typeof value === "string") {
      // Picking the reasoning level is the final step, so it applies and closes.
      commitState(result.state);
      return;
    }
    void Haptics.selectionAsync();
    setState(result.state);
  };

  const ctaModelName = stagedModel?.label ?? gt`Choose model`;
  const ctaDisabled =
    stagedModel === null ||
    stagedModel.isUnavailable === true ||
    stagedModel.isHidden === true ||
    activeAccount?.isLocked === true;

  return (
    <View
      collapsable={false}
      data-testid="mobile-hierarchical-model-selector"
      data-step={state.step}
      data-detent={String(detent)}
      className="absolute inset-0 flex-1 border-t border-inline-skill-border bg-sheet"
      style={boundedMaxHeight !== undefined ? { maxHeight: boundedMaxHeight } : undefined}
    >
      <NativeStackScreenOptions
        options={{
          // Keep the detent COUNT equal to the route's two detents: collapsing to one detent
          // while BottomSheetBehavior is COLLAPSED crashes RNScreens ("Invalid state 4 for
          // detentCount 1"). Only the second (active) detent's height follows the step.
          sheetAllowedDetents: [MOBILE_SELECTOR_PROVIDER_STEP_DETENT, detent],
          sheetCornerRadius: 24,
          sheetGrabberVisible: true,
        }}
      />
      {workspaceScan ? (
        <ProviderWorkspaceScanMount
          key={workspaceScan.instanceId}
          environmentId={workspaceScan.environmentId}
          instanceId={workspaceScan.instanceId}
          cwd={workspaceScan.cwd}
        />
      ) : null}

      <View className="mt-2 h-1 w-9 self-center rounded-full bg-foreground-muted/30" />

      {state.step === "providers" ? (
        <Animated.View
          key="step-providers"
          entering={allowMotion ? STEP_FADE_IN : undefined}
          className="flex-1"
        >
          <View className="flex-row items-center justify-between px-4 pb-2.5 pt-2">
            <Text className="text-lg font-t3-bold text-foreground">
              <T>Select Provider</T>
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Close model selector`}
              onPress={props.onClose}
              className="h-9 w-9 items-center justify-center rounded-full active:bg-subtle"
            >
              <SymbolView name="xmark" size={18} tintColorClassName="accent-icon-subtle" />
            </Pressable>
          </View>

          <ScrollView
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            className="flex-1"
            contentContainerClassName="gap-2.5 px-4"
            contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
          >
            {families.length === 0 ? (
              <View className="items-center rounded-2xl border border-border bg-grouped-card px-6 py-8">
                <Text className="text-center text-sm text-foreground-muted">
                  <T>No connected providers available. Sign in from Settings on web or desktop.</T>
                </Text>
              </View>
            ) : (
              families.map((family) => (
                <ProviderFamilyRow
                  key={family.familyKey}
                  family={family}
                  selected={family.familyKey === activeFamily?.familyKey}
                  onPress={() => handleSelectProviderFamily(family)}
                />
              ))
            )}
          </ScrollView>
        </Animated.View>
      ) : (
        <Animated.View
          key={`step-detail-${activeFamily?.familyKey ?? "none"}`}
          entering={allowMotion ? STEP_FADE_IN : undefined}
          className="flex-1"
        >
          <View className="flex-row items-center gap-2 px-3 pb-1.5 pt-2">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Back to providers`}
              onPress={() => {
                void Haptics.selectionAsync();
                setState(goBackToProviderListInState);
              }}
              className="h-9 w-9 items-center justify-center rounded-full active:bg-subtle"
            >
              <SymbolView name="chevron.left" size={18} tintColorClassName="accent-icon" />
            </Pressable>
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              {activeFamily ? (
                <ProviderIcon
                  iconUrl={activeFamily.iconUrl}
                  provider={activeFamily.driver}
                  size={20}
                />
              ) : null}
              <Text
                className="min-w-0 shrink text-lg font-t3-bold text-foreground"
                numberOfLines={1}
              >
                {activeFamily?.label ?? gt`Choose model`}
              </Text>
            </View>
            {state.tab === "thinking" && !ctaDisabled ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Apply ${{ model: ctaModelName }}`}
                onPress={() => commitState(state)}
                className="h-8 flex-row items-center gap-1 rounded-full bg-primary px-3 active:opacity-80"
              >
                <SymbolView
                  name="checkmark"
                  size={12}
                  tintColorClassName="accent-primary-foreground"
                  weight="bold"
                />
                <Text className="text-xs font-t3-bold text-primary-foreground">
                  <T>Done</T>
                </Text>
              </Pressable>
            ) : null}
            {state.tab === "model" && (activeAccount?.models.length ?? 0) > 3 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Search models`}
                onPress={() => setSearchExpanded((open) => !open)}
                className="h-9 w-9 items-center justify-center rounded-full active:bg-subtle"
              >
                <SymbolView
                  name="magnifyingglass"
                  size={16}
                  tintColorClassName={
                    searchExpanded || state.searchQuery.length > 0
                      ? "accent-primary-text"
                      : "accent-icon-subtle"
                  }
                />
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Close model selector`}
              onPress={props.onClose}
              className="h-9 w-9 items-center justify-center rounded-full active:bg-subtle"
            >
              <SymbolView name="xmark" size={18} tintColorClassName="accent-icon-subtle" />
            </Pressable>
          </View>

          <DetailPillTabs
            activeTab={state.tab}
            thinkingSupported={thinkingSupported}
            onSelectTab={(tab) => {
              void Haptics.selectionAsync();
              setState((current) => selectDetailTabInState(current, tab, thinkingSupported));
            }}
          />

          <ScrollView
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            className="flex-1"
            contentContainerClassName="gap-3 px-4 pt-1"
            contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
          >
            {state.tab === "account" ? (
              <Animated.View
                key="tab-account"
                layout={allowMotion ? LIST_LAYOUT_TRANSITION : undefined}
                className="gap-1.5"
              >
                <Text className="px-1 text-xs font-t3-medium text-foreground-muted">
                  <T>Connected Accounts</T>
                </Text>
                <View className="overflow-hidden rounded-2xl border border-border bg-grouped-card">
                  {(activeFamily?.accounts ?? []).map((account, index, list) => (
                    <AccountRadioRow
                      key={account.instanceId}
                      account={account}
                      selected={account.instanceId === activeAccount?.instanceId}
                      isLast={index === list.length - 1}
                      usage={usageFor(account.instanceId)}
                      onPress={() => handleSelectAccount(account)}
                    />
                  ))}
                </View>
                {activeAccount && activeAccountUsage ? (
                  <View className="pt-1.5">
                    <AccountUsageSummaryCard
                      summary={activeAccountUsage}
                      accountLabel={activeAccount.label}
                    />
                  </View>
                ) : null}
              </Animated.View>
            ) : null}

            {state.tab === "model" ? (
              <Animated.View
                key="tab-model"
                layout={allowMotion ? LIST_LAYOUT_TRANSITION : undefined}
                className="gap-3"
              >
                <View className="gap-1.5">
                  <View className="flex-row items-center justify-between px-1">
                    <Text className="text-xs font-t3-medium text-foreground-muted">
                      <T>Model</T>
                    </Text>
                    <View className="flex-row items-center gap-2">
                      {hasFavoriteInAccount ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={gt`Favorites only`}
                          accessibilityState={{ selected: state.favoritesOnly }}
                          onPress={() =>
                            setState((current) => ({
                              ...current,
                              favoritesOnly: !current.favoritesOnly,
                            }))
                          }
                          className={cn(
                            "flex-row items-center gap-1 rounded-full border px-2.5 py-0.5",
                            state.favoritesOnly
                              ? "border-primary bg-update"
                              : "border-border bg-grouped-card",
                          )}
                        >
                          <SymbolView
                            name="star.fill"
                            size={11}
                            tintColorClassName={
                              state.favoritesOnly
                                ? "accent-warning-foreground"
                                : "accent-icon-subtle"
                            }
                          />
                          <Text className="text-2xs font-t3-medium text-foreground-secondary">
                            <T>Favorites</T>
                          </Text>
                        </Pressable>
                      ) : null}
                      {hasLegacyModels ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={gt`Show legacy models`}
                          accessibilityState={{ selected: state.showLegacy }}
                          onPress={() =>
                            setState((current) => ({
                              ...current,
                              showLegacy: !current.showLegacy,
                            }))
                          }
                          className={cn(
                            "rounded-full border px-2.5 py-0.5",
                            state.showLegacy
                              ? "border-primary bg-update"
                              : "border-border bg-grouped-card",
                          )}
                        >
                          <Text className="text-2xs font-t3-medium text-foreground-secondary">
                            <T>Legacy</T>
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>

                  {searchExpanded || state.searchQuery.length > 0 ? (
                    <View className="flex-row items-center gap-2 rounded-xl border border-input-border bg-input px-3 py-1.5">
                      <SymbolView
                        name="magnifyingglass"
                        size={14}
                        tintColorClassName="accent-icon-subtle"
                      />
                      <TextInput
                        accessibilityLabel={gt`Find a model`}
                        placeholder={gt`Find a model`}
                        placeholderTextColorClassName="accent-placeholder"
                        value={state.searchQuery}
                        onChangeText={(searchQuery) =>
                          setState((current) => ({ ...current, searchQuery }))
                        }
                        autoCapitalize="none"
                        autoCorrect={false}
                        className="min-h-8 flex-1 text-sm text-foreground"
                      />
                      {state.searchQuery.length > 0 ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={gt`Clear model search`}
                          onPress={() => setState((current) => ({ ...current, searchQuery: "" }))}
                          className="h-6 w-6 items-center justify-center"
                        >
                          <SymbolView
                            name="xmark.circle.fill"
                            size={14}
                            tintColorClassName="accent-icon-subtle"
                          />
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}

                  {visibleModels.length === 0 ? (
                    <View className="items-center rounded-2xl border border-border bg-grouped-card px-6 py-8">
                      <Text className="text-center text-sm text-foreground-muted">
                        {state.favoritesOnly ? (
                          <T>No favorite models for this account</T>
                        ) : state.searchQuery.trim().length > 0 ? (
                          <T>No matching models</T>
                        ) : (
                          <T>No available models</T>
                        )}
                      </Text>
                    </View>
                  ) : (
                    <View className="overflow-hidden rounded-2xl border border-border bg-grouped-card">
                      {visibleModels.map((option, index) => (
                        <ModelRadioRow
                          key={option.key}
                          option={option}
                          selected={option.key === stagedModel?.key}
                          isFavorite={favoriteKeys.has(option.key)}
                          favoritesLoaded={favoritesLoaded}
                          isLast={index === visibleModels.length - 1}
                          onSelect={() => handleSelectModel(option)}
                          onToggleFavorite={() => void toggleFavorite(option)}
                        />
                      ))}
                    </View>
                  )}
                </View>
              </Animated.View>
            ) : null}

            {state.tab === "thinking" ? (
              <Animated.View
                key="tab-thinking"
                layout={allowMotion ? LIST_LAYOUT_TRANSITION : undefined}
                className="gap-3"
              >
                {activeAccount && activeAccountUsage ? (
                  <AccountUsageSummaryCard
                    summary={activeAccountUsage}
                    accountLabel={activeAccount.label}
                  />
                ) : null}
                {thinkingDescriptors.length === 0 ? (
                  <View className="items-center rounded-2xl border border-border bg-grouped-card px-6 py-8">
                    <Text className="text-center text-sm text-foreground-muted">
                      <T>This model does not expose configurable thinking options.</T>
                    </Text>
                  </View>
                ) : (
                  thinkingDescriptors.map((descriptor) => {
                    const stagedSel = stagedModel ? stagedModel.selection : null;
                    const selectedSel = props.selectedModel ?? null;
                    const matchesSelected =
                      stagedSel !== null &&
                      selectedSel !== null &&
                      stagedSel.instanceId === selectedSel.instanceId &&
                      stagedSel.model === selectedSel.model;
                    return (
                      <ThinkingDescriptorSection
                        key={descriptor.id}
                        descriptor={descriptor}
                        stagedSelection={stagedSel}
                        reportedSelection={matchesSelected ? props.reportedModelSelection : null}
                        ultrathinkPromptControlled={ultrathinkPromptControlled}
                        ultrathinkInBodyText={ultrathinkInBodyText}
                        primarySelectDescriptorId={primarySelectDescriptor?.id ?? null}
                        onChange={handleOptionChange}
                      />
                    );
                  })
                )}

                {otherDescriptors.length > 0 ? (
                  <View className="gap-2">
                    <Text className="px-1 text-xs font-t3-medium text-foreground-muted">
                      <T>Additional Capabilities</T>
                    </Text>
                    <View className="overflow-hidden rounded-2xl border border-border bg-grouped-card">
                      {otherDescriptors.map((descriptor, index) =>
                        descriptor.type === "boolean" ? (
                          <View
                            key={descriptor.id}
                            className={cn(
                              "min-h-11 flex-row items-center justify-between px-3.5 py-1.5",
                              index < otherDescriptors.length - 1 &&
                                "border-b border-border-subtle",
                            )}
                          >
                            <Text className="text-sm font-t3-medium text-foreground">
                              {descriptor.label}
                            </Text>
                            <ThemedSwitch
                              accessibilityLabel={descriptor.label}
                              value={descriptor.currentValue === true}
                              onValueChange={(value) => handleOptionChange(descriptor.id, value)}
                            />
                          </View>
                        ) : (
                          <View
                            key={descriptor.id}
                            className={cn(
                              "gap-1.5 px-3.5 py-2.5",
                              index < otherDescriptors.length - 1 &&
                                "border-b border-border-subtle",
                            )}
                          >
                            <Text className="text-xs font-t3-medium text-foreground-muted">
                              {descriptor.label}
                            </Text>
                            <View className="flex-row flex-wrap gap-1.5">
                              {selectableProviderOptionChoices(descriptor).map((choice) => {
                                const current = getProviderOptionCurrentValue(
                                  descriptor,
                                  stagedModel?.selection,
                                );
                                const selected = choice.id === current;
                                return (
                                  <Pressable
                                    key={choice.id}
                                    accessibilityRole="radio"
                                    accessibilityState={{ checked: selected }}
                                    onPress={() => handleOptionChange(descriptor.id, choice.id)}
                                    className={cn(
                                      "rounded-full border px-3 py-1",
                                      selected
                                        ? "border-primary bg-primary"
                                        : "border-border bg-card",
                                    )}
                                  >
                                    <Text
                                      className={cn(
                                        "text-xs font-t3-medium",
                                        selected ? "text-primary-foreground" : "text-foreground",
                                      )}
                                    >
                                      {choice.label}
                                    </Text>
                                  </Pressable>
                                );
                              })}
                            </View>
                          </View>
                        ),
                      )}
                    </View>
                  </View>
                ) : null}

                {runtimeModeChoices.length > 1 ? (
                  <View className="gap-1.5">
                    <Text className="px-1 text-xs font-t3-medium text-foreground-muted">
                      <T context="agent permission mode setting">Runtime</T>
                    </Text>
                    <View className="flex-row flex-wrap gap-1.5">
                      {runtimeModeChoices.map((choice) => {
                        const selected = choice.mode === compatibleRuntimeMode;
                        const disabled = choice.disabledReason !== undefined;
                        return (
                          <Pressable
                            key={choice.mode}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: selected, disabled }}
                            disabled={disabled}
                            onPress={() => setStagedRuntimeMode(choice.mode)}
                            className={cn(
                              "rounded-full border px-3 py-1.5",
                              selected
                                ? "border-primary bg-update"
                                : "border-border bg-grouped-card",
                              disabled && "opacity-45",
                            )}
                          >
                            <Text
                              className={cn(
                                "text-xs font-t3-medium",
                                selected ? "text-update-foreground" : "text-foreground-secondary",
                              )}
                            >
                              {messages(choice.label)}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                ) : null}
              </Animated.View>
            ) : null}
          </ScrollView>
        </Animated.View>
      )}
    </View>
  );
}
