import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  selectEnvironmentQueryData,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthFilesystemReadScope,
  MessageId,
  type EnvironmentId,
  type OrchestrationV2ThreadShell,
  type ProviderInteractionMode,
  type RuntimeMode,
  type ThreadId,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { T, useGT, useMessages } from "gt-react-native";
import { type ComponentRef, useEffect, useRef, useState } from "react";
import {
  Keyboard,
  Pressable,
  ScrollView,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, { FadeIn, FadeOut, ReduceMotion, useReducedMotion } from "react-native-reanimated";
import Svg, { Circle, Path } from "react-native-svg";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { cn } from "../../lib/cn";
import { useAssetUrlState } from "../../state/assets";
import { useMediaActions } from "../../state/mediaActions";
import { useEnvironmentScope } from "../../state/session";
import {
  childThreadApprovalsAtom,
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  deriveTaskDetailFromProjection,
  deriveTasksFromThreadProjection,
  filterTasks,
  formatTaskBytes,
  formatTaskSummaryHeadline,
  resolveEffectiveTaskDetail,
  resolveEffectiveTasks,
  resolveOutputAvailability,
  resolveTaskMotionDurationMs,
  resolveTaskReplyTarget,
  summarizeTaskCounts,
  taskStatusLabel,
  type TaskApprovalItem,
  type TaskDetail,
  type TaskItem,
  type TaskManagerDetailTab,
  type TaskManagerFilter,
  type TaskOutputItem,
  type TaskQuestionItem,
  type TaskStatus,
} from "./taskManagerModel";
import { taskManagerEnvironment } from "./taskManagerEnvironment";
import {
  setDesignatedManagerThreadId,
  taskManagerStore,
  useDesignatedManagerThreadId,
  useTaskManagerUiState,
} from "./taskManagerStore";

const LAUNCHER_SIZE = 44;
const RING_RADIUS = 19.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const T3_BLUE = "#2563EB";
const T3_BLUE_LIGHT = "#3B82F6";

const EMPTY_DETAIL_ATOM = Atom.make(null).pipe(Atom.withLabel("mobile-task-manager:empty-detail"));
const EMPTY_APPROVALS_ATOM = Atom.make([]).pipe(
  Atom.withLabel("mobile-task-manager:empty-approvals"),
);
const EMPTY_LIVE_TASK_DETAIL_ATOM = Atom.make<AsyncResult.AsyncResult<TaskDetail | null, unknown>>(
  AsyncResult.success(null),
).pipe(Atom.withLabel("mobile-task-manager:empty-live-detail"));

function StackedLayersGlyph({ size, color }: { readonly size: number; readonly color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 3L3 7.5L12 12L21 7.5L12 3Z"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M3 12L12 16.5L21 12"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M3 16.5L12 21L21 16.5"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export interface FloatingTaskManagerProps {
  readonly environmentId: EnvironmentId;
  readonly currentThreadId: ThreadId;
  readonly currentThreadTitle: string;
  readonly currentThreadRuntimeMode: RuntimeMode;
  readonly currentThreadInteractionMode: ProviderInteractionMode;
  readonly canOperateThread: boolean;
  readonly connectionPhase: EnvironmentConnectionPhase;
  readonly top: number;
  readonly bottomInset: number;
  readonly keyboardHeight?: number;
}

export function FloatingTaskManager(props: FloatingTaskManagerProps) {
  const gt = useGT();
  const m = useMessages();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const navigation = useNavigation();
  const reducedMotion = useReducedMotion();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const canReadHostFiles = useEnvironmentScope(props.environmentId, AuthFilesystemReadScope);

  const uiState = useTaskManagerUiState(props.environmentId);
  const designatedManagerId = useDesignatedManagerThreadId(props.environmentId);
  const effectiveManagerThreadId = designatedManagerId ?? props.currentThreadId;
  const isCurrentThreadManager = designatedManagerId === props.currentThreadId;
  const isViewingDifferentThread =
    designatedManagerId !== null && designatedManagerId !== props.currentThreadId;

  const managerRef = scopeThreadRef(props.environmentId, effectiveManagerThreadId);
  const managerDetail = useAtomValue(environmentThreadDetails.threadAtom(managerRef));
  const managerShell = useAtomValue(environmentThreadShells.threadShellAtom(managerRef));
  const allShells = useAtomValue(environmentThreadShells.liveNavigationThreadShellsAtom);
  const childApprovals = useAtomValue(
    effectiveManagerThreadId ? childThreadApprovalsAtom(managerRef) : EMPTY_APPROVALS_ATOM,
  );

  const childShellsById = new Map<ThreadId, OrchestrationV2ThreadShell>();
  for (const shell of allShells) {
    if (shell.environmentId === props.environmentId) {
      childShellsById.set(shell.id, shell.source);
    }
  }

  const offline = props.connectionPhase !== "connected";
  const liveEventsResult = useAtomValue(
    taskManagerEnvironment.eventsSubscriptionAtom({
      environmentId: props.environmentId,
      input: { managerThreadId: effectiveManagerThreadId },
    }),
  );
  const livePanelState = selectEnvironmentQueryData(liveEventsResult);
  const fallbackTasks = deriveTasksFromThreadProjection(
    {
      managerThreadId: effectiveManagerThreadId,
      projection: managerDetail?.projection ?? null,
      pendingBackgroundTasks: managerShell?.pendingBackgroundTasks,
      childShellsById,
      childApprovals,
      connectionPhase: props.connectionPhase,
    },
    m,
  );
  const tasks = resolveEffectiveTasks(livePanelState, fallbackTasks, offline);

  const counts = summarizeTaskCounts(tasks);
  const activeDetailView = uiState.view.kind === "detail" ? uiState.view : null;
  const selectedTask =
    activeDetailView === null
      ? null
      : (tasks.find((task) => task.taskId === activeDetailView.taskId) ?? null);

  const selectedChildRef =
    uiState.open && selectedTask?.childThreadId
      ? scopeThreadRef(props.environmentId, selectedTask.childThreadId)
      : null;
  const selectedChildDetail = useAtomValue(
    selectedChildRef ? environmentThreadDetails.threadAtom(selectedChildRef) : EMPTY_DETAIL_ATOM,
  );
  const liveDetailResult = useAtomValue(
    uiState.open && selectedTask !== null
      ? taskManagerEnvironment.taskDetailQueryAtom({
          environmentId: props.environmentId,
          input: {
            managerThreadId: selectedTask.managerThreadId,
            taskId: selectedTask.taskId,
          },
        })
      : EMPTY_LIVE_TASK_DETAIL_ATOM,
  );
  const liveDetail = selectEnvironmentQueryData(liveDetailResult);

  const fallbackTaskDetail: TaskDetail | null = selectedTask
    ? deriveTaskDetailFromProjection(
        {
          task: selectedTask,
          childProjection: selectedChildDetail?.projection ?? null,
          childApprovals,
          canOperateThread: props.canOperateThread,
          offline,
        },
        m,
      )
    : null;
  const liveLastEventSequence = livePanelState?.lastEventSequence ?? 0;
  const taskDetail = resolveEffectiveTaskDetail({
    liveDetail,
    fallbackDetail: fallbackTaskDetail,
    selectedTask,
    liveLastEventSequence,
  });

  const acknowledgeTaskEvents = useAtomCommand(taskManagerEnvironment.acknowledgeEvents, {
    reportFailure: false,
  });
  const lastAckKeyRef = useRef<string | null>(null);
  const detailAckSequence = Math.max(liveLastEventSequence, taskDetail?.lastEventSequence ?? 0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- acknowledges unread task events on the server when a task detail is opened
  useEffect(() => {
    if (!uiState.open || offline || !props.canOperateThread || selectedTask === null) return;
    if (selectedTask.unreadCount <= 0 && detailAckSequence <= 0) return;
    const ackKey = `${props.environmentId}:${selectedTask.managerThreadId}:${selectedTask.taskId}:${detailAckSequence}`;
    if (lastAckKeyRef.current === ackKey) return;
    lastAckKeyRef.current = ackKey;
    void acknowledgeTaskEvents({
      environmentId: props.environmentId,
      input: {
        managerThreadId: selectedTask.managerThreadId,
        taskId: selectedTask.taskId,
        ...(detailAckSequence > 0 ? { upToSequence: detailAckSequence } : {}),
      },
    });
  }, [
    acknowledgeTaskEvents,
    detailAckSequence,
    offline,
    props.canOperateThread,
    props.environmentId,
    selectedTask,
    uiState.open,
  ]);

  const motionDurationMs = resolveTaskMotionDurationMs(reducedMotion, 200);
  const panelEntering =
    motionDurationMs === 0
      ? undefined
      : FadeIn.duration(motionDurationMs).reduceMotion(ReduceMotion.System);
  const panelExiting =
    motionDurationMs === 0
      ? undefined
      : FadeOut.duration(Math.max(150, motionDurationMs - 40)).reduceMotion(ReduceMotion.System);

  const panelWidth = Math.min(windowWidth - 24, 392);
  const keyboardOffset = props.keyboardHeight ?? 0;
  const availableHeight = Math.max(
    240,
    windowHeight - props.top - LAUNCHER_SIZE - 24 - Math.max(props.bottomInset, keyboardOffset),
  );
  const panelMaxHeight = Math.min(availableHeight, Math.round(windowHeight * 0.62));

  const openThreadById = (threadId: ThreadId) => {
    void Haptics.selectionAsync();
    taskManagerStore.close(props.environmentId);
    if (threadId === props.currentThreadId) return;
    navigation.dispatch(
      StackActions.push("Thread", {
        environmentId: String(props.environmentId),
        threadId: String(threadId),
      }),
    );
  };

  const progressFraction =
    counts.aggregateProgressPercent !== null
      ? counts.aggregateProgressPercent / 100
      : counts.activeCount > 0
        ? 0.35
        : counts.done > 0
          ? 1
          : 0;
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - progressFraction);
  const ringColor =
    counts.needsInput > 0
      ? "#F59E0B"
      : counts.activeCount > 0
        ? T3_BLUE_LIGHT
        : counts.done > 0
          ? "#10B981"
          : isDark
            ? "rgba(148,163,184,0.35)"
            : "rgba(100,116,139,0.35)";

  return (
    <View
      pointerEvents="box-none"
      className="absolute left-3 right-3 z-30"
      style={{ top: props.top }}
      testID="floating-task-manager-root"
    >
      <View pointerEvents="box-none" className="items-start">
        <Pressable
          testID="task-manager-launcher"
          accessibilityRole="button"
          accessibilityLabel={
            counts.badgeCount > 0
              ? gt`Task Manager, ${{ count: counts.badgeCount }} active`
              : gt`Open Task Manager`
          }
          accessibilityHint={gt`Opens the floating task manager`}
          accessibilityState={{ expanded: uiState.open }}
          onPress={() => {
            void Haptics.selectionAsync();
            Keyboard.dismiss();
            taskManagerStore.toggle(props.environmentId);
          }}
          style={{
            width: LAUNCHER_SIZE,
            height: LAUNCHER_SIZE,
            borderRadius: LAUNCHER_SIZE / 2,
            backgroundColor:
              uiState.open || counts.activeCount > 0 || counts.needsInput > 0
                ? isDark
                  ? "#0F1E3A"
                  : "#EFF6FF"
                : isDark
                  ? "#111827"
                  : "#F8FAFC",
            borderWidth: 1,
            borderColor:
              uiState.open || counts.activeCount > 0
                ? "rgba(59, 130, 246, 0.55)"
                : isDark
                  ? "rgba(148, 163, 184, 0.28)"
                  : "rgba(15, 23, 42, 0.14)",
          }}
          className="items-center justify-center shadow-md shadow-black/25 active:opacity-80"
        >
          <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
            <Svg width={LAUNCHER_SIZE} height={LAUNCHER_SIZE}>
              <Circle
                cx={LAUNCHER_SIZE / 2}
                cy={LAUNCHER_SIZE / 2}
                r={RING_RADIUS}
                stroke={isDark ? "rgba(148,163,184,0.18)" : "rgba(15,23,42,0.1)"}
                strokeWidth={2}
                fill="none"
              />
              {progressFraction > 0 ? (
                <Circle
                  cx={LAUNCHER_SIZE / 2}
                  cy={LAUNCHER_SIZE / 2}
                  r={RING_RADIUS}
                  stroke={ringColor}
                  strokeWidth={2.25}
                  strokeDasharray={`${RING_CIRCUMFERENCE} ${RING_CIRCUMFERENCE}`}
                  strokeDashoffset={strokeDashoffset}
                  strokeLinecap="round"
                  rotation={-90}
                  origin={`${LAUNCHER_SIZE / 2}, ${LAUNCHER_SIZE / 2}`}
                  fill="none"
                />
              ) : null}
            </Svg>
          </View>
          <View
            className="size-8 items-center justify-center rounded-full"
            style={{
              backgroundColor:
                counts.activeCount > 0 || uiState.open ? T3_BLUE : isDark ? "#1D4ED8" : T3_BLUE,
            }}
          >
            <StackedLayersGlyph size={16} color="#FFFFFF" />
          </View>
          {counts.badgeCount > 0 ? (
            <View
              testID="task-manager-launcher-badge"
              className="absolute -right-1 -top-1 min-w-[18px] items-center justify-center rounded-full px-1 py-0.5"
              style={{
                backgroundColor: counts.needsInput > 0 ? "#D97706" : T3_BLUE_LIGHT,
                borderWidth: 1.5,
                borderColor: isDark ? "#0B1120" : "#FFFFFF",
              }}
            >
              <Text className="font-t3-bold text-[10px] leading-3 text-white tabular-nums">
                {counts.badgeCount > 99 ? "99+" : counts.badgeCount}
              </Text>
            </View>
          ) : null}
          {offline ? (
            <View
              className="absolute -bottom-0.5 -right-0.5 size-3 rounded-full bg-amber-500"
              style={{ borderWidth: 1.5, borderColor: isDark ? "#0B1120" : "#FFFFFF" }}
            />
          ) : null}
        </Pressable>

        {uiState.open ? (
          <Animated.View
            testID="task-manager-panel"
            entering={panelEntering}
            exiting={panelExiting}
            style={{
              width: panelWidth,
              maxHeight: panelMaxHeight,
              marginTop: 8,
              backgroundColor: isDark ? "rgba(13, 19, 33, 0.96)" : "rgba(255, 255, 255, 0.97)",
              borderColor: isDark ? "rgba(59, 130, 246, 0.28)" : "rgba(37, 99, 235, 0.22)",
              borderWidth: 1,
            }}
            className="overflow-hidden rounded-2xl shadow-lg shadow-black/35"
          >
            {activeDetailView !== null && taskDetail !== null ? (
              <Animated.View
                key={`detail:${taskDetail.task.taskId}`}
                entering={panelEntering}
                exiting={panelExiting}
                className="flex-shrink"
              >
                <TaskDetailPanelView
                  environmentId={props.environmentId}
                  detail={taskDetail}
                  activeTab={activeDetailView.tab}
                  isDark={isDark}
                  offline={offline}
                  canOperateThread={props.canOperateThread}
                  canReadHostFiles={canReadHostFiles}
                  onBack={() => taskManagerStore.backToList(props.environmentId)}
                  onSelectTab={(tab) => taskManagerStore.setTab(props.environmentId, tab)}
                  onOpenFullThread={openThreadById}
                />
              </Animated.View>
            ) : (
              <Animated.View
                key="list"
                entering={panelEntering}
                exiting={panelExiting}
                className="flex-shrink"
              >
                <TaskListPanelView
                  isCurrentThreadManager={isCurrentThreadManager}
                  isViewingDifferentThread={isViewingDifferentThread}
                  tasks={tasks}
                  counts={counts}
                  filter={uiState.filter}
                  searchQuery={uiState.searchQuery}
                  savedScrollOffset={uiState.listScrollOffset}
                  isDark={isDark}
                  offline={offline}
                  onSelectTask={(taskId, tab) =>
                    taskManagerStore.selectTask(props.environmentId, taskId, tab)
                  }
                  onChangeFilter={(filter) =>
                    taskManagerStore.setFilter(props.environmentId, filter)
                  }
                  onChangeSearch={(query) =>
                    taskManagerStore.setSearchQuery(props.environmentId, query)
                  }
                  onScrollOffsetChange={(offset) =>
                    taskManagerStore.setListScrollOffset(props.environmentId, offset)
                  }
                  onOpenManagerThread={() => openThreadById(effectiveManagerThreadId)}
                  onPinCurrentAsManager={() =>
                    setDesignatedManagerThreadId(
                      props.environmentId,
                      isCurrentThreadManager ? null : props.currentThreadId,
                    )
                  }
                  onClose={() => taskManagerStore.close(props.environmentId)}
                />
              </Animated.View>
            )}
          </Animated.View>
        ) : null}
      </View>
    </View>
  );
}

function TaskListPanelView(props: {
  readonly isCurrentThreadManager: boolean;
  readonly isViewingDifferentThread: boolean;
  readonly tasks: ReadonlyArray<TaskItem>;
  readonly counts: ReturnType<typeof summarizeTaskCounts>;
  readonly filter: TaskManagerFilter;
  readonly searchQuery: string;
  readonly savedScrollOffset: number;
  readonly isDark: boolean;
  readonly offline: boolean;
  readonly onSelectTask: (taskId: TaskItem["taskId"], tab?: TaskManagerDetailTab) => void;
  readonly onChangeFilter: (filter: TaskManagerFilter) => void;
  readonly onChangeSearch: (query: string) => void;
  readonly onScrollOffsetChange: (offset: number) => void;
  readonly onOpenManagerThread: () => void;
  readonly onPinCurrentAsManager: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [searchOpen, setSearchOpen] = useState(props.searchQuery.length > 0);
  const [menuOpen, setMenuOpen] = useState(false);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const restoredRef = useRef(false);

  const visibleTasks = filterTasks(props.tasks, props.filter, props.searchQuery);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores the saved list scroll position once when returning from detail view
  useEffect(() => {
    if (restoredRef.current || props.savedScrollOffset <= 0) return;
    restoredRef.current = true;
    const frame = requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ y: props.savedScrollOffset, animated: false });
    });
    return () => cancelAnimationFrame(frame);
  }, [props.savedScrollOffset]);

  const filters: ReadonlyArray<{ readonly id: TaskManagerFilter; readonly label: string }> = [
    { id: "all", label: gt`All` },
    { id: "needs_input", label: gt`Needs Input` },
    { id: "running", label: gt`Running` },
    { id: "done", label: gt`Done` },
    { id: "failed", label: gt`Failed` },
  ];

  return (
    <View testID="task-manager-list-view" className="flex-shrink">
      <View className="flex-row items-center gap-2 border-b border-border/60 px-3.5 py-2.5">
        <View
          className="size-7 items-center justify-center rounded-full"
          style={{ backgroundColor: T3_BLUE }}
        >
          <StackedLayersGlyph size={14} color="#FFFFFF" />
        </View>
        <View className="min-w-0 flex-1">
          <View className="flex-row items-baseline gap-2">
            <Text className="font-t3-bold text-sm text-foreground">
              <T>Tasks</T>
            </Text>
            <Text className="shrink text-xs text-foreground-muted" numberOfLines={1}>
              {formatTaskSummaryHeadline(props.counts, m)}
            </Text>
          </View>
          {props.isViewingDifferentThread ? (
            <Pressable onPress={props.onOpenManagerThread} className="mt-0.5 self-start">
              <Text className="text-[11px] font-t3-medium text-blue-400">
                <T>Scoped to Main Manager · Open manager</T>
              </Text>
            </Pressable>
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Search tasks`}
          hitSlop={6}
          onPress={() => setSearchOpen((value) => !value)}
          className="size-7 items-center justify-center rounded-full active:opacity-70"
        >
          <SymbolView
            name="magnifyingglass"
            size={15}
            tintColorClassName="accent-foreground-secondary"
          />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Manager options`}
          hitSlop={6}
          onPress={() => setMenuOpen((value) => !value)}
          className="size-7 items-center justify-center rounded-full active:opacity-70"
        >
          <SymbolView name="ellipsis" size={15} tintColorClassName="accent-foreground-secondary" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Close task manager`}
          hitSlop={6}
          onPress={props.onClose}
          className="size-7 items-center justify-center rounded-full active:opacity-70"
        >
          <SymbolView name="xmark" size={14} tintColorClassName="accent-foreground-secondary" />
        </Pressable>
      </View>

      {menuOpen ? (
        <View className="flex-row flex-wrap items-center gap-2 border-b border-border/50 bg-card/50 px-3.5 py-2">
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              props.onPinCurrentAsManager();
              setMenuOpen(false);
            }}
            className="flex-row items-center gap-1.5 rounded-full border border-blue-500/35 bg-blue-500/10 px-2.5 py-1 active:opacity-70"
          >
            <SymbolView
              name={props.isCurrentThreadManager ? "pin.slash" : "pin"}
              size={12}
              tintColor={T3_BLUE_LIGHT}
            />
            <Text className="font-t3-medium text-xs text-blue-400">
              {props.isCurrentThreadManager ? gt`Unpin Main Manager` : gt`Pin as Main Manager`}
            </Text>
          </Pressable>
          {props.isViewingDifferentThread ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setMenuOpen(false);
                props.onOpenManagerThread();
              }}
              className="flex-row items-center gap-1.5 rounded-full border border-border px-2.5 py-1 active:opacity-70"
            >
              <SymbolView
                name="safari"
                size={12}
                tintColorClassName="accent-foreground-secondary"
              />
              <Text className="font-t3-medium text-xs text-foreground">
                <T>Back to Manager</T>
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {props.offline ? (
        <View className="flex-row items-center gap-1.5 border-b border-amber-500/25 bg-amber-500/10 px-3.5 py-1.5">
          <SymbolView name="wifi.slash" size={12} tintColor="#F59E0B" />
          <Text className="text-xs text-amber-400">
            <T>Offline. Showing last known task state.</T>
          </Text>
        </View>
      ) : null}

      {searchOpen ? (
        <View className="border-b border-border/50 px-3.5 py-2">
          <TextInput
            value={props.searchQuery}
            onChangeText={props.onChangeSearch}
            placeholder={gt`Filter tasks...`}
            placeholderTextColor={props.isDark ? "#94A3B8" : "#64748B"}
            className="rounded-lg border border-border/70 bg-card/60 px-2.5 py-1.5 text-xs text-foreground"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
          />
        </View>
      ) : null}

      {props.tasks.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="flex-row items-center gap-1.5 px-3.5 py-2"
        >
          {filters.map((item) => {
            const selected = props.filter === item.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => props.onChangeFilter(item.id)}
                className={cn(
                  "rounded-full px-2.5 py-1",
                  selected ? "bg-blue-600" : "border border-border/70 bg-card/40",
                )}
              >
                <Text
                  className={cn(
                    "font-t3-medium text-[11px]",
                    selected ? "text-white" : "text-foreground-secondary",
                  )}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      <ScrollView
        ref={scrollRef}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        onScroll={(event) => props.onScrollOffsetChange(event.nativeEvent.contentOffset.y)}
        scrollEventThrottle={32}
        contentContainerClassName="gap-1.5 px-3 pb-3 pt-1"
      >
        {visibleTasks.length === 0 ? (
          <View className="items-center gap-2 py-6">
            <Text className="text-center text-xs text-foreground-muted">
              {props.tasks.length === 0
                ? gt`No delegated tasks yet for this manager thread.`
                : gt`No tasks match the current filter.`}
            </Text>
            {props.tasks.length === 0 && !props.isCurrentThreadManager ? (
              <Pressable
                accessibilityRole="button"
                onPress={props.onPinCurrentAsManager}
                className="rounded-full border border-blue-500/40 bg-blue-500/10 px-3 py-1.5 active:opacity-70"
              >
                <Text className="font-t3-medium text-xs text-blue-400">
                  <T>Pin this thread as Main Manager</T>
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          visibleTasks.map((task) => (
            <TaskListRow
              key={String(task.taskId)}
              task={task}
              isDark={props.isDark}
              onPress={() =>
                props.onSelectTask(
                  task.taskId,
                  task.status === "needs_input" ? "question" : "output",
                )
              }
            />
          ))
        )}
      </ScrollView>
    </View>
  );
}

function TaskStatusBadge(props: { readonly status: TaskStatus }) {
  const m = useMessages();
  const palette =
    props.status === "needs_input"
      ? { bg: "bg-amber-500/15", border: "border-amber-500/40", text: "text-amber-400" }
      : props.status === "running"
        ? { bg: "bg-blue-500/15", border: "border-blue-500/40", text: "text-blue-400" }
        : props.status === "completed"
          ? { bg: "bg-emerald-500/15", border: "border-emerald-500/40", text: "text-emerald-400" }
          : props.status === "failed"
            ? { bg: "bg-rose-500/15", border: "border-rose-500/40", text: "text-rose-400" }
            : { bg: "bg-card/70", border: "border-border", text: "text-foreground-muted" };
  return (
    <View className={cn("rounded-full border px-2 py-0.5", palette.bg, palette.border)}>
      <Text className={cn("font-t3-medium text-[10px]", palette.text)}>
        {taskStatusLabel(props.status, m)}
      </Text>
    </View>
  );
}

function TaskStatusGlyph(props: { readonly status: TaskStatus }) {
  switch (props.status) {
    case "completed":
      return <SymbolView name="checkmark.circle.fill" size={16} tintColor="#10B981" />;
    case "running":
      return (
        <View
          className="size-4 items-center justify-center rounded-full"
          style={{ backgroundColor: T3_BLUE }}
        >
          <SymbolView name="play.fill" size={8} tintColor="#FFFFFF" />
        </View>
      );
    case "needs_input":
      return <SymbolView name="exclamationmark.circle" size={16} tintColor="#F59E0B" />;
    case "failed":
      return <SymbolView name="xmark.circle.fill" size={16} tintColor="#F43F5E" />;
    default:
      return <SymbolView name="clock" size={15} tintColorClassName="accent-foreground-muted" />;
  }
}

function TaskListRow(props: {
  readonly task: TaskItem;
  readonly isDark: boolean;
  readonly onPress: () => void;
}) {
  const m = useMessages();
  const { task } = props;
  const barColor =
    task.status === "completed"
      ? "#10B981"
      : task.status === "failed"
        ? "#F43F5E"
        : task.status === "needs_input"
          ? "#F59E0B"
          : T3_BLUE_LIGHT;
  const subtitle = task.errorMessage ?? task.latestActivity ?? task.model ?? null;

  return (
    <Pressable
      testID={`task-row-${String(task.taskId)}`}
      accessibilityRole="button"
      accessibilityLabel={`${task.title}, ${taskStatusLabel(task.status, m)}`}
      onPress={props.onPress}
      className={cn(
        "gap-1.5 rounded-xl border px-3 py-2.5 active:opacity-80",
        props.isDark ? "border-white/8 bg-white/[0.04]" : "border-black/8 bg-black/[0.025]",
      )}
    >
      <View className="flex-row items-center gap-2">
        <TaskStatusGlyph status={task.status} />
        <Text className="min-w-0 flex-1 font-t3-medium text-xs text-foreground" numberOfLines={1}>
          {task.title}
        </Text>
        <TaskStatusBadge status={task.status} />
        {task.progressPercent !== null ? (
          <Text className="font-t3-medium text-xs tabular-nums text-foreground-secondary">
            {task.progressPercent}%
          </Text>
        ) : null}
        <SymbolView name="chevron.right" size={11} tintColorClassName="accent-foreground-muted" />
      </View>

      {task.progressPercent !== null || task.status === "running" ? (
        <View className="h-1 w-full overflow-hidden rounded-full bg-border/60">
          <View
            className="h-full rounded-full"
            style={{
              width: task.progressPercent !== null ? `${task.progressPercent}%` : "35%",
              backgroundColor: barColor,
              opacity: task.progressPercent !== null ? 1 : 0.65,
            }}
          />
        </View>
      ) : null}

      {subtitle ? (
        <Text className="text-[11px] text-foreground-muted" numberOfLines={1}>
          {subtitle}
        </Text>
      ) : null}
    </Pressable>
  );
}

function TaskDetailPanelView(props: {
  readonly environmentId: EnvironmentId;
  readonly detail: TaskDetail;
  readonly activeTab: TaskManagerDetailTab;
  readonly isDark: boolean;
  readonly offline: boolean;
  readonly canOperateThread: boolean;
  readonly canReadHostFiles: boolean;
  readonly onBack: () => void;
  readonly onSelectTab: (tab: TaskManagerDetailTab) => void;
  readonly onOpenFullThread: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { task, outputs, logs, questions, approvals } = props.detail;
  const navigation = useNavigation();
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);
  const [replyNotice, setReplyNotice] = useState<string | null>(null);
  const [detailMenuOpen, setDetailMenuOpen] = useState(false);

  const replyToTask = useAtomCommand(taskManagerEnvironment.replyToTask, { reportFailure: false });
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const resolveApproval = useAtomCommand(taskManagerEnvironment.resolveApproval, {
    reportFailure: false,
  });
  const answerQuestion = useAtomCommand(taskManagerEnvironment.answerQuestion, {
    reportFailure: false,
  });

  const replyTarget = resolveTaskReplyTarget(task, m);
  const questionBadgeCount = approvals.length + questions.length;

  const handleSendReply = async () => {
    const trimmed = replyText.trim();
    if (!trimmed || sending || !replyTarget.addressable || !props.canOperateThread) return;
    setSending(true);
    setReplyNotice(gt`Queued…`);
    const messageId = MessageId.make(
      `task-reply-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    );
    const result = await replyToTask({
      environmentId: props.environmentId,
      input: {
        managerThreadId: task.managerThreadId,
        taskId: task.taskId,
        text: trimmed,
        mode: replyTarget.dispatchMode,
        messageId,
      },
    });
    setSending(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const failure = squashAtomCommandFailure(result);
        setReplyNotice(failure instanceof Error ? failure.message : gt`Could not send reply.`);
      }
      return;
    }
    setReplyText("");
    setReplyNotice(result.value.deliveryState === "queued" ? gt`Queued…` : gt`Delivered to task`);
  };

  const handleStopTask = async () => {
    if (!props.canOperateThread || task.childThreadId === null) return;
    setDetailMenuOpen(false);
    const result = await interruptTurn({
      environmentId: props.environmentId,
      input: { threadId: task.childThreadId },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Dialog.alert(gt`Could not stop task`);
    }
  };

  const tabs: ReadonlyArray<{
    readonly id: TaskManagerDetailTab;
    readonly label: string;
    readonly icon: "play" | "terminal" | "questionmark.bubble";
  }> = [
    { id: "output", label: gt`Output (${{ count: outputs.length }})`, icon: "play" },
    { id: "logs", label: gt`Logs`, icon: "terminal" },
    {
      id: "question",
      label:
        questionBadgeCount > 0 ? gt`Question (${{ count: questionBadgeCount }})` : gt`Question`,
      icon: "questionmark.bubble",
    },
  ];

  return (
    <View testID="task-manager-detail-view" className="flex-shrink">
      <View className="flex-row items-center gap-2 border-b border-border/60 px-3 py-2.5">
        <Pressable
          testID="task-manager-back-button"
          accessibilityRole="button"
          accessibilityLabel={gt`Back to task list`}
          hitSlop={8}
          onPress={props.onBack}
          className="size-7 items-center justify-center rounded-full active:opacity-70"
        >
          <SymbolView name="chevron.left" size={16} tintColorClassName="accent-foreground" />
        </Pressable>
        <View className="min-w-0 flex-1">
          <Text className="font-t3-bold text-sm text-foreground" numberOfLines={1}>
            {task.title}
          </Text>
          <View className="mt-0.5 flex-row items-center gap-1.5">
            <View
              className="size-2 rounded-full"
              style={{
                backgroundColor:
                  task.status === "completed"
                    ? "#10B981"
                    : task.status === "failed"
                      ? "#F43F5E"
                      : task.status === "needs_input"
                        ? "#F59E0B"
                        : T3_BLUE_LIGHT,
              }}
            />
            <Text className="text-[11px] text-foreground-secondary">
              {taskStatusLabel(task.status, m)}
              {task.progressPercent !== null ? ` · ${task.progressPercent}%` : ""}
              {task.model ? ` · ${task.model}` : ""}
            </Text>
          </View>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Task actions`}
          hitSlop={6}
          onPress={() => setDetailMenuOpen((value) => !value)}
          className="size-7 items-center justify-center rounded-full active:opacity-70"
        >
          <SymbolView name="ellipsis" size={15} tintColorClassName="accent-foreground-secondary" />
        </Pressable>
      </View>

      {detailMenuOpen ? (
        <View className="flex-row flex-wrap items-center gap-2 border-b border-border/50 bg-card/50 px-3 py-2">
          {task.childThreadId !== null ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setDetailMenuOpen(false);
                props.onOpenFullThread(task.childThreadId!);
              }}
              className="flex-row items-center gap-1.5 rounded-full border border-blue-500/35 bg-blue-500/10 px-2.5 py-1 active:opacity-70"
            >
              <SymbolView name="safari" size={12} tintColor={T3_BLUE_LIGHT} />
              <Text className="font-t3-medium text-xs text-blue-400">
                <T>Open full thread</T>
              </Text>
            </Pressable>
          ) : null}
          {props.canOperateThread &&
          task.childThreadId !== null &&
          (task.status === "running" ||
            task.status === "queued" ||
            task.status === "needs_input") ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => void handleStopTask()}
              className="flex-row items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 active:opacity-70"
            >
              <SymbolView name="stop.fill" size={11} tintColor="#F43F5E" />
              <Text className="font-t3-medium text-xs text-rose-400">
                <T>Stop task</T>
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View className="flex-row items-center gap-1.5 border-b border-border/50 px-3 py-2">
        {tabs.map((tab) => {
          const selected = props.activeTab === tab.id;
          return (
            <Pressable
              key={tab.id}
              testID={`task-detail-tab-${tab.id}`}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => props.onSelectTab(tab.id)}
              className={cn(
                "flex-1 flex-row items-center justify-center gap-1 rounded-full border px-2 py-1.5",
                selected ? "border-blue-500/60 bg-blue-600/20" : "border-transparent bg-card/30",
              )}
            >
              <SymbolView
                name={tab.icon}
                size={12}
                tintColor={selected ? T3_BLUE_LIGHT : undefined}
                tintColorClassName={selected ? undefined : "accent-foreground-muted"}
              />
              <Text
                className={cn(
                  "font-t3-medium text-[11px]",
                  selected ? "text-blue-300" : "text-foreground-secondary",
                )}
                numberOfLines={1}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <ScrollView
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        className="max-h-72"
        contentContainerClassName="gap-2 px-3 py-2.5"
      >
        {props.activeTab === "output" ? (
          outputs.length === 0 ? (
            <Text className="py-5 text-center text-xs text-foreground-muted">
              <T>No outputs generated by this task yet.</T>
            </Text>
          ) : (
            outputs.map((output) => (
              <MobileTaskOutputCard
                key={output.id}
                environmentId={props.environmentId}
                output={output}
                offline={props.offline}
                canReadHostFiles={props.canReadHostFiles}
                isDark={props.isDark}
                onOpen={() => {
                  if (output.attachmentId) {
                    navigation.navigate("ThreadAttachment", {
                      environmentId: String(props.environmentId),
                      threadId: String(output.threadId),
                      attachmentId: output.attachmentId,
                      name: output.name,
                      mimeType: output.mimeType ?? "application/octet-stream",
                      sizeBytes: String(output.sizeBytes ?? 0),
                      ...(output.mimeType === "text/html" ? { htmlRender: "1" } : {}),
                    });
                    return;
                  }
                  if (output.relativePath) {
                    navigation.navigate("ThreadFile", {
                      environmentId: String(props.environmentId),
                      threadId: String(output.threadId),
                      path: output.relativePath.split(/[\\/]/u).filter(Boolean),
                    });
                  }
                }}
                onReferenceInReply={() =>
                  setReplyText((current) =>
                    current.trim().length > 0
                      ? `${current} ${output.name}`
                      : gt`Regarding ${{ name: output.name }}: `,
                  )
                }
              />
            ))
          )
        ) : props.activeTab === "logs" ? (
          logs.length === 0 ? (
            <Text className="py-5 text-center text-xs text-foreground-muted">
              <T>No logs recorded yet.</T>
            </Text>
          ) : (
            logs.map((entry) => (
              <View
                key={entry.id}
                className="gap-0.5 rounded-lg border border-border/50 bg-card/30 px-2.5 py-2"
              >
                <Text
                  className={cn(
                    "font-t3-medium text-xs",
                    entry.level === "error" ? "text-rose-400" : "text-foreground",
                  )}
                >
                  {entry.summary}
                </Text>
                {entry.detail ? (
                  <Text className="font-mono text-[11px] text-foreground-muted" numberOfLines={2}>
                    {entry.detail}
                  </Text>
                ) : null}
              </View>
            ))
          )
        ) : approvals.length === 0 && questions.length === 0 ? (
          <Text className="py-5 text-center text-xs text-foreground-muted">
            <T>No open questions or approvals.</T>
          </Text>
        ) : (
          <>
            {approvals.map((approval) => (
              <MobileTaskApprovalCard
                key={String(approval.requestId)}
                approval={approval}
                onDecision={async (decision) => {
                  const result = await resolveApproval({
                    environmentId: props.environmentId,
                    input: {
                      managerThreadId: task.managerThreadId,
                      taskId: approval.taskId,
                      requestId: approval.requestId,
                      decision,
                    },
                  });
                  if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
                    Dialog.alert(gt`Could not submit approval`);
                  }
                }}
              />
            ))}
            {questions.map((question) => (
              <MobileTaskQuestionCard
                key={String(question.requestId)}
                questionItem={question}
                onSubmit={async (answers) => {
                  const result = await answerQuestion({
                    environmentId: props.environmentId,
                    input: {
                      managerThreadId: task.managerThreadId,
                      taskId: question.taskId,
                      requestId: question.requestId,
                      answers,
                    },
                  });
                  if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
                    Dialog.alert(gt`Could not submit answer`);
                  }
                }}
              />
            ))}
          </>
        )}
      </ScrollView>

      <View className="border-t border-border/60 px-3 py-2">
        {replyNotice ? (
          <Text className="mb-1 text-[11px] text-foreground-muted">{replyNotice}</Text>
        ) : null}
        <View className="flex-row items-center gap-2">
          <TextInput
            testID="task-manager-reply-input"
            value={replyText}
            onChangeText={setReplyText}
            editable={replyTarget.addressable && props.canOperateThread && !sending}
            placeholder={replyTarget.addressable ? gt`Reply to this task...` : replyTarget.reason}
            placeholderTextColor={props.isDark ? "#94A3B8" : "#64748B"}
            className="flex-1 rounded-full border border-border/70 bg-card/60 px-3 py-2 text-xs text-foreground"
            returnKeyType="send"
            onSubmitEditing={() => void handleSendReply()}
          />
          <Pressable
            testID="task-manager-reply-send"
            accessibilityRole="button"
            accessibilityLabel={gt`Send reply to task`}
            disabled={
              !replyTarget.addressable ||
              !props.canOperateThread ||
              sending ||
              replyText.trim().length === 0
            }
            onPress={() => void handleSendReply()}
            style={{
              backgroundColor:
                replyTarget.addressable && replyText.trim().length > 0 && !sending
                  ? T3_BLUE
                  : props.isDark
                    ? "rgba(148,163,184,0.2)"
                    : "rgba(15,23,42,0.12)",
            }}
            className="size-8 items-center justify-center rounded-full active:opacity-80"
          >
            <SymbolView name="arrow.up" size={14} tintColor="#FFFFFF" />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function MobileTaskOutputCard(props: {
  readonly environmentId: EnvironmentId;
  readonly output: TaskOutputItem;
  readonly offline: boolean;
  readonly canReadHostFiles: boolean;
  readonly isDark: boolean;
  readonly onOpen: () => void;
  readonly onReferenceInReply: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { output } = props;
  const availability = resolveOutputAvailability(
    output,
    {
      offline: props.offline,
      canReadHostFiles: props.canReadHostFiles,
      canShare: true,
    },
    m,
  );
  const assetState = useAssetUrlState(
    props.environmentId,
    availability.canOpen && output.assetResource ? output.assetResource : null,
  );
  const mediaSource = output.assetResource
    ? {
        environmentId: props.environmentId,
        threadId: output.threadId,
        resource: output.assetResource,
        name: output.name,
        mimeType: output.mimeType ?? "application/octet-stream",
      }
    : undefined;
  const mediaActions = useMediaActions(mediaSource);
  const sizeLabel = formatTaskBytes(output.sizeBytes);
  const metaText = [output.mimeType, sizeLabel].filter(Boolean).join(" · ");

  return (
    <View
      className={cn(
        "flex-row items-center gap-2.5 rounded-xl border p-2",
        props.isDark ? "border-white/8 bg-white/[0.04]" : "border-black/8 bg-black/[0.025]",
      )}
    >
      <View className="h-12 w-16 items-center justify-center overflow-hidden rounded-lg bg-black/30">
        {output.kind === "image" && assetState._tag === "Success" ? (
          <Image
            source={{ uri: assetState.url }}
            style={{ width: 64, height: 48 }}
            contentFit="cover"
          />
        ) : (
          <SymbolView
            name={
              output.kind === "image" ? "photo" : output.kind === "video" ? "play.fill" : "doc.text"
            }
            size={18}
            tintColorClassName="accent-foreground-secondary"
          />
        )}
      </View>
      <View className="min-w-0 flex-1 gap-1">
        <Text className="font-t3-medium text-xs text-foreground" numberOfLines={1}>
          {output.name}
        </Text>
        <Text className="text-[11px] text-foreground-muted" numberOfLines={1}>
          {availability.reason ?? (metaText || output.kind)}
        </Text>
        <View className="flex-row items-center gap-3 pt-0.5">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Download ${{ name: output.name }}`}
            disabled={!availability.canDownload || mediaActions.saving}
            onPress={() => {
              if (output.kind === "image" || output.kind === "video") {
                void mediaActions.saveToLibrary();
              } else {
                void mediaActions.share();
              }
            }}
            className={cn("p-1", !availability.canDownload && "opacity-35")}
          >
            <SymbolView
              name="tray.and.arrow.down"
              size={14}
              tintColorClassName="accent-foreground-secondary"
            />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Share ${{ name: output.name }}`}
            disabled={!availability.canShare || mediaActions.sharing}
            onPress={() => void mediaActions.share()}
            className={cn("p-1", !availability.canShare && "opacity-35")}
          >
            <SymbolView
              name="square.and.arrow.up"
              size={14}
              tintColorClassName="accent-foreground-secondary"
            />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Open ${{ name: output.name }}`}
            disabled={!availability.canOpen}
            onPress={props.onOpen}
            className={cn("p-1", !availability.canOpen && "opacity-35")}
          >
            <SymbolView name="safari" size={14} tintColorClassName="accent-foreground-secondary" />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Reference ${{ name: output.name }} in reply`}
            onPress={props.onReferenceInReply}
            className="p-1"
          >
            <SymbolView
              name="arrow.uturn.forward"
              size={13}
              tintColorClassName="accent-foreground-muted"
            />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function MobileTaskApprovalCard(props: {
  readonly approval: TaskApprovalItem;
  readonly onDecision: (decision: "accept" | "decline") => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <View className="gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-2.5">
      <Text className="font-t3-bold text-xs text-foreground">{props.approval.title}</Text>
      {props.approval.detail ? (
        <Text className="font-mono text-[11px] text-foreground-secondary" numberOfLines={3}>
          {props.approval.detail}
        </Text>
      ) : null}
      <View className="flex-row items-center gap-2">
        <Pressable
          accessibilityRole="button"
          disabled={!props.approval.canApprove || busy}
          onPress={async () => {
            setBusy(true);
            await props.onDecision("accept");
            setBusy(false);
          }}
          className={cn(
            "rounded-lg bg-blue-600 px-3 py-1.5 active:opacity-80",
            (!props.approval.canApprove || busy) && "opacity-40",
          )}
        >
          <Text className="font-t3-medium text-xs text-white">
            <T>Approve</T>
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={!props.approval.canApprove || busy}
          onPress={async () => {
            setBusy(true);
            await props.onDecision("decline");
            setBusy(false);
          }}
          className={cn(
            "rounded-lg border border-border px-3 py-1.5 active:opacity-80",
            (!props.approval.canApprove || busy) && "opacity-40",
          )}
        >
          <Text className="font-t3-medium text-xs text-foreground">
            <T>Decline</T>
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function MobileTaskQuestionCard(props: {
  readonly questionItem: TaskQuestionItem;
  readonly onSubmit: (answers: Record<string, string>) => Promise<void>;
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  return (
    <View className="gap-2 rounded-xl border border-blue-500/35 bg-blue-500/10 p-2.5">
      {props.questionItem.questions.map((question) => (
        <View key={question.id} className="gap-1.5">
          <Text className="font-t3-bold text-xs text-foreground">{question.question}</Text>
          <View className="flex-row flex-wrap gap-1.5">
            {question.options.map((option) => {
              const selected = answers[question.id] === option.label;
              return (
                <Pressable
                  key={option.label}
                  accessibilityRole="button"
                  disabled={!props.questionItem.canRespond || busy}
                  onPress={() =>
                    setAnswers((current) => ({ ...current, [question.id]: option.label }))
                  }
                  className={cn(
                    "rounded-full border px-2.5 py-1",
                    selected ? "border-blue-500 bg-blue-600" : "border-border bg-card/60",
                  )}
                >
                  <Text
                    className={cn(
                      "text-xs",
                      selected ? "font-t3-medium text-white" : "text-foreground",
                    )}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
      <Pressable
        accessibilityRole="button"
        disabled={!props.questionItem.canRespond || busy || Object.keys(answers).length === 0}
        onPress={async () => {
          setBusy(true);
          await props.onSubmit(answers);
          setBusy(false);
        }}
        className={cn(
          "self-start rounded-lg bg-blue-600 px-3 py-1.5 active:opacity-80",
          (!props.questionItem.canRespond || busy || Object.keys(answers).length === 0) &&
            "opacity-40",
        )}
      >
        <Text className="font-t3-medium text-xs text-white">
          <T>Submit answer</T>
        </Text>
      </Pressable>
    </View>
  );
}
