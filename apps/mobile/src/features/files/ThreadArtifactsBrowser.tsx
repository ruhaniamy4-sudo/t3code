import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Animated, {
  Easing,
  FadeInDown,
  FadeOut,
  LinearTransition,
  ReduceMotion,
  useReducedMotion,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useContentBottomInset } from "../../components/ui/useBarInset";
import { cn } from "../../lib/cn";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  sortAndFilterThreadArtifacts,
  type ThreadArtifactFilter,
  type ThreadArtifactItem,
} from "./threadArtifactsModel";
import { togglePinnedArtifact, usePinnedArtifactIds } from "./threadArtifactsStore";

const ACCENT_HTML = "#3B82F6";
const ACCENT_MD = "#8B5CF6";

function ArtifactRow(props: {
  readonly artifact: ThreadArtifactItem;
  readonly pinned: boolean;
  readonly isDark: boolean;
  readonly reducedMotion: boolean;
  readonly onOpen: () => void;
  readonly onTogglePin: () => void;
}) {
  const gt = useGT();
  const { artifact, pinned, isDark } = props;
  const isHtml = artifact.kind === "html_render";
  const accentColor = isHtml ? ACCENT_HTML : ACCENT_MD;

  const rowLayout = props.reducedMotion
    ? undefined
    : LinearTransition.duration(180)
        .easing(Easing.out(Easing.cubic))
        .reduceMotion(ReduceMotion.System);
  const rowEntering = props.reducedMotion
    ? undefined
    : FadeInDown.duration(150).reduceMotion(ReduceMotion.System);
  const rowExiting = props.reducedMotion
    ? undefined
    : FadeOut.duration(120).reduceMotion(ReduceMotion.System);

  return (
    <Animated.View layout={rowLayout} entering={rowEntering} exiting={rowExiting}>
      <View
        className={cn(
          "flex-row items-center gap-2.5 rounded-xl border px-3 py-2.5",
          pinned
            ? isDark
              ? "border-blue-500/40 bg-[#152238]"
              : "border-blue-500/30 bg-[#EFF6FF]"
            : isDark
              ? "border-border/70 bg-card"
              : "border-border/80 bg-card",
        )}
      >
        <Pressable
          testID={`thread-artifact-row-${artifact.id}`}
          accessibilityRole="button"
          accessibilityLabel={artifact.title}
          onPress={() => {
            void Haptics.selectionAsync();
            props.onOpen();
          }}
          className="min-w-0 flex-1 flex-row items-center gap-2.5 active:opacity-75"
        >
          <View
            className="size-9 items-center justify-center rounded-lg"
            style={{
              backgroundColor: isHtml
                ? isDark
                  ? "rgba(59, 130, 246, 0.18)"
                  : "rgba(37, 99, 235, 0.12)"
                : isDark
                  ? "rgba(139, 92, 246, 0.18)"
                  : "rgba(124, 58, 237, 0.12)",
            }}
          >
            <SymbolView name={isHtml ? "safari" : "doc.text"} size={17} tintColor={accentColor} />
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <View className="flex-row items-center gap-1.5">
              <Text
                className="min-w-0 flex-1 font-t3-bold text-xs text-foreground"
                numberOfLines={1}
              >
                {artifact.title}
              </Text>
              <View
                className="rounded-full px-1.5 py-0.5"
                style={{
                  backgroundColor: isHtml
                    ? isDark
                      ? "rgba(59, 130, 246, 0.2)"
                      : "rgba(37, 99, 235, 0.12)"
                    : isDark
                      ? "rgba(139, 92, 246, 0.2)"
                      : "rgba(124, 58, 237, 0.12)",
                }}
              >
                <Text className="font-t3-bold text-[10px]" style={{ color: accentColor }}>
                  {isHtml ? "HTML" : "MD"}
                </Text>
              </View>
            </View>
            <Text className="text-[11px] text-foreground-muted" numberOfLines={1}>
              {artifact.subtitle}
            </Text>
          </View>
        </Pressable>

        <Pressable
          testID={`thread-artifact-pin-${artifact.id}`}
          accessibilityRole="button"
          accessibilityLabel={pinned ? gt`Unpin artifact` : gt`Pin artifact`}
          accessibilityState={{ selected: pinned }}
          hitSlop={8}
          onPress={() => {
            void Haptics.selectionAsync();
            props.onTogglePin();
          }}
          className={cn(
            "size-8 items-center justify-center rounded-full active:opacity-70",
            pinned ? (isDark ? "bg-blue-500/20" : "bg-blue-500/15") : "bg-transparent",
          )}
        >
          <SymbolView
            name="pin"
            size={14}
            tintColor={pinned ? ACCENT_HTML : undefined}
            tintColorClassName={pinned ? undefined : "accent-foreground-muted"}
          />
        </Pressable>
      </View>
    </Animated.View>
  );
}

