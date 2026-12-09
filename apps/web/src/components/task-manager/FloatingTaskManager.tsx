import { useAtomValue } from "@effect/atom-react";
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
import { T, useGT, useMessages } from "gt-react";
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  ClockIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileTextIcon,
  HelpCircleIcon,
  ImageIcon,
  LayersIcon,
  MoreVerticalIcon,
  PinIcon,
  PinOffIcon,
  PlayIcon,
  ReplyIcon,
  SearchIcon,
  SendIcon,
  Share2Icon,
  SquareIcon,
  TerminalIcon,
  WifiOffIcon,
  XCircleIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useAssetUrlRefresh, useAssetUrlState } from "../../assets/assetUrls";
import { cn } from "../../lib/utils";
import { useQuietThreadProjection, useThreadShells } from "../../state/entities";
import { useEnvironment } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { childThreadApprovalsAtom, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";
import {
  deriveTaskDetailFromProjection,
  deriveTasksFromThreadProjection,
  filterTasks,
  formatTaskBytes,
  formatTaskSummaryHeadline,
  resolveEffectiveTaskDetail,
  resolveEffectiveTasks,
  resolveOutputAvailability,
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

const LAUNCHER_SIZE = 42;
const RING_RADIUS = 18.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const EMPTY_APPROVALS_ATOM = Atom.make([]).pipe(Atom.withLabel("web-task-manager:empty-approvals"));
const EMPTY_LIVE_TASK_DETAIL_ATOM = Atom.make<AsyncResult.AsyncResult<TaskDetail | null, unknown>>(
  AsyncResult.success(null),
).pipe(Atom.withLabel("web-task-manager:empty-live-detail"));

export interface FloatingTaskManagerProps {
  readonly environmentId: EnvironmentId;
  readonly currentThreadId: ThreadId;
  readonly currentThreadRuntimeMode: RuntimeMode;
  readonly currentThreadInteractionMode: ProviderInteractionMode;
  readonly canOperateThread: boolean;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onOpenFileAttachment?: (attachment: {
    readonly id: string;
    readonly name: string;
    readonly mimeType: string;
    readonly sizeBytes: number;
  }) => void;
  readonly topOffsetPx?: number;
}

export function FloatingTaskManager(props: FloatingTaskManagerProps) {
  const gt = useGT();
  const m = useMessages();
  const uiState = useTaskManagerUiState(props.environmentId);
  const designatedManagerId = useDesignatedManagerThreadId(props.environmentId);
  const effectiveManagerThreadId = designatedManagerId ?? props.currentThreadId;
  const isCurrentThreadManager = designatedManagerId === props.currentThreadId;
  const isViewingDifferentThread =
    designatedManagerId !== null && designatedManagerId !== props.currentThreadId;

  const environment = useEnvironment(props.environmentId);
  const connectionPhase: EnvironmentConnectionPhase = environment?.connection.phase ?? "connected";
  const offline = connectionPhase !== "connected";
  const canReadHostFiles = useEnvironmentScope(props.environmentId, AuthFilesystemReadScope);

  const managerRef = scopeThreadRef(props.environmentId, effectiveManagerThreadId);
  const managerDetail = useQuietThreadProjection(managerRef);
  const allShells = useThreadShells(true);
  const childApprovals = useAtomValue(
    effectiveManagerThreadId ? childThreadApprovalsAtom(managerRef) : EMPTY_APPROVALS_ATOM,
  );

  const childShellsById = new Map<ThreadId, OrchestrationV2ThreadShell>();
  for (const shell of allShells) {
    if (shell.environmentId === props.environmentId) {
      childShellsById.set(shell.id, shell.source);
    }
  }
  const managerShell = childShellsById.get(effectiveManagerThreadId);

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
      connectionPhase,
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
  const selectedChildDetail = useQuietThreadProjection(selectedChildRef);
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

  const progressFraction =
    counts.aggregateProgressPercent !== null
      ? counts.aggregateProgressPercent / 100
      : counts.activeCount > 0
        ? 0.35
        : counts.done > 0
          ? 1
          : 0;
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - progressFraction);
  const ringStrokeClassName =
    counts.needsInput > 0
      ? "stroke-warning"
      : counts.activeCount > 0
        ? "stroke-primary"
        : counts.done > 0
          ? "stroke-success"
          : "stroke-muted-foreground/30";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers Escape keyboard handling only while the floating dialog is open
  useEffect(() => {
    if (!uiState.open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (uiState.view.kind === "detail") {
        taskManagerStore.backToList(props.environmentId);
      } else {
        taskManagerStore.close(props.environmentId);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props.environmentId, uiState.open, uiState.view.kind]);

  return (
    <div
      data-floating-task-manager="true"
      className="pointer-events-none absolute left-3 z-30 flex flex-col items-start"
      style={{ top: (props.topOffsetPx ?? 0) + 12 }}
    >
      <button
        type="button"
        data-task-manager-launcher="true"
        aria-expanded={uiState.open}
        aria-haspopup="dialog"
        aria-label={
          counts.badgeCount > 0
            ? gt`Task Manager, ${{ count: counts.badgeCount }} active`
            : gt`Open Task Manager`
        }
        onClick={() => taskManagerStore.toggle(props.environmentId)}
        className={cn(
          "pointer-events-auto relative flex size-10.5 cursor-pointer items-center justify-center rounded-full border shadow-md backdrop-blur-md",
          "motion-safe:transition-all motion-safe:duration-200 motion-reduce:transition-none",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          uiState.open || counts.activeCount > 0 || counts.needsInput > 0
            ? "border-primary/50 bg-card/95 text-foreground hover:border-primary/70"
            : "border-border/80 bg-background/90 text-foreground hover:border-primary/45",
        )}
      >
        <svg
          aria-hidden="true"
          width={LAUNCHER_SIZE}
          height={LAUNCHER_SIZE}
          className="pointer-events-none absolute inset-0 -rotate-90"
        >
          <circle
            cx={LAUNCHER_SIZE / 2}
            cy={LAUNCHER_SIZE / 2}
            r={RING_RADIUS}
            strokeWidth={2}
            fill="none"
            className="stroke-border/40"
          />
          {progressFraction > 0 ? (
            <circle
              cx={LAUNCHER_SIZE / 2}
              cy={LAUNCHER_SIZE / 2}
              r={RING_RADIUS}
              strokeWidth={2.25}
              strokeDasharray={`${RING_CIRCUMFERENCE} ${RING_CIRCUMFERENCE}`}
              strokeDashoffset={strokeDashoffset}
              strokeLinecap="round"
              fill="none"
              className={cn(
                ringStrokeClassName,
                "motion-safe:transition-[stroke-dashoffset] motion-safe:duration-200 motion-reduce:transition-none",
              )}
            />
          ) : null}
        </svg>
        <span className="flex size-8 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xs">
          <LayersIcon aria-hidden="true" className="size-4" />
        </span>
        {counts.badgeCount > 0 ? (
          <span
            data-task-manager-badge="true"
            className={cn(
              "absolute -top-1 -right-1 flex min-w-4.5 items-center justify-center rounded-full border-2 border-background px-1 text-3xs leading-3.5 font-semibold text-primary-foreground tabular-nums",
              counts.needsInput > 0 ? "bg-warning" : "bg-primary",
            )}
          >
            {counts.badgeCount > 99 ? "99+" : counts.badgeCount}
          </span>
        ) : null}
        {offline ? (
          <span
            aria-label={gt`Offline`}
            className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-background bg-warning"
          />
        ) : null}
      </button>

      {uiState.open ? (
        <section
          role="dialog"
          aria-label={gt`Task Manager`}
          data-task-manager-panel="true"
          data-task-manager-view={uiState.view.kind}
          className={cn(
            "pointer-events-auto mt-2 flex max-h-[min(34rem,calc(100dvh-8.5rem))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border shadow-xl backdrop-blur-xl",
            "border-primary/25 bg-card/95 text-foreground",
            "motion-safe:transition-all motion-safe:duration-200 motion-reduce:transition-none",
          )}
        >
          {activeDetailView !== null && taskDetail !== null ? (
            <WebTaskDetailView
              environmentId={props.environmentId}
              detail={taskDetail}
              activeTab={activeDetailView.tab}
              offline={offline}
              canOperateThread={props.canOperateThread}
              canReadHostFiles={canReadHostFiles}
              onBack={() => taskManagerStore.backToList(props.environmentId)}
              onSelectTab={(tab) => taskManagerStore.setTab(props.environmentId, tab)}
              onOpenFullThread={(threadId) => {
                taskManagerStore.close(props.environmentId);
                props.onOpenThread(threadId);
              }}
              onOpenFileAttachment={props.onOpenFileAttachment}
            />
          ) : (
            <WebTaskListView
              isCurrentThreadManager={isCurrentThreadManager}
              isViewingDifferentThread={isViewingDifferentThread}
              tasks={tasks}
              counts={counts}
              filter={uiState.filter}
              searchQuery={uiState.searchQuery}
              savedScrollOffset={uiState.listScrollOffset}
              offline={offline}
              onSelectTask={(taskId, tab) =>
                taskManagerStore.selectTask(props.environmentId, taskId, tab)
              }
              onChangeFilter={(filter) => taskManagerStore.setFilter(props.environmentId, filter)}
              onChangeSearch={(query) =>
                taskManagerStore.setSearchQuery(props.environmentId, query)
              }
              onScrollOffsetChange={(offset) =>
                taskManagerStore.setListScrollOffset(props.environmentId, offset)
              }
              onOpenManagerThread={() => {
                taskManagerStore.close(props.environmentId);
                props.onOpenThread(effectiveManagerThreadId);
              }}
              onPinCurrentAsManager={() =>
                setDesignatedManagerThreadId(
                  props.environmentId,
                  isCurrentThreadManager ? null : props.currentThreadId,
                )
              }
              onClose={() => taskManagerStore.close(props.environmentId)}
            />
          )}
        </section>
      ) : null}
    </div>
  );
}

function WebTaskListView(props: {
  readonly isCurrentThreadManager: boolean;
  readonly isViewingDifferentThread: boolean;
  readonly tasks: ReadonlyArray<TaskItem>;
  readonly counts: ReturnType<typeof summarizeTaskCounts>;
  readonly filter: TaskManagerFilter;
  readonly searchQuery: string;
  readonly savedScrollOffset: number;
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
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const visibleTasks = filterTasks(props.tasks, props.filter, props.searchQuery);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores the saved scroll offset when returning from task detail view
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || props.savedScrollOffset <= 0) return;
    el.scrollTop = props.savedScrollOffset;
  }, [props.savedScrollOffset]);

  const filters: ReadonlyArray<{ readonly id: TaskManagerFilter; readonly label: string }> = [
    { id: "all", label: gt`All` },
    { id: "needs_input", label: gt`Needs Input` },
    { id: "running", label: gt`Running` },
    { id: "done", label: gt`Done` },
    { id: "failed", label: gt`Failed` },
  ];

  return (
    <div data-task-manager-list-view="true" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-border/60 px-3.5 py-2.5">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <LayersIcon aria-hidden="true" className="size-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <h3 className="text-sm font-semibold text-foreground">
              <T>Tasks</T>
            </h3>
            <span className="truncate text-xs text-muted-foreground">
              {formatTaskSummaryHeadline(props.counts, m)}
            </span>
          </div>
          {props.isViewingDifferentThread ? (
            <button
              type="button"
              onClick={props.onOpenManagerThread}
              className="mt-0.5 cursor-pointer text-2xs font-medium text-primary hover:underline"
            >
              <T>Scoped to Main Manager · Open manager</T>
            </button>
          ) : null}
        </div>
        <button
          type="button"
          aria-label={gt`Search tasks`}
          onClick={() => setSearchOpen((value) => !value)}
          className="flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-accent/50 hover:text-foreground"
        >
          <SearchIcon aria-hidden="true" className="size-4" />
        </button>
        <button
          type="button"
          aria-label={gt`Manager options`}
          onClick={() => setMenuOpen((value) => !value)}
          className="flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-accent/50 hover:text-foreground"
        >
          <MoreVerticalIcon aria-hidden="true" className="size-4" />
        </button>
        <button
          type="button"
          aria-label={gt`Close task manager`}
          onClick={props.onClose}
          className="flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-accent/50 hover:text-foreground"
        >
          <XIcon aria-hidden="true" className="size-4" />
        </button>
      </div>

      {menuOpen ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-border/50 bg-muted/30 px-3.5 py-2">
          <button
            type="button"
            onClick={() => {
              props.onPinCurrentAsManager();
              setMenuOpen(false);
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-primary/35 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary hover:bg-primary/20"
          >
            {props.isCurrentThreadManager ? (
              <PinOffIcon aria-hidden="true" className="size-3" />
            ) : (
              <PinIcon aria-hidden="true" className="size-3" />
            )}
            <span>
              {props.isCurrentThreadManager ? gt`Unpin Main Manager` : gt`Pin as Main Manager`}
            </span>
          </button>
          {props.isViewingDifferentThread ? (
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                props.onOpenManagerThread();
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent/40"
            >
              <ExternalLinkIcon aria-hidden="true" className="size-3" />
              <span>
                <T>Back to Manager</T>
              </span>
            </button>
          ) : null}
        </div>
      ) : null}

      {props.offline ? (
        <div className="flex items-center gap-1.5 border-b border-warning/25 bg-warning/10 px-3.5 py-1.5 text-xs text-warning">
          <WifiOffIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span>
            <T>Offline. Showing last known task state.</T>
          </span>
        </div>
      ) : null}

      {searchOpen ? (
        <div className="border-b border-border/50 px-3.5 py-2">
          <input
            type="search"
            value={props.searchQuery}
            onChange={(event) => props.onChangeSearch(event.target.value)}
            placeholder={gt`Filter tasks...`}
            aria-label={gt`Filter tasks`}
            className="w-full rounded-lg border border-border/70 bg-background/70 px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-primary"
          />
        </div>
      ) : null}

      {props.tasks.length > 0 ? (
        <div className="flex items-center gap-1.5 overflow-x-auto px-3.5 py-2">
          {filters.map((item) => {
            const selected = props.filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={selected}
                onClick={() => props.onChangeFilter(item.id)}
                className={cn(
                  "shrink-0 cursor-pointer rounded-full px-2.5 py-1 text-2xs font-medium",
                  selected
                    ? "bg-primary text-primary-foreground"
                    : "border border-border/70 bg-background/50 text-muted-foreground hover:text-foreground",
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      ) : null}

      <div
        ref={scrollContainerRef}
        onScroll={(event) => props.onScrollOffsetChange(event.currentTarget.scrollTop)}
        className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-3 pt-1 pb-3"
      >
        {visibleTasks.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <p className="text-xs text-muted-foreground">
              {props.tasks.length === 0
                ? gt`No delegated tasks yet for this manager thread.`
                : gt`No tasks match the current filter.`}
            </p>
            {props.tasks.length === 0 && !props.isCurrentThreadManager ? (
              <button
                type="button"
                onClick={props.onPinCurrentAsManager}
                className="cursor-pointer rounded-full border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/20"
              >
                <T>Pin this thread as Main Manager</T>
              </button>
            ) : null}
          </div>
        ) : (
          visibleTasks.map((task) => (
            <WebTaskRow
              key={String(task.taskId)}
              task={task}
              onSelect={() =>
                props.onSelectTask(
                  task.taskId,
                  task.status === "needs_input" ? "question" : "output",
                )
              }
            />
          ))
        )}
      </div>
    </div>
  );
}

function WebTaskStatusBadge({ status }: { readonly status: TaskStatus }) {
  const m = useMessages();
  const tone =
    status === "needs_input"
      ? "border-warning/40 bg-warning/15 text-warning"
      : status === "running"
        ? "border-primary/40 bg-primary/15 text-primary"
        : status === "completed"
          ? "border-success/40 bg-success/15 text-success"
          : status === "failed"
            ? "border-destructive/40 bg-destructive/15 text-destructive"
            : "border-border bg-muted/60 text-muted-foreground";
  return (
    <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-3xs font-medium", tone)}>
      {taskStatusLabel(status, m)}
    </span>
  );
}

function WebTaskStatusIcon({ status }: { readonly status: TaskStatus }) {
  switch (status) {
    case "completed":
      return <CheckCircle2Icon aria-hidden="true" className="size-4 shrink-0 text-success" />;
    case "running":
      return (
        <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <PlayIcon aria-hidden="true" className="size-2.5 fill-current" />
        </span>
      );
    case "needs_input":
      return <AlertCircleIcon aria-hidden="true" className="size-4 shrink-0 text-warning" />;
    case "failed":
      return <XCircleIcon aria-hidden="true" className="size-4 shrink-0 text-destructive" />;
    default:
      return <ClockIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />;
  }
}

function WebTaskRow(props: { readonly task: TaskItem; readonly onSelect: () => void }) {
  const { task } = props;
  const barTone =
    task.status === "completed"
      ? "bg-success"
      : task.status === "failed"
        ? "bg-destructive"
        : task.status === "needs_input"
          ? "bg-warning"
          : "bg-primary";
  const subtitle = task.errorMessage ?? task.latestActivity ?? task.model ?? null;

  return (
    <button
      type="button"
      data-task-row-id={String(task.taskId)}
      onClick={props.onSelect}
      className={cn(
        "flex w-full cursor-pointer flex-col gap-1.5 rounded-xl border border-border/60 bg-background/50 px-3 py-2.5 text-left",
        "hover:border-primary/40 hover:bg-accent/25",
        "motion-safe:transition-colors motion-safe:duration-150 motion-reduce:transition-none",
      )}
    >
      <div className="flex w-full items-center gap-2">
        <WebTaskStatusIcon status={task.status} />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
          {task.title}
        </span>
        <WebTaskStatusBadge status={task.status} />
        {task.progressPercent !== null ? (
          <span className="shrink-0 text-xs font-medium text-muted-foreground tabular-nums">
            {task.progressPercent}%
          </span>
        ) : null}
        <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      </div>

      {task.progressPercent !== null || task.status === "running" ? (
        <div className="h-1 w-full overflow-hidden rounded-full bg-border/60">
          <div
            className={cn(
              "h-full rounded-full motion-safe:transition-[width] motion-safe:duration-200 motion-reduce:transition-none",
              barTone,
              task.progressPercent === null && "opacity-65",
            )}
            style={{ width: task.progressPercent !== null ? `${task.progressPercent}%` : "35%" }}
          />
        </div>
      ) : null}

      {subtitle ? (
        <span className="block w-full truncate text-2xs text-muted-foreground">{subtitle}</span>
      ) : null}
    </button>
  );
}

function WebTaskDetailView(props: {
  readonly environmentId: EnvironmentId;
  readonly detail: TaskDetail;
  readonly activeTab: TaskManagerDetailTab;
  readonly offline: boolean;
  readonly canOperateThread: boolean;
  readonly canReadHostFiles: boolean;
  readonly onBack: () => void;
  readonly onSelectTab: (tab: TaskManagerDetailTab) => void;
  readonly onOpenFullThread: (threadId: ThreadId) => void;
  readonly onOpenFileAttachment?: FloatingTaskManagerProps["onOpenFileAttachment"];
}) {
  const gt = useGT();
  const m = useMessages();
  const { task, outputs, logs, questions, approvals } = props.detail;
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);
  const [replyNotice, setReplyNotice] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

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
    setMenuOpen(false);
    const result = await interruptTurn({
      environmentId: props.environmentId,
      input: { threadId: task.childThreadId },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({ type: "error", title: gt`Could not stop task` });
    }
  };

  const tabs: ReadonlyArray<{
    readonly id: TaskManagerDetailTab;
    readonly label: string;
    readonly icon: typeof PlayIcon;
  }> = [
    { id: "output", label: gt`Output (${{ count: outputs.length }})`, icon: PlayIcon },
    { id: "logs", label: gt`Logs`, icon: TerminalIcon },
    {
      id: "question",
      label:
        questionBadgeCount > 0 ? gt`Question (${{ count: questionBadgeCount }})` : gt`Question`,
      icon: HelpCircleIcon,
    },
  ];

  return (
    <div data-task-manager-detail-view="true" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2.5">
        <button
          type="button"
          data-task-manager-back="true"
          aria-label={gt`Back to task list`}
          onClick={props.onBack}
          className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground hover:bg-accent/50"
        >
          <ArrowLeftIcon aria-hidden="true" className="size-4" />
        </button>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold text-foreground">{task.title}</h3>
          <div className="mt-0.5 flex items-center gap-1.5 text-2xs text-muted-foreground">
            <span
              className={cn(
                "size-2 rounded-full",
                task.status === "completed"
                  ? "bg-success"
                  : task.status === "failed"
                    ? "bg-destructive"
                    : task.status === "needs_input"
                      ? "bg-warning"
                      : "bg-primary",
              )}
            />
            <span className="truncate">
              {taskStatusLabel(task.status, m)}
              {task.progressPercent !== null ? ` · ${task.progressPercent}%` : ""}
              {task.model ? ` · ${task.model}` : ""}
            </span>
          </div>
        </div>
        <button
          type="button"
          aria-label={gt`Task actions`}
          onClick={() => setMenuOpen((value) => !value)}
          className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-accent/50 hover:text-foreground"
        >
          <MoreVerticalIcon aria-hidden="true" className="size-4" />
        </button>
      </div>

      {menuOpen ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-border/50 bg-muted/30 px-3 py-2">
          {task.childThreadId !== null ? (
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                props.onOpenFullThread(task.childThreadId!);
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-primary/35 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary hover:bg-primary/20"
            >
              <ExternalLinkIcon aria-hidden="true" className="size-3" />
              <span>
                <T>Open full thread</T>
              </span>
            </button>
          ) : null}
          {props.canOperateThread &&
          task.childThreadId !== null &&
          (task.status === "running" ||
            task.status === "queued" ||
            task.status === "needs_input") ? (
            <button
              type="button"
              onClick={() => void handleStopTask()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-destructive/40 bg-destructive/10 px-2.5 py-1 text-xs font-medium text-destructive hover:bg-destructive/20"
            >
              <SquareIcon aria-hidden="true" className="size-3 fill-current" />
              <span>
                <T>Stop task</T>
              </span>
            </button>
          ) : null}
        </div>
      ) : null}

      <div
        role="tablist"
        aria-label={gt`Task sections`}
        className="flex items-center gap-1.5 border-b border-border/50 px-3 py-2"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const selected = props.activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              data-task-detail-tab={tab.id}
              onClick={() => props.onSelectTab(tab.id)}
              className={cn(
                "flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-full border px-2 py-1.5 text-2xs font-medium",
                selected
                  ? "border-primary/60 bg-primary/15 text-primary"
                  : "border-transparent bg-muted/40 text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon aria-hidden="true" className="size-3 shrink-0" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-2.5">
        {props.activeTab === "output" ? (
          outputs.length === 0 ? (
            <p className="py-5 text-center text-xs text-muted-foreground">
              <T>No outputs generated by this task yet.</T>
            </p>
          ) : (
            outputs.map((output) => (
              <WebTaskOutputCard
                key={output.id}
                environmentId={props.environmentId}
                output={output}
                offline={props.offline}
                canReadHostFiles={props.canReadHostFiles}
                onOpenFileAttachment={props.onOpenFileAttachment}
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
            <p className="py-5 text-center text-xs text-muted-foreground">
              <T>No logs recorded yet.</T>
            </p>
          ) : (
            logs.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-col gap-0.5 rounded-lg border border-border/50 bg-background/50 px-2.5 py-2"
              >
                <span
                  className={cn(
                    "text-xs font-medium",
                    entry.level === "error" ? "text-destructive" : "text-foreground",
                  )}
                >
                  {entry.summary}
                </span>
                {entry.detail ? (
                  <span className="truncate font-mono text-2xs text-muted-foreground">
                    {entry.detail}
                  </span>
                ) : null}
              </div>
            ))
          )
        ) : approvals.length === 0 && questions.length === 0 ? (
          <p className="py-5 text-center text-xs text-muted-foreground">
            <T>No open questions or approvals.</T>
          </p>
        ) : (
          <>
            {approvals.map((approval) => (
              <WebTaskApprovalCard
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
                    toastManager.add({ type: "error", title: gt`Could not submit approval` });
                  }
                }}
              />
            ))}
            {questions.map((question) => (
              <WebTaskQuestionCard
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
                    toastManager.add({ type: "error", title: gt`Could not submit answer` });
                  }
                }}
              />
            ))}
          </>
        )}
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void handleSendReply();
        }}
        className="border-t border-border/60 px-3 py-2"
      >
        {replyNotice ? <p className="mb-1 text-2xs text-muted-foreground">{replyNotice}</p> : null}
        <div className="flex items-center gap-2">
          <input
            type="text"
            data-task-manager-reply-input="true"
            value={replyText}
            onChange={(event) => setReplyText(event.target.value)}
            disabled={!replyTarget.addressable || !props.canOperateThread || sending}
            placeholder={replyTarget.addressable ? gt`Reply to this task...` : replyTarget.reason}
            aria-label={gt`Reply to this task`}
            className="min-w-0 flex-1 rounded-full border border-border/70 bg-background/70 px-3 py-1.5 text-xs text-foreground outline-none focus:border-primary disabled:opacity-60"
          />
          <button
            type="submit"
            data-task-manager-reply-send="true"
            aria-label={gt`Send reply to task`}
            disabled={
              !replyTarget.addressable ||
              !props.canOperateThread ||
              sending ||
              replyText.trim().length === 0
            }
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground"
          >
            <SendIcon aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      </form>
    </div>
  );
}

