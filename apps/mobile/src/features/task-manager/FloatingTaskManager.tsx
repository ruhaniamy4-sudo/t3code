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
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeInLeft,
  FadeInRight,
  FadeInUp,
  FadeOut,
  FadeOutLeft,
  FadeOutRight,
  FadeOutUp,
  LinearTransition,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from "react-native-reanimated";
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
  deriveLatestRunStartedAtMs,
  deriveMainThreadActiveTask,
  deriveTaskDetailFromProjection,
  deriveTasksFromThreadProjection,
  filterTasks,
  formatTaskBytes,
  formatTaskSummaryHeadline,
  isMainThreadTaskId,
  partitionStaleDoneTasks,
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
  setActiveMainThreadTaskActivity,
  setDesignatedManagerThreadId,
  taskManagerStore,
  useClearedDoneState,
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

function AnimatedIndeterminateBar(props: {
  readonly color: string;
  readonly isDark: boolean;
  readonly reducedMotion: boolean;
}) {
  const progress = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives GPU-accelerated indeterminate progress shimmer for active running tasks
  useEffect(() => {
    if (props.reducedMotion) {
      progress.set(0.35);
      return;
    }
    progress.set(0);
    progress.set(
      withRepeat(withTiming(1, { duration: 1250, easing: Easing.inOut(Easing.ease) }), -1, false),
    );
  }, [progress, props.reducedMotion]);

  const indicatorStyle = useAnimatedStyle(() => ({
    width: "42%",
    transform: [{ translateX: (progress.value * 2.4 - 0.5) * 140 }],
  }));

  return (
    <View
      className="h-1 w-full overflow-hidden rounded-full"
      style={{ backgroundColor: props.isDark ? "#24324A" : "#E2E8F0" }}
    >
      <Animated.View
        className="h-full rounded-full"
        style={[
          { backgroundColor: props.color },
          props.reducedMotion ? { width: "42%" } : indicatorStyle,
        ]}
      />
    </View>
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
  readonly activeThreadBusy?: boolean;
  readonly isCompacting?: boolean;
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
  const clearedDoneState = useClearedDoneState(props.environmentId, effectiveManagerThreadId);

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
  const delegatedTasks = resolveEffectiveTasks(livePanelState, fallbackTasks, offline);
  const hasActiveDelegatedTasks = delegatedTasks.some(
    (task) =>
      task.status === "running" || task.status === "queued" || task.status === "needs_input",
  );
  const mainThreadTask = deriveMainThreadActiveTask(
    {
      managerThreadId: effectiveManagerThreadId,
      managerShell: managerShell?.source ?? null,
      projection: managerDetail?.projection ?? null,
      fallbackTitle: !isViewingDifferentThread ? props.currentThreadTitle : null,
      activeThreadBusy: !isViewingDifferentThread ? props.activeThreadBusy : undefined,
      isCompacting: !isViewingDifferentThread ? props.isCompacting : undefined,
      hasActiveDelegatedTasks,
      connectionPhase: props.connectionPhase,
    },
    m,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes live main-thread active turn state so the Android Floating Bubble reflects Working/Thinking/tool turns when backgrounded
  useEffect(() => {
    if (mainThreadTask !== null) {
      setActiveMainThreadTaskActivity(props.environmentId, effectiveManagerThreadId, {
        title: mainThreadTask.title,
        subtitle: mainThreadTask.latestActivity,
        needsInput: mainThreadTask.status === "needs_input",
      });
    } else {
      setActiveMainThreadTaskActivity(props.environmentId, effectiveManagerThreadId, null);
    }
    return () => {
      setActiveMainThreadTaskActivity(props.environmentId, effectiveManagerThreadId, null);
    };
  }, [props.environmentId, effectiveManagerThreadId, mainThreadTask]);

  const rawTasks = resolveEffectiveTasks(livePanelState, fallbackTasks, offline, mainThreadTask);
  const latestRunStartedAtMs = deriveLatestRunStartedAtMs({
    managerShell: managerShell?.source ?? null,
    projection: managerDetail?.projection ?? null,
  });
  const partitioned = partitionStaleDoneTasks(rawTasks, {
    latestRunStartedAtMs,
    clearedDoneBeforeMs: clearedDoneState.clearedBeforeMs,
    dismissedTaskIds: clearedDoneState.dismissedTaskIds,
  });
  const showEarlierDone = Boolean(uiState.showEarlierDone);
  const displayBaseTasks =
    showEarlierDone || uiState.filter === "done"
      ? partitioned.allUnclearTasks
      : partitioned.currentTasks;
  const counts = summarizeTaskCounts(partitioned.currentTasks);

  const activeDetailView = uiState.view.kind === "detail" ? uiState.view : null;
  const selectedTask =
    activeDetailView === null
      ? null
      : (partitioned.allUnclearTasks.find((task) => task.taskId === activeDetailView.taskId) ??
        null);
  const selectedIsMainThread = selectedTask !== null && isMainThreadTaskId(selectedTask.taskId);

  const selectedChildRef =
    uiState.open && !selectedIsMainThread && selectedTask?.childThreadId
      ? scopeThreadRef(props.environmentId, selectedTask.childThreadId)
      : null;
  const selectedChildDetail = useAtomValue(
    selectedChildRef ? environmentThreadDetails.threadAtom(selectedChildRef) : EMPTY_DETAIL_ATOM,
  );
  const liveDetailResult = useAtomValue(
    uiState.open && selectedTask !== null && !selectedIsMainThread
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
          childProjection: selectedIsMainThread
            ? (managerDetail?.projection ?? null)
            : (selectedChildDetail?.projection ?? null),
          childApprovals: selectedIsMainThread ? undefined : childApprovals,
          canOperateThread: props.canOperateThread,
          offline,
        },
        m,
      )
    : null;
  const liveLastEventSequence = livePanelState?.lastEventSequence ?? 0;
  const taskDetail = selectedIsMainThread
    ? fallbackTaskDetail
    : resolveEffectiveTaskDetail({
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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- acknowledges unread task events on the server when a delegated task detail is opened
  useEffect(() => {
    if (
      !uiState.open ||
      offline ||
      !props.canOperateThread ||
      selectedTask === null ||
      selectedIsMainThread
    ) {
      return;
    }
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
    selectedIsMainThread,
    selectedTask,
    uiState.open,
  ]);

  const launcherScale = useSharedValue(1);
  const pulseProgress = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs subtle GPU pulse around the launcher ring while active tasks are running
  useEffect(() => {
    if (reducedMotion || counts.activeCount <= 0) {
      pulseProgress.set(withTiming(0, { duration: 150 }));
      return;
    }
    pulseProgress.set(0);
    pulseProgress.set(
      withRepeat(withTiming(1, { duration: 1600, easing: Easing.out(Easing.cubic) }), -1, false),
    );
  }, [counts.activeCount, pulseProgress, reducedMotion]);

  const launcherAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: launcherScale.value }],
  }));
  const pulseRingStyle = useAnimatedStyle(() => ({
    opacity: counts.activeCount > 0 ? (1 - pulseProgress.value) * 0.45 : 0,
    transform: [{ scale: 1 + pulseProgress.value * 0.32 }],
  }));

  const motionDurationMs = resolveTaskMotionDurationMs(reducedMotion, 200);
  const backdropEntering =
    motionDurationMs === 0
      ? undefined
      : FadeIn.duration(Math.max(120, motionDurationMs - 40)).reduceMotion(ReduceMotion.System);
  const backdropExiting =
    motionDurationMs === 0 ? undefined : FadeOut.duration(120).reduceMotion(ReduceMotion.System);
  const panelEntering =
    motionDurationMs === 0
      ? undefined
      : FadeInUp.duration(motionDurationMs)
          .easing(Easing.out(Easing.cubic))
          .reduceMotion(ReduceMotion.System);
  const panelExiting =
    motionDurationMs === 0
      ? undefined
      : FadeOutUp.duration(Math.max(140, motionDurationMs - 50))
          .easing(Easing.in(Easing.cubic))
          .reduceMotion(ReduceMotion.System);
  const detailEntering =
    motionDurationMs === 0
      ? undefined
      : FadeInRight.duration(180)
          .easing(Easing.out(Easing.cubic))
          .reduceMotion(ReduceMotion.System);
  const detailExiting =
    motionDurationMs === 0
      ? undefined
      : FadeOutRight.duration(130).reduceMotion(ReduceMotion.System);
  const listEntering =
    motionDurationMs === 0
      ? undefined
      : FadeInLeft.duration(180).easing(Easing.out(Easing.cubic)).reduceMotion(ReduceMotion.System);
  const listExiting =
    motionDurationMs === 0
      ? undefined
      : FadeOutLeft.duration(130).reduceMotion(ReduceMotion.System);
  const panelLayout =
    motionDurationMs === 0
      ? undefined
      : LinearTransition.duration(180)
          .easing(Easing.out(Easing.cubic))
          .reduceMotion(ReduceMotion.System);

  const panelWidth = Math.min(windowWidth - 24, 392);
  const keyboardOffset = props.keyboardHeight ?? 0;
  const availableHeight = Math.max(
    240,
    windowHeight - props.top - LAUNCHER_SIZE - 24 - Math.max(props.bottomInset, keyboardOffset),
  );
  const panelMaxHeight = Math.min(availableHeight, Math.round(windowHeight * 0.64));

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

  const handleClearDone = () => {
    if (partitioned.clearableDoneIds.length === 0) return;
    void Haptics.selectionAsync();
    taskManagerStore.clearDoneTasks(
      props.environmentId,
      effectiveManagerThreadId,
      partitioned.clearableDoneIds,
      Date.now(),
    );
    if (uiState.filter === "done") {
      taskManagerStore.setFilter(props.environmentId, "all");
    }
    taskManagerStore.setShowEarlierDone(props.environmentId, false);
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
      className="absolute inset-0 z-30"
      testID="floating-task-manager-root"
    >
      {uiState.open ? (
        <Animated.View
          testID="task-manager-backdrop"
          entering={backdropEntering}
          exiting={backdropExiting}
          className="absolute inset-0"
          style={{
            backgroundColor: isDark ? "rgba(2, 6, 23, 0.44)" : "rgba(15, 23, 42, 0.2)",
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Close task manager`}
            className="flex-1"
            onPress={() => {
              void Haptics.selectionAsync();
              taskManagerStore.close(props.environmentId);
            }}
          />
        </Animated.View>
      ) : null}

      <View
        pointerEvents="box-none"
        className="absolute left-3 right-3 items-start"
        style={{ top: props.top }}
      >
        <View className="relative items-center justify-center">
          {!reducedMotion && counts.activeCount > 0 ? (
            <Animated.View
              pointerEvents="none"
              style={[
                {
                  position: "absolute",
                  width: LAUNCHER_SIZE,
                  height: LAUNCHER_SIZE,
                  borderRadius: LAUNCHER_SIZE / 2,
                  borderWidth: 2,
                  borderColor: counts.needsInput > 0 ? "#F59E0B" : T3_BLUE_LIGHT,
                },
                pulseRingStyle,
              ]}
            />
          ) : null}
          <Animated.View style={launcherAnimatedStyle}>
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
              onPressIn={() => {
                if (!reducedMotion) {
                  launcherScale.set(withSpring(0.92, { damping: 18, stiffness: 320 }));
                }
              }}
              onPressOut={() => {
                if (!reducedMotion) {
                  launcherScale.set(withSpring(1, { damping: 16, stiffness: 280 }));
                }
              }}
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
                    ? "rgba(59, 130, 246, 0.65)"
                    : isDark
                      ? "#334155"
                      : "#CBD5E1",
                elevation: 8,
              }}
              className="items-center justify-center shadow-md shadow-black/25"
            >
              <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
                <Svg width={LAUNCHER_SIZE} height={LAUNCHER_SIZE}>
                  <Circle
                    cx={LAUNCHER_SIZE / 2}
                    cy={LAUNCHER_SIZE / 2}
                    r={RING_RADIUS}
                    stroke={isDark ? "rgba(148,163,184,0.2)" : "rgba(15,23,42,0.12)"}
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
          </Animated.View>
        </View>

        {uiState.open ? (
          <Animated.View
            testID="task-manager-panel"
            entering={panelEntering}
            exiting={panelExiting}
            layout={panelLayout}
            style={{
              width: panelWidth,
              maxHeight: panelMaxHeight,
              marginTop: 8,
              // Fully solid opaque surface so chat text underneath never bleeds through.
              backgroundColor: isDark ? "#0F172A" : "#FFFFFF",
              borderColor: isDark ? "#1E3A5F" : "#CBD5E1",
              borderWidth: 1,
              elevation: 18,
            }}
            className="overflow-hidden rounded-2xl shadow-xl shadow-black/45"
          >
            {activeDetailView !== null && taskDetail !== null ? (
              <Animated.View
                key={`detail:${taskDetail.task.taskId}`}
                entering={detailEntering}
                exiting={detailExiting}
                className="flex-shrink"
              >
                <TaskDetailPanelView
                  environmentId={props.environmentId}
                  detail={taskDetail}
                  isMainThreadTask={selectedIsMainThread}
                  runtimeMode={props.currentThreadRuntimeMode}
                  interactionMode={props.currentThreadInteractionMode}
                  activeTab={activeDetailView.tab}
                  isDark={isDark}
                  offline={offline}
                  canOperateThread={props.canOperateThread}
                  canReadHostFiles={canReadHostFiles}
                  onBack={() => {
                    void Haptics.selectionAsync();
                    taskManagerStore.backToList(props.environmentId);
                  }}
                  onSelectTab={(tab) => {
                    void Haptics.selectionAsync();
                    taskManagerStore.setTab(props.environmentId, tab);
                  }}
                  onOpenFullThread={openThreadById}
                />
              </Animated.View>
            ) : (
              <Animated.View
                key="list"
                entering={listEntering}
                exiting={listExiting}
                className="flex-shrink"
              >
                <TaskListPanelView
                  isCurrentThreadManager={isCurrentThreadManager}
                  isViewingDifferentThread={isViewingDifferentThread}
                  tasks={displayBaseTasks}
                  counts={counts}
                  hiddenStaleDoneCount={partitioned.hiddenStaleDoneCount}
                  clearableDoneCount={partitioned.clearableDoneIds.length}
                  showEarlierDone={showEarlierDone}
                  filter={uiState.filter}
                  searchQuery={uiState.searchQuery}
                  savedScrollOffset={uiState.listScrollOffset}
                  isDark={isDark}
                  offline={offline}
                  reducedMotion={reducedMotion}
                  onSelectTask={(taskId, tab) => {
                    void Haptics.selectionAsync();
                    taskManagerStore.selectTask(props.environmentId, taskId, tab);
                  }}
                  onChangeFilter={(filter) => {
                    void Haptics.selectionAsync();
                    taskManagerStore.setFilter(props.environmentId, filter);
                  }}
                  onChangeSearch={(query) =>
                    taskManagerStore.setSearchQuery(props.environmentId, query)
                  }
                  onToggleShowEarlierDone={() => {
                    void Haptics.selectionAsync();
                    taskManagerStore.setShowEarlierDone(props.environmentId, !showEarlierDone);
                  }}
                  onClearDone={handleClearDone}
                  onScrollOffsetChange={(offset) =>
                    taskManagerStore.setListScrollOffset(props.environmentId, offset)
                  }
                  onOpenManagerThread={() => openThreadById(effectiveManagerThreadId)}
                  onPinCurrentAsManager={() => {
                    void Haptics.selectionAsync();
                    setDesignatedManagerThreadId(
                      props.environmentId,
                      isCurrentThreadManager ? null : props.currentThreadId,
                    );
                  }}
                  onClose={() => {
                    void Haptics.selectionAsync();
                    taskManagerStore.close(props.environmentId);
                  }}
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
  readonly hiddenStaleDoneCount: number;
  readonly clearableDoneCount: number;
  readonly showEarlierDone: boolean;
  readonly filter: TaskManagerFilter;
  readonly searchQuery: string;
  readonly savedScrollOffset: number;
  readonly isDark: boolean;
  readonly offline: boolean;
  readonly reducedMotion: boolean;
  readonly onSelectTask: (taskId: TaskItem["taskId"], tab?: TaskManagerDetailTab) => void;
  readonly onChangeFilter: (filter: TaskManagerFilter) => void;
  readonly onChangeSearch: (query: string) => void;
  readonly onToggleShowEarlierDone: () => void;
  readonly onClearDone: () => void;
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
    { id: "running", label: gt`Running` },
    { id: "needs_input", label: gt`Needs Input` },
    { id: "done", label: gt`Done` },
    { id: "failed", label: gt`Failed` },
  ];

  const sectionEntering = props.reducedMotion
    ? undefined
    : FadeInUp.duration(150).reduceMotion(ReduceMotion.System);
  const sectionExiting = props.reducedMotion
    ? undefined
    : FadeOutUp.duration(120).reduceMotion(ReduceMotion.System);
  const rowLayout = props.reducedMotion
    ? undefined
    : LinearTransition.duration(180)
        .easing(Easing.out(Easing.cubic))
        .reduceMotion(ReduceMotion.System);

  return (
    <View testID="task-manager-list-view" className="flex-shrink">
      <View
        className="flex-row items-center gap-2 border-b px-3.5 py-2.5"
        style={{
          backgroundColor: props.isDark ? "#0C1424" : "#F8FAFC",
          borderBottomColor: props.isDark ? "#1E293B" : "#E2E8F0",
        }}
      >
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
          onPress={() => {
            void Haptics.selectionAsync();
            setSearchOpen((value) => !value);
          }}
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
          onPress={() => {
            void Haptics.selectionAsync();
            setMenuOpen((value) => !value);
          }}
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
        <Animated.View
          entering={sectionEntering}
          exiting={sectionExiting}
          className="flex-row flex-wrap items-center gap-2 border-b px-3.5 py-2"
          style={{
            backgroundColor: props.isDark ? "#131D31" : "#F1F5F9",
            borderBottomColor: props.isDark ? "#1E293B" : "#E2E8F0",
          }}
        >
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              props.onPinCurrentAsManager();
              setMenuOpen(false);
            }}
            className="flex-row items-center gap-1.5 rounded-full border border-blue-500/40 px-2.5 py-1 active:opacity-70"
            style={{ backgroundColor: props.isDark ? "#172540" : "#EFF6FF" }}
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
          {props.clearableDoneCount > 0 ? (
            <Pressable
              testID="task-manager-menu-clear-done"
              accessibilityRole="button"
              onPress={() => {
                props.onClearDone();
                setMenuOpen(false);
              }}
              className="flex-row items-center gap-1.5 rounded-full border px-2.5 py-1 active:opacity-70"
              style={{
                backgroundColor: props.isDark ? "#1E293B" : "#FFFFFF",
                borderColor: props.isDark ? "#334155" : "#CBD5E1",
              }}
            >
              <SymbolView name="trash" size={12} tintColorClassName="accent-foreground-secondary" />
              <Text className="font-t3-medium text-xs text-foreground">
                {gt`Clear done (${{ count: props.clearableDoneCount }})`}
              </Text>
            </Pressable>
          ) : null}
          {props.isViewingDifferentThread ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setMenuOpen(false);
                props.onOpenManagerThread();
              }}
              className="flex-row items-center gap-1.5 rounded-full border px-2.5 py-1 active:opacity-70"
              style={{
                backgroundColor: props.isDark ? "#1E293B" : "#FFFFFF",
                borderColor: props.isDark ? "#334155" : "#CBD5E1",
              }}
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
        </Animated.View>
      ) : null}

      {props.offline ? (
        <View
          className="flex-row items-center gap-1.5 border-b px-3.5 py-1.5"
          style={{
            backgroundColor: props.isDark ? "#281E0E" : "#FFFBEB",
            borderBottomColor: props.isDark ? "#453013" : "#FDE68A",
          }}
        >
          <SymbolView name="wifi.slash" size={12} tintColor="#F59E0B" />
          <Text className="text-xs text-amber-500">
            <T>Offline. Showing last known task state.</T>
          </Text>
        </View>
      ) : null}

      {searchOpen ? (
        <Animated.View
          entering={sectionEntering}
          exiting={sectionExiting}
          className="border-b px-3.5 py-2"
          style={{
            backgroundColor: props.isDark ? "#111C30" : "#F8FAFC",
            borderBottomColor: props.isDark ? "#1E293B" : "#E2E8F0",
          }}
        >
          <TextInput
            value={props.searchQuery}
            onChangeText={props.onChangeSearch}
            placeholder={gt`Filter tasks...`}
            placeholderTextColor={props.isDark ? "#94A3B8" : "#64748B"}
            style={{
              backgroundColor: props.isDark ? "#172236" : "#FFFFFF",
              borderColor: props.isDark ? "#334155" : "#CBD5E1",
            }}
            className="rounded-lg border px-2.5 py-1.5 text-xs text-foreground"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
          />
        </Animated.View>
      ) : null}

      {props.tasks.length > 0 || props.hiddenStaleDoneCount > 0 ? (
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
                testID={`task-filter-${item.id}`}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => props.onChangeFilter(item.id)}
                style={
                  selected
                    ? { backgroundColor: T3_BLUE, borderColor: T3_BLUE }
                    : {
                        backgroundColor: props.isDark ? "#172236" : "#F1F5F9",
                        borderColor: props.isDark ? "#293548" : "#CBD5E1",
                      }
                }
                className="rounded-full border px-2.5 py-1 active:opacity-80"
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
          {props.clearableDoneCount > 0 ? (
            <Pressable
              testID="task-manager-clear-done"
              accessibilityRole="button"
              accessibilityLabel={gt`Clear done tasks`}
              onPress={props.onClearDone}
              style={{
                backgroundColor: props.isDark ? "#1E293B" : "#F8FAFC",
                borderColor: props.isDark ? "#334155" : "#CBD5E1",
              }}
              className="flex-row items-center gap-1 rounded-full border px-2.5 py-1 active:opacity-75"
            >
              <SymbolView
                name="xmark.circle"
                size={11}
                tintColorClassName="accent-foreground-muted"
              />
              <Text className="font-t3-medium text-[11px] text-foreground-secondary">
                <T>Clear done</T>
              </Text>
            </Pressable>
          ) : null}
        </ScrollView>
      ) : null}

      <ScrollView
        ref={scrollRef}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        onScroll={(event) => props.onScrollOffsetChange(event.nativeEvent.contentOffset.y)}
        scrollEventThrottle={16}
        contentContainerClassName="gap-1.5 px-3 pb-3 pt-1"
      >
        {visibleTasks.length === 0 ? (
          <Animated.View layout={rowLayout} className="items-center gap-2 py-6">
            <Text className="text-center text-xs text-foreground-muted">
              {props.tasks.length === 0
                ? props.hiddenStaleDoneCount > 0
                  ? gt`No active tasks right now.`
                  : gt`No active or delegated tasks yet for this thread.`
                : gt`No tasks match the current filter.`}
            </Text>
            {props.tasks.length === 0 &&
            props.hiddenStaleDoneCount === 0 &&
            !props.isCurrentThreadManager ? (
              <Pressable
                accessibilityRole="button"
                onPress={props.onPinCurrentAsManager}
                className="rounded-full border border-blue-500/40 px-3 py-1.5 active:opacity-70"
                style={{ backgroundColor: props.isDark ? "#172540" : "#EFF6FF" }}
              >
                <Text className="font-t3-medium text-xs text-blue-400">
                  <T>Pin this thread as Main Manager</T>
                </Text>
              </Pressable>
            ) : null}
          </Animated.View>
        ) : (
          visibleTasks.map((task) => (
            <TaskListRow
              key={String(task.taskId)}
              task={task}
              isDark={props.isDark}
              reducedMotion={props.reducedMotion}
              onPress={() =>
                props.onSelectTask(
                  task.taskId,
                  task.status === "needs_input" ? "question" : "output",
                )
              }
            />
          ))
        )}

        {props.hiddenStaleDoneCount > 0 && props.filter === "all" ? (
          <Animated.View
            layout={rowLayout}
            className="mt-1 flex-row items-center justify-between rounded-xl border px-3 py-2"
            style={{
              backgroundColor: props.isDark ? "#131D31" : "#F8FAFC",
              borderColor: props.isDark ? "#24324A" : "#E2E8F0",
            }}
          >
            <Text className="text-[11px] text-foreground-muted">
              {props.showEarlierDone
                ? gt`Showing ${{ count: props.hiddenStaleDoneCount }} from earlier runs`
                : gt`${{ count: props.hiddenStaleDoneCount }} done from earlier runs hidden`}
            </Text>
            <View className="flex-row items-center gap-2.5">
              <Pressable
                testID="task-manager-toggle-earlier"
                accessibilityRole="button"
                hitSlop={6}
                onPress={props.onToggleShowEarlierDone}
              >
                <Text className="font-t3-medium text-[11px] text-blue-400">
                  {props.showEarlierDone ? gt`Hide` : gt`Show`}
                </Text>
              </Pressable>
              <Pressable accessibilityRole="button" hitSlop={6} onPress={props.onClearDone}>
                <Text className="font-t3-medium text-[11px] text-foreground-secondary">
                  <T>Clear</T>
                </Text>
              </Pressable>
            </View>
          </Animated.View>
        ) : null}
      </ScrollView>
    </View>
  );
}

function TaskStatusBadge(props: { readonly status: TaskStatus; readonly isDark: boolean }) {
  const m = useMessages();
  const palette =
    props.status === "needs_input"
      ? {
          bg: props.isDark ? "#33240D" : "#FEF3C7",
          border: props.isDark ? "#92400E" : "#FCD34D",
          text: props.isDark ? "#FBBF24" : "#B45309",
        }
      : props.status === "running"
        ? {
            bg: props.isDark ? "#172B4D" : "#DBEAFE",
            border: props.isDark ? "#1D4ED8" : "#93C5FD",
            text: props.isDark ? "#60A5FA" : "#1D4ED8",
          }
        : props.status === "completed"
          ? {
              bg: props.isDark ? "#0D2B23" : "#D1FAE5",
              border: props.isDark ? "#065F46" : "#6EE7B7",
              text: props.isDark ? "#34D399" : "#047857",
            }
          : props.status === "failed"
            ? {
                bg: props.isDark ? "#33141E" : "#FFE4E6",
                border: props.isDark ? "#9F1239" : "#FDA4AF",
                text: props.isDark ? "#FB7185" : "#BE123C",
              }
            : {
                bg: props.isDark ? "#1E293B" : "#F1F5F9",
                border: props.isDark ? "#334155" : "#CBD5E1",
                text: props.isDark ? "#94A3B8" : "#475569",
              };
  return (
    <View
      className="rounded-full border px-2 py-0.5"
      style={{ backgroundColor: palette.bg, borderColor: palette.border }}
    >
      <Text className="font-t3-medium text-[10px]" style={{ color: palette.text }}>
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
  readonly reducedMotion: boolean;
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

  const rowBg =
    task.status === "needs_input"
      ? props.isDark
        ? "#241B10"
        : "#FFFBEB"
      : task.status === "running"
        ? props.isDark
          ? "#15233D"
          : "#EFF6FF"
        : props.isDark
          ? "#162033"
          : "#F8FAFC";
  const rowBorder =
    task.status === "needs_input"
      ? props.isDark
        ? "#78350F"
        : "#FDE68A"
      : task.status === "running"
        ? props.isDark
          ? "#1E40AF"
          : "#BFDBFE"
        : props.isDark
          ? "#24324A"
          : "#E2E8F0";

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
      <Pressable
        testID={`task-row-${String(task.taskId)}`}
        accessibilityRole="button"
        accessibilityLabel={`${task.title}, ${taskStatusLabel(task.status, m)}`}
        onPress={props.onPress}
        style={{ backgroundColor: rowBg, borderColor: rowBorder }}
        className="gap-1.5 rounded-xl border px-3 py-2.5 active:opacity-80"
      >
        <View className="flex-row items-center gap-2">
          <TaskStatusGlyph status={task.status} />
          <Text className="min-w-0 flex-1 font-t3-medium text-xs text-foreground" numberOfLines={1}>
            {task.title}
          </Text>
          <TaskStatusBadge status={task.status} isDark={props.isDark} />
          {task.progressPercent !== null ? (
            <Text className="font-t3-medium text-xs tabular-nums text-foreground-secondary">
              {task.progressPercent}%
            </Text>
          ) : null}
          <SymbolView name="chevron.right" size={11} tintColorClassName="accent-foreground-muted" />
        </View>

        {task.progressPercent !== null ? (
          <View
            className="h-1 w-full overflow-hidden rounded-full"
            style={{ backgroundColor: props.isDark ? "#24324A" : "#E2E8F0" }}
          >
            <View
              className="h-full rounded-full"
              style={{
                width: `${task.progressPercent}%`,
                backgroundColor: barColor,
              }}
            />
          </View>
        ) : task.status === "running" ? (
          <AnimatedIndeterminateBar
            color={barColor}
            isDark={props.isDark}
            reducedMotion={props.reducedMotion}
          />
        ) : null}

        {subtitle ? (
          <Text className="text-[11px] text-foreground-muted" numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

function TaskDetailPanelView(props: {
  readonly environmentId: EnvironmentId;
  readonly detail: TaskDetail;
  readonly isMainThreadTask: boolean;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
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
  const startMainTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const resolveApproval = useAtomCommand(taskManagerEnvironment.resolveApproval, {
    reportFailure: false,
  });
  const respondMainApproval = useAtomCommand(threadEnvironment.respondToApproval, {
    reportFailure: false,
  });
  const answerQuestion = useAtomCommand(taskManagerEnvironment.answerQuestion, {
    reportFailure: false,
  });
  const respondMainQuestion = useAtomCommand(threadEnvironment.respondToUserInput, {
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
    if (props.isMainThreadTask) {
      const result = await startMainTurn({
        environmentId: props.environmentId,
        input: {
          threadId: task.managerThreadId,
          message: {
            messageId,
            role: "user",
            text: trimmed,
            attachments: [],
          },
          runtimeMode: props.runtimeMode,
          interactionMode: props.interactionMode,
          dispatchMode: replyTarget.dispatchMode,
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
      setReplyNotice(gt`Delivered to thread`);
      return;
    }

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
      <View
        className="flex-row items-center gap-2 border-b px-3 py-2.5"
        style={{
          backgroundColor: props.isDark ? "#0C1424" : "#F8FAFC",
          borderBottomColor: props.isDark ? "#1E293B" : "#E2E8F0",
        }}
      >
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
        <View
          className="flex-row flex-wrap items-center gap-2 border-b px-3 py-2"
          style={{
            backgroundColor: props.isDark ? "#131D31" : "#F1F5F9",
            borderBottomColor: props.isDark ? "#1E293B" : "#E2E8F0",
          }}
        >
          {task.childThreadId !== null && !props.isMainThreadTask ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setDetailMenuOpen(false);
                props.onOpenFullThread(task.childThreadId!);
              }}
              className="flex-row items-center gap-1.5 rounded-full border border-blue-500/40 px-2.5 py-1 active:opacity-70"
              style={{ backgroundColor: props.isDark ? "#172540" : "#EFF6FF" }}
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
              className="flex-row items-center gap-1.5 rounded-full border border-rose-500/40 px-2.5 py-1 active:opacity-70"
              style={{ backgroundColor: props.isDark ? "#31141E" : "#FFF1F2" }}
            >
              <SymbolView name="stop.fill" size={11} tintColor="#F43F5E" />
              <Text className="font-t3-medium text-xs text-rose-400">
                <T>Stop task</T>
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View
        className="flex-row items-center gap-1.5 border-b px-3 py-2"
        style={{ borderBottomColor: props.isDark ? "#1E293B" : "#E2E8F0" }}
      >
        {tabs.map((tab) => {
          const selected = props.activeTab === tab.id;
          return (
            <Pressable
              key={tab.id}
              testID={`task-detail-tab-${tab.id}`}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => props.onSelectTab(tab.id)}
              style={{
                backgroundColor: selected
                  ? props.isDark
                    ? "#172B4D"
                    : "#DBEAFE"
                  : props.isDark
                    ? "#162033"
                    : "#F1F5F9",
                borderColor: selected ? (props.isDark ? "#2563EB" : "#93C5FD") : "transparent",
              }}
              className="flex-1 flex-row items-center justify-center gap-1 rounded-full border px-2 py-1.5"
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
                  selected
                    ? props.isDark
                      ? "text-blue-300"
                      : "text-blue-700"
                    : "text-foreground-secondary",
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
                style={{
                  backgroundColor: props.isDark ? "#162033" : "#F8FAFC",
                  borderColor: props.isDark ? "#24324A" : "#E2E8F0",
                }}
                className="gap-0.5 rounded-lg border px-2.5 py-2"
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
                isDark={props.isDark}
                onDecision={async (decision) => {
                  const result = props.isMainThreadTask
                    ? await respondMainApproval({
                        environmentId: props.environmentId,
                        input: {
                          threadId: task.managerThreadId,
                          requestId: approval.requestId,
                          decision,
                        },
                      })
                    : await resolveApproval({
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
                isDark={props.isDark}
                onSubmit={async (answers) => {
                  const result = props.isMainThreadTask
                    ? await respondMainQuestion({
                        environmentId: props.environmentId,
                        input: {
                          threadId: task.managerThreadId,
                          requestId: question.requestId,
                          answers,
                        },
                      })
                    : await answerQuestion({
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

      <View
        className="border-t px-3 py-2"
        style={{
          backgroundColor: props.isDark ? "#0C1424" : "#F8FAFC",
          borderTopColor: props.isDark ? "#1E293B" : "#E2E8F0",
        }}
      >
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
            style={{
              backgroundColor: props.isDark ? "#172236" : "#FFFFFF",
              borderColor: props.isDark ? "#334155" : "#CBD5E1",
            }}
            className="flex-1 rounded-full border px-3 py-2 text-xs text-foreground"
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
                    ? "#24324A"
                    : "#CBD5E1",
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
      style={{
        backgroundColor: props.isDark ? "#162033" : "#F8FAFC",
        borderColor: props.isDark ? "#24324A" : "#E2E8F0",
      }}
      className="flex-row items-center gap-2.5 rounded-xl border p-2"
    >
      <View
        className="h-12 w-16 items-center justify-center overflow-hidden rounded-lg"
        style={{ backgroundColor: props.isDark ? "#0C1424" : "#E2E8F0" }}
      >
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
  readonly isDark: boolean;
  readonly onDecision: (decision: "accept" | "decline") => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <View
      style={{
        backgroundColor: props.isDark ? "#281E0E" : "#FFFBEB",
        borderColor: props.isDark ? "#78350F" : "#FDE68A",
      }}
      className="gap-2 rounded-xl border p-2.5"
    >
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
          style={{
            backgroundColor: props.isDark ? "#1E293B" : "#FFFFFF",
            borderColor: props.isDark ? "#334155" : "#CBD5E1",
          }}
          className={cn(
            "rounded-lg border px-3 py-1.5 active:opacity-80",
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
  readonly isDark: boolean;
  readonly onSubmit: (answers: Record<string, string>) => Promise<void>;
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  return (
    <View
      style={{
        backgroundColor: props.isDark ? "#15233D" : "#EFF6FF",
        borderColor: props.isDark ? "#1E40AF" : "#BFDBFE",
      }}
      className="gap-2 rounded-xl border p-2.5"
    >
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
                  style={{
                    backgroundColor: selected ? T3_BLUE : props.isDark ? "#1E293B" : "#FFFFFF",
                    borderColor: selected ? T3_BLUE : props.isDark ? "#334155" : "#CBD5E1",
                  }}
                  className="rounded-full border px-2.5 py-1"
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