export function ThreadArtifactsBrowser(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly artifacts: ReadonlyArray<ThreadArtifactItem>;
  readonly searchQuery: string;
  readonly onOpenArtifact: (artifact: ThreadArtifactItem) => void;
}) {
  const gt = useGT();
  const bottomInset = useContentBottomInset();
  const reducedMotion = useReducedMotion();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const [filterKind, setFilterKind] = useState<ThreadArtifactFilter>("all");
  const pinnedIds = usePinnedArtifactIds(props.environmentId, props.threadId);

  const htmlCount = props.artifacts.filter((item) => item.kind === "html_render").length;
  const mdCount = props.artifacts.filter((item) => item.kind === "markdown").length;

  const { pinned, unpinned, all } = sortAndFilterThreadArtifacts(props.artifacts, {
    pinnedIds,
    filterKind,
    searchQuery: props.searchQuery,
  });

  const filterOptions: ReadonlyArray<{
    readonly id: ThreadArtifactFilter;
    readonly label: string;
  }> = [
    { id: "all", label: gt`All (${{ count: props.artifacts.length }})` },
    { id: "html_render", label: gt`HTML (${{ count: htmlCount }})` },
    { id: "markdown", label: gt`Markdown (${{ count: mdCount }})` },
  ];

  const handleTogglePin = (artifactId: string) => {
    togglePinnedArtifact(props.environmentId, props.threadId, artifactId);
  };

  return (
    <ScrollView
      className="flex-1"
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingBottom: Math.max(20, bottomInset + 12) }}
      contentContainerClassName="gap-2.5 px-3 pt-2"
    >
      {props.artifacts.length > 0 ? (
        <View className="flex-row items-center gap-1.5 pb-0.5">
          {filterOptions.map((option) => {
            const selected = filterKind === option.id;
            return (
              <Pressable
                key={option.id}
                testID={`artifacts-filter-${option.id}`}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setFilterKind(option.id);
                }}
                className={cn(
                  "rounded-full border px-2.5 py-1 active:opacity-80",
                  selected ? "border-blue-600 bg-blue-600" : "border-border/80 bg-card",
                )}
              >
                <Text
                  className={cn(
                    "font-t3-medium text-[11px]",
                    selected ? "text-white" : "text-foreground-secondary",
                  )}
                >
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {all.length === 0 ? (
        <View className="items-center justify-center gap-2 px-4 py-12">
          <View
            className="size-11 items-center justify-center rounded-2xl"
            style={{
              backgroundColor: isDark ? "rgba(59, 130, 246, 0.14)" : "rgba(37, 99, 235, 0.1)",
            }}
          >
            <SymbolView name="doc.text" size={20} tintColor={ACCENT_HTML} />
          </View>
          <Text className="text-center font-t3-bold text-sm text-foreground">
            {props.artifacts.length === 0 ? <T>No artifacts yet</T> : <T>No matching artifacts</T>}
          </Text>
          <Text className="text-center text-xs leading-normal text-foreground-muted">
            {props.artifacts.length === 0 ? (
              <T>
                HTML renders and Markdown (.md) documents from this thread are collected here so
                they never get lost in long chats.
              </T>
            ) : (
              <T>Try a different filter or search query.</T>
            )}
          </Text>
        </View>
      ) : (
        <>
          {pinned.length > 0 ? (
            <View className="gap-2">
              <View className="flex-row items-center gap-1.5 px-0.5">
                <SymbolView name="pin" size={11} tintColor={ACCENT_HTML} />
                <Text className="font-t3-bold text-[11px] uppercase tracking-wider text-blue-400">
                  <T>Pinned</T>
                </Text>
              </View>
              {pinned.map((artifact) => (
                <ArtifactRow
                  key={artifact.id}
                  artifact={artifact}
                  pinned
                  isDark={isDark}
                  reducedMotion={reducedMotion}
                  onOpen={() => props.onOpenArtifact(artifact)}
                  onTogglePin={() => handleTogglePin(artifact.id)}
                />
              ))}
            </View>
          ) : null}

          {unpinned.length > 0 ? (
            <View className="gap-2">
              {pinned.length > 0 ? (
                <Text className="px-0.5 pt-1 font-t3-bold text-[11px] uppercase tracking-wider text-foreground-muted">
                  <T>Thread Artifacts</T>
                </Text>
              ) : null}
              {unpinned.map((artifact) => (
                <ArtifactRow
                  key={artifact.id}
                  artifact={artifact}
                  pinned={false}
                  isDark={isDark}
                  reducedMotion={reducedMotion}
                  onOpen={() => props.onOpenArtifact(artifact)}
                  onTogglePin={() => handleTogglePin(artifact.id)}
                />
              ))}
            </View>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}