function WebTaskOutputCard(props: {
  readonly environmentId: EnvironmentId;
  readonly output: TaskOutputItem;
  readonly offline: boolean;
  readonly canReadHostFiles: boolean;
  readonly onOpenFileAttachment?: FloatingTaskManagerProps["onOpenFileAttachment"];
  readonly onReferenceInReply: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { output } = props;
  const canShareWeb =
    typeof navigator !== "undefined" &&
    (typeof navigator.share === "function" || typeof navigator.clipboard?.writeText === "function");
  const availability = resolveOutputAvailability(
    output,
    {
      offline: props.offline,
      canReadHostFiles: props.canReadHostFiles,
      canShare: canShareWeb,
    },
    m,
  );
  const resource = availability.canOpen && output.assetResource ? output.assetResource : null;
  const assetState = useAssetUrlState(props.environmentId, resource);
  const refreshAssetUrl = useAssetUrlRefresh(props.environmentId, resource);
  const url = assetState._tag === "Success" ? assetState.url : null;
  const sizeLabel = formatTaskBytes(output.sizeBytes);
  const metaText = [output.mimeType, sizeLabel].filter(Boolean).join(" · ");

  const handleDownload = async () => {
    if (!availability.canDownload) return;
    const resolvedUrl = url ?? (await refreshAssetUrl());
    if (!resolvedUrl) {
      toastManager.add({ type: "error", title: gt`Could not download ${{ name: output.name }}` });
      return;
    }
    const anchor = document.createElement("a");
    anchor.href = resolvedUrl;
    anchor.download = output.name;
    anchor.click();
  };

  const handleShare = async () => {
    if (!availability.canShare) return;
    const resolvedUrl = url ?? (await refreshAssetUrl());
    if (!resolvedUrl) {
      toastManager.add({ type: "error", title: gt`Could not share ${{ name: output.name }}` });
      return;
    }
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: output.name, url: resolvedUrl });
        return;
      } catch {
        return;
      }
    }
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      await navigator.clipboard.writeText(resolvedUrl);
      toastManager.add({ type: "success", title: gt`Copied output link` });
    }
  };

  const handleOpen = async () => {
    if (!availability.canOpen) return;
    if (output.attachmentId && props.onOpenFileAttachment) {
      props.onOpenFileAttachment({
        id: output.attachmentId,
        name: output.name,
        mimeType: output.mimeType ?? "application/octet-stream",
        sizeBytes: output.sizeBytes ?? 0,
      });
      return;
    }
    const resolvedUrl = url ?? (await refreshAssetUrl());
    if (resolvedUrl) {
      window.open(resolvedUrl, "_blank", "noopener,noreferrer");
    }
  };

  return (
    <div
      data-task-output-id={output.id}
      className="flex items-center gap-2.5 rounded-xl border border-border/60 bg-background/50 p-2"
    >
      <div className="flex h-12 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted/60">
        {output.kind === "image" && url ? (
          <img src={url} alt={output.name} className="size-full object-cover" />
        ) : output.kind === "image" ? (
          <ImageIcon aria-hidden="true" className="size-4 text-muted-foreground" />
        ) : output.kind === "video" ? (
          <PlayIcon aria-hidden="true" className="size-4 text-muted-foreground" />
        ) : (
          <FileTextIcon aria-hidden="true" className="size-4 text-muted-foreground" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-medium text-foreground">{output.name}</p>
        <p className="truncate text-2xs text-muted-foreground">
          {availability.reason ?? (metaText || output.kind)}
        </p>
        <div className="mt-1 flex items-center gap-2">
          <button
            type="button"
            aria-label={gt`Download ${{ name: output.name }}`}
            disabled={!availability.canDownload}
            onClick={() => void handleDownload()}
            className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-accent/50 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35"
          >
            <DownloadIcon aria-hidden="true" className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={gt`Share ${{ name: output.name }}`}
            disabled={!availability.canShare}
            onClick={() => void handleShare()}
            className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-accent/50 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Share2Icon aria-hidden="true" className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={gt`Open ${{ name: output.name }}`}
            disabled={!availability.canOpen}
            onClick={() => void handleOpen()}
            className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-accent/50 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35"
          >
            <ExternalLinkIcon aria-hidden="true" className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={gt`Reference ${{ name: output.name }} in reply`}
            onClick={props.onReferenceInReply}
            className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-accent/50 hover:text-foreground"
          >
            <ReplyIcon aria-hidden="true" className="size-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

function WebTaskApprovalCard(props: {
  readonly approval: TaskApprovalItem;
  readonly onDecision: (decision: "accept" | "decline") => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-warning/35 bg-warning/10 p-2.5">
      <p className="text-xs font-semibold text-foreground">{props.approval.title}</p>
      {props.approval.detail ? (
        <p className="line-clamp-3 font-mono text-2xs text-muted-foreground">
          {props.approval.detail}
        </p>
      ) : null}
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={!props.approval.canApprove || busy}
          onClick={async () => {
            setBusy(true);
            await props.onDecision("accept");
            setBusy(false);
          }}
          className="cursor-pointer rounded-lg bg-primary px-3 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <T>Approve</T>
        </button>
        <button
          type="button"
          disabled={!props.approval.canApprove || busy}
          onClick={async () => {
            setBusy(true);
            await props.onDecision("decline");
            setBusy(false);
          }}
          className="cursor-pointer rounded-lg border border-border px-3 py-1 text-xs font-medium text-foreground hover:bg-accent/50 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <T>Decline</T>
        </button>
      </div>
    </div>
  );
}

function WebTaskQuestionCard(props: {
  readonly questionItem: TaskQuestionItem;
  readonly onSubmit: (answers: Record<string, string>) => Promise<void>;
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-primary/35 bg-primary/10 p-2.5">
      {props.questionItem.questions.map((question) => (
        <div key={question.id} className="flex flex-col gap-1.5">
          <p className="text-xs font-semibold text-foreground">{question.question}</p>
          <div className="flex flex-wrap gap-1.5">
            {question.options.map((option) => {
              const selected = answers[question.id] === option.label;
              return (
                <button
                  key={option.label}
                  type="button"
                  disabled={!props.questionItem.canRespond || busy}
                  onClick={() =>
                    setAnswers((current) => ({ ...current, [question.id]: option.label }))
                  }
                  className={cn(
                    "cursor-pointer rounded-full border px-2.5 py-1 text-xs",
                    selected
                      ? "border-primary bg-primary font-medium text-primary-foreground"
                      : "border-border bg-background/70 text-foreground hover:border-primary/50",
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <button
        type="button"
        disabled={!props.questionItem.canRespond || busy || Object.keys(answers).length === 0}
        onClick={async () => {
          setBusy(true);
          await props.onSubmit(answers);
          setBusy(false);
        }}
        className="self-start cursor-pointer rounded-lg bg-primary px-3 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <T>Submit answer</T>
      </button>
    </div>
  );
}
