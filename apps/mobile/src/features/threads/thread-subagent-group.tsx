import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages, plural, part } from "gt-react-native";
import { StackActions, useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { summarizeSubagentStatuses } from "@t3tools/client-runtime/state/subagent-display";
import { isActiveSubagentStatus } from "@t3tools/client-runtime/state/subagentRuntime";
import type { EnvironmentId, OrchestrationV2Subagent } from "@t3tools/contracts";
import { Pressable, View, type ColorValue } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import type { ThreadFeedActivity } from "@t3tools/client-runtime/work-log/thread-feed";
import { environmentThreadDetails } from "../../state/threads";
import { subagentCardElapsed } from "./subagent-card-presentation";
import { useVisibleSecondClock } from "./use-visible-second-clock";
import { subagentThreadTarget } from "@t3tools/client-runtime/state/thread-subagents";
import { useLinkedThreadReach } from "../../state/linkedThread";
import { WorkLogBlock } from "./work-log-layout";
import {
  formatCompactTaskConfirmationLine,
  type TaskStatus,
} from "../task-manager/taskManagerModel";
import { taskManagerStore } from "../task-manager/taskManagerStore";

import { useOpenThreadInspector } from "./thread-inspector-navigation";
import { useOpenLinkedThreadRead } from "./useOpenLinkedThread";

type AgentTiming = Pick<OrchestrationV2Subagent, "status" | "startedAt" | "completedAt">;

function mapSubagentStatus(status: OrchestrationV2Subagent["status"]): TaskStatus {
  switch (status) {
    case "completed":
    case "idle":
      return "completed";
    case "failed":
      return "failed";
    case "cancelled":
      return "cancelled";
    case "interrupted":
      return "interrupted";
    case "pending":
      return "queued";
    default:
      return "running";
  }
}

function SubagentElapsed({ agents }: { readonly agents: ReadonlyArray<AgentTiming> }) {
  const live = agents.some((agent) => isActiveSubagentStatus(agent.status));
  const nowMs = useVisibleSecondClock(live);
  const messages = useMessages();
  const elapsed = subagentCardElapsed(agents, nowMs, messages);
  return elapsed ? (
    <Text className="shrink-0 text-xs tabular-nums text-foreground-muted">{elapsed}</Text>
  ) : null;
}

function CompactStatusDot({ status }: { readonly status: TaskStatus }) {
  if (status === "completed") {
    return <SymbolView name="checkmark.circle.fill" size={14} tintColor="#10B981" />;
  }
  if (status === "failed") {
    return <SymbolView name="xmark.circle.fill" size={14} tintColor="#F43F5E" />;
  }
  if (status === "running") {
    return <View className="size-2.5 rounded-full bg-blue-500" />;
  }
  return <View className="size-2.5 rounded-full bg-foreground-muted/50" />;
}

export function ThreadSubagentGroup(props: {
  readonly activities: ReadonlyArray<ThreadFeedActivity>;
  readonly environmentId: EnvironmentId;
  readonly anchorKey: string;
  readonly expandedRows: Readonly<Record<string, boolean>>;
  readonly iconSubtleColor: ColorValue;
  readonly onToggleRow: (rowId: string, anchorKey: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const openInspector = useOpenThreadInspector();
  const openLinkedRead = useOpenLinkedThreadRead();
  const members = props.activities.flatMap(({ projectedItem }) =>
    projectedItem.item.type === "subagent" ? [projectedItem.item] : [],
  );
  const liveAgents = useAtomValue(
    environmentThreadDetails.threadAtom(scopeThreadRef(props.environmentId, members[0]!.threadId)),
    (thread) => thread?.projection.subagents,
  );
  const agents = members.map((item) => {
    const live = liveAgents?.find((agent) => agent.id === item.subagentId);
    return {
      ...item,
      item,
      status: live?.status ?? item.status,
      startedAt: live?.startedAt ?? item.startedAt,
      completedAt: live?.completedAt ?? item.completedAt,
      result: live?.result ?? item.result,
      progress: live?.progress ?? item.progress,
      model: live?.model ?? null,
      modelSelection: live?.modelSelection,
    };
  });
  const reach = useLinkedThreadReach(props.environmentId, agents);
  const grouped = agents.length > 1;
  const label = gt`${plural(
    { count: agents.length },
    {
      one: part`${{ count: agents.length }} subagent`,
      other: part`${{ count: agents.length }} subagents`,
    },
  )}`;
  const summary = summarizeSubagentStatuses(
    agents.map((agent) => agent.status),
    messages,
  );
  const expanded = props.expandedRows[props.anchorKey] ?? false;

  const openAgentThread = (
    agent: (typeof agents)[number],
    target: ReturnType<typeof subagentThreadTarget>,
  ) => {
    if (target === null) {
      taskManagerStore.selectTask(props.environmentId, agent.subagentId);
      return;
    }
    if (target.linked !== undefined) {
      openLinkedRead(target, target.linked, agent.title, {
        source: {
          environmentId: props.environmentId,
          threadId: members[0]!.threadId,
        },
      });
      return;
    }
    if (
      openInspector(
        { environmentId: props.environmentId, threadId: members[0]!.threadId },
        {
          type: "thread",
          environmentId: target.environmentId,
          threadId: target.threadId,
        },
      )
    )
      return;
    navigation.dispatch(
      StackActions.push("Thread", {
        environmentId: String(target.environmentId),
        threadId: String(target.threadId),
      }),
    );
  };

  return (
    <WorkLogBlock>
      {grouped ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`${{ label }}, ${{ summary }}`}
          accessibilityState={{ expanded }}
          onPress={() => props.onToggleRow(props.anchorKey, props.anchorKey)}
          className="flex-row items-center gap-2 py-1.5 active:opacity-75"
        >
          <SymbolView name="list.number" size={14} tintColor="#3B82F6" />
          <Text numberOfLines={1} className="min-w-0 flex-1 font-t3-medium text-xs text-foreground">
            {label}
            <Text className="font-sans text-xs text-foreground-muted">{` · ${summary}`}</Text>
          </Text>
          <SubagentElapsed agents={agents} />
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={11}
            tintColor={props.iconSubtleColor}
          />
        </Pressable>
      ) : null}
      {!grouped || expanded ? (
        <View className="gap-1 py-0.5">
          {agents.map((agent) => {
            const target = subagentThreadTarget(
              agent,
              props.environmentId,
              reach.ownConnection,
              reach.isLinked,
            );
            const taskStatus = mapSubagentStatus(agent.status);
            const confirmationLine = formatCompactTaskConfirmationLine({
              title: agent.title ?? agent.prompt,
              status: taskStatus,
              detail: agent.progress ?? agent.result,
            });
            return (
              <Pressable
                key={agent.item.id}
                accessible
                accessibilityRole="button"
                accessibilityLabel={confirmationLine}
                accessibilityHint={
                  target === null
                    ? gt`Provider-managed agent`
                    : target.linked === undefined
                      ? gt`Opens this agent's thread`
                      : gt`Opens a read-only view of this agent's thread on ${{ label: target.linked.label }}`
                }
                onPress={() => taskManagerStore.selectTask(props.environmentId, agent.subagentId)}
                onLongPress={() => openAgentThread(agent, target)}
                className="flex-row items-center gap-2 rounded-lg px-2 py-1.5 active:bg-subtle"
              >
                <CompactStatusDot status={taskStatus} />
                <Text
                  numberOfLines={1}
                  className={cn(
                    "min-w-0 flex-1 text-xs",
                    taskStatus === "failed" ? "text-rose-400" : "text-foreground-secondary",
                  )}
                >
                  {confirmationLine}
                </Text>
                <SubagentElapsed agents={[agent]} />
                <SymbolView name="chevron.right" size={11} tintColor={props.iconSubtleColor} />
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </WorkLogBlock>
  );
}
