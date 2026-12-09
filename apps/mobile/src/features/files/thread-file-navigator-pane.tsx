import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { resolveFilesystemReadAccess } from "@t3tools/client-runtime/state/filesystem";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { htmlRenderFileName } from "@t3tools/shared/htmlRender";
import { Atom } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import Animated, { FadeIn, ReduceMotion, useReducedMotion } from "react-native-reanimated";

import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetPane } from "../../components/ui/SheetPane";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { cn } from "../../lib/cn";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { environmentSession } from "../../state/session";
import { environmentThreadDetails } from "../../state/threads";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { FileTreeBrowser } from "./FileTreeBrowser";
import { fileRoutePathSegments } from "./filePath";
import { preloadWorkspaceFileContents } from "./preload-workspace-file";
import { ThreadArtifactsBrowser } from "./ThreadArtifactsBrowser";
import { deriveThreadArtifacts, type ThreadArtifactItem } from "./threadArtifactsModel";
import { useFileTreeEntries } from "./useFileTreeEntries";

export type ThreadNavigatorTab = "files" | "artifacts";

const EMPTY_DETAIL_ATOM = Atom.make(null).pipe(Atom.withLabel("mobile-files-pane:empty-detail"));

export function ThreadFileNavigatorPane(props: {
  readonly cwd: string | null;
  readonly environmentId: EnvironmentId;
  readonly threadId?: ThreadId | null;
  readonly projectName: string;
  readonly selectedPath: string | null;
  readonly initialTab?: ThreadNavigatorTab;
  readonly onSelectFile: (path: string) => void;
  readonly onOpenArtifact?: (artifact: ThreadArtifactItem) => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const reducedMotion = useReducedMotion();
  const headerInset = useContentTopInset();
  const hasThread = props.threadId !== undefined && props.threadId !== null;
  const hasWorkspace = props.cwd !== null;
  const workspaceKey = JSON.stringify([props.environmentId, props.cwd, props.threadId ?? null]);
  // The pane stays mounted across thread switches; a query only filters the workspace it was typed in.
  const [search, setSearch] = useState({ workspaceKey, query: "" });
  const searchQuery = search.workspaceKey === workspaceKey ? search.query : "";
  const setSearchQuery = (query: string) => setSearch({ workspaceKey, query });
  const defaultTab: ThreadNavigatorTab =
    props.initialTab ?? (!hasWorkspace && hasThread ? "artifacts" : "files");
  const [tabState, setTabState] = useState<{
    readonly workspaceKey: string;
    readonly tab: ThreadNavigatorTab;
  }>({ workspaceKey, tab: defaultTab });
  const activeTab: ThreadNavigatorTab = !hasThread
    ? "files"
    : !hasWorkspace
      ? "artifacts"
      : tabState.workspaceKey === workspaceKey
        ? tabState.tab
        : defaultTab;
  const setActiveTab = (tab: ThreadNavigatorTab) => {
    void Haptics.selectionAsync();
    setTabState({ workspaceKey, tab });
  };

  const { themeAppearance: highlightTheme } = useAppearancePreferences();
  const isDark = highlightTheme === "dark";
  const messages = useMessages();
  const fileAccessSession = useEnvironmentQuery(
    environmentSession.sessionStateAtom(props.environmentId),
  );
  const fileEnvironment = useEnvironmentPresentation(props.environmentId);
  const fileAccess = resolveFilesystemReadAccess(
    {
      isCatalogReady: fileEnvironment.isReady,
      connection: fileEnvironment.presentation?.connection ?? null,
      session: fileAccessSession.data,
      sessionError: fileAccessSession.error,
    },
    messages,
  );
  const { canReadFiles } = fileAccess;
  const entriesQuery = useFileTreeEntries({
    environmentId: props.environmentId,
    cwd: canReadFiles && hasWorkspace ? props.cwd : null,
    searchQuery: activeTab === "files" ? searchQuery : "",
  });

  const threadDetail = useAtomValue(
    hasThread
      ? environmentThreadDetails.threadAtom(scopeThreadRef(props.environmentId, props.threadId!))
      : EMPTY_DETAIL_ATOM,
  );
  const artifacts = hasThread
    ? deriveThreadArtifacts({
        projection: threadDetail?.projection ?? null,
        cwd: props.cwd,
      })
    : [];

  const handlePreviewFile = (relativePath: string) => {
    if (!props.cwd) return;
    preloadWorkspaceFileContents({
      cwd: props.cwd,
      environmentId: props.environmentId,
      relativePath,
      theme: highlightTheme,
    });
  };

  const handleOpenArtifact = (artifact: ThreadArtifactItem) => {
    if (props.onOpenArtifact) {
      props.onOpenArtifact(artifact);
      return;
    }
    if (!props.threadId) return;
    if (artifact.source.kind === "html_render") {
      navigation.navigate("ThreadAttachment", {
        environmentId: String(props.environmentId),
        threadId: String(props.threadId),
        attachmentId: artifact.source.render.attachmentId,
        name: htmlRenderFileName(artifact.source.render.title),
        mimeType: "text/html",
        sizeBytes: "0",
        htmlRender: "1",
      });
      return;
    }
    if (artifact.source.kind === "attachment_markdown") {
      navigation.navigate("ThreadAttachment", {
        environmentId: String(props.environmentId),
        threadId: String(props.threadId),
        attachmentId: artifact.source.attachmentId,
        name: artifact.source.name,
        mimeType: artifact.source.mimeType,
        sizeBytes: String(artifact.source.sizeBytes),
      });
      return;
    }
    navigation.navigate("ThreadFile", {
      environmentId: String(props.environmentId),
      threadId: String(props.threadId),
      path: fileRoutePathSegments(artifact.source.relativePath),
      mode: "preview",
    });
  };

  const showSegmentedTabs = hasThread && hasWorkspace;
  const tabFadeIn = reducedMotion
    ? undefined
    : FadeIn.duration(150).reduceMotion(ReduceMotion.System);

  const fileTree = (
    <FileTreeBrowser
      key={workspaceKey}
      disableTopInset={showSegmentedTabs}
      revealSelection={entriesQuery.revealSelection}
      expandedPaths={entriesQuery.expandedPaths}
      setExpandedPaths={entriesQuery.setExpandedPaths}
      entries={entriesQuery.entries}
      loadingDirectories={entriesQuery.loadingDirectories}
      onLoadDirectory={entriesQuery.loadDirectory}
      error={
        canReadFiles
          ? entriesQuery.error
          : fileAccess.isPending
            ? null
            : (fileAccess.error ?? gt`This connection cannot read host files.`)
      }
      isPending={fileAccess.isPending || entriesQuery.isPending}
      isRefreshing={entriesQuery.isRefreshing}
      searchQuery={searchQuery}
      searchResultPaths={entriesQuery.searchResultPaths}
      searchTruncated={entriesQuery.searchTruncated}
      selectedPath={props.selectedPath ?? entriesQuery.selectedPath}
      onPreviewFile={handlePreviewFile}
      onRefresh={entriesQuery.refresh}
      onSelectFile={(path) => {
        entriesQuery.selectPath(path);
        props.onSelectFile(path);
      }}
    />
  );

  return (
    <SheetPane>
      <AppBar
        title={
          activeTab === "artifacts"
            ? gt`Artifacts`
            : gt({ context: "screen title, workspace files" })`Files`
        }
        subtitle={props.projectName}
        search={{
          value: searchQuery,
          onChangeText: setSearchQuery,
          placeholder: activeTab === "artifacts" ? gt`Search artifacts` : gt`Search files`,
        }}
        refresh={
          activeTab === "files" && hasWorkspace
            ? { accessibilityLabel: gt`Refresh files`, onPress: entriesQuery.refresh }
            : undefined
        }
      />
      <ScreenContent insetHorizontal>
        {showSegmentedTabs ? (
          <View
            style={{ paddingTop: headerInset > 0 ? headerInset + 4 : 6 }}
            className="border-b border-border/60 px-3 pb-2.5"
          >
            <View
              className={cn(
                "flex-row items-center gap-1 rounded-xl p-1",
                isDark ? "bg-white/[0.06]" : "bg-black/[0.05]",
              )}
            >
              <Pressable
                testID="drawer-tab-files"
                accessibilityRole="tab"
                accessibilityState={{ selected: activeTab === "files" }}
                onPress={() => setActiveTab("files")}
                className={cn(
                  "flex-1 flex-row items-center justify-center gap-1.5 rounded-lg py-1.5",
                  activeTab === "files"
                    ? isDark
                      ? "bg-[#1E293B]"
                      : "bg-white shadow-xs"
                    : "bg-transparent",
                )}
              >
                <SymbolView
                  name="folder"
                  size={13}
                  tintColor={activeTab === "files" ? "#3B82F6" : undefined}
                  tintColorClassName={activeTab === "files" ? undefined : "accent-foreground-muted"}
                />
                <Text
                  className={cn(
                    "font-t3-bold text-xs",
                    activeTab === "files" ? "text-foreground" : "text-foreground-muted",
                  )}
                >
                  {gt({ context: "screen title, workspace files" })`Files`}
                </Text>
              </Pressable>

              <Pressable
                testID="drawer-tab-artifacts"
                accessibilityRole="tab"
                accessibilityState={{ selected: activeTab === "artifacts" }}
                onPress={() => setActiveTab("artifacts")}
                className={cn(
                  "flex-1 flex-row items-center justify-center gap-1.5 rounded-lg py-1.5",
                  activeTab === "artifacts"
                    ? isDark
                      ? "bg-[#1E293B]"
                      : "bg-white shadow-xs"
                    : "bg-transparent",
                )}
              >
                <SymbolView
                  name="doc.text"
                  size={13}
                  tintColor={activeTab === "artifacts" ? "#3B82F6" : undefined}
                  tintColorClassName={
                    activeTab === "artifacts" ? undefined : "accent-foreground-muted"
                  }
                />
                <Text
                  className={cn(
                    "font-t3-bold text-xs",
                    activeTab === "artifacts" ? "text-foreground" : "text-foreground-muted",
                  )}
                >
                  {gt`Artifacts`}
                </Text>
                {artifacts.length > 0 ? (
                  <View
                    className={cn(
                      "min-w-[18px] items-center justify-center rounded-full px-1.5 py-0.5",
                      activeTab === "artifacts"
                        ? "bg-blue-600"
                        : isDark
                          ? "bg-blue-500/20"
                          : "bg-blue-500/15",
                    )}
                  >
                    <Text
                      className={cn(
                        "font-t3-bold text-[10px] leading-3 tabular-nums",
                        activeTab === "artifacts" ? "text-white" : "text-blue-400",
                      )}
                    >
                      {artifacts.length}
                    </Text>
                  </View>
                ) : null}
              </Pressable>
            </View>
          </View>
        ) : null}

        {activeTab === "artifacts" && hasThread ? (
          <Animated.View key="artifacts-tab" entering={tabFadeIn} className="flex-1">
            <ThreadArtifactsBrowser
              environmentId={props.environmentId}
              threadId={props.threadId!}
              artifacts={artifacts}
              searchQuery={searchQuery}
              onOpenArtifact={handleOpenArtifact}
            />
          </Animated.View>
        ) : (
          <Animated.View key="files-tab" entering={tabFadeIn} className="flex-1">
            {fileTree}
          </Animated.View>
        )}
      </ScreenContent>
    </SheetPane>
  );
}
