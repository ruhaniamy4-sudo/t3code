import type {
  OrchestrationV2TurnItem,
  OrchestrationV2UserMessageInputIntent,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

export type UserMessageDeliveryState = "queued" | "delivered" | "acknowledged";

export interface UserMessageIntentBadgePresentation {
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly deliveryState?: UserMessageDeliveryState;
}

export interface ResolveUserMessageDeliveryStateInput {
  readonly deliveryState?: UserMessageDeliveryState | null | undefined;
  readonly turnItemStatus?: OrchestrationV2TurnItem["status"] | null | undefined;
  readonly inputIntent?: OrchestrationV2UserMessageInputIntent | null | undefined;
  readonly pendingLocal?: boolean | undefined;
  readonly serverAccepted?: boolean | undefined;
}

export function extractUserMessageDeliveryState(
  candidate: unknown,
): UserMessageDeliveryState | undefined {
  if (typeof candidate !== "object" || candidate === null || !("deliveryState" in candidate)) {
    return undefined;
  }
  const value = (candidate as { readonly deliveryState?: unknown }).deliveryState;
  return value === "queued" || value === "delivered" || value === "acknowledged"
    ? value
    : undefined;
}

export function resolveUserMessageDeliveryState(
  input: ResolveUserMessageDeliveryStateInput,
): UserMessageDeliveryState | null {
  if (
    input.deliveryState === "queued" ||
    input.deliveryState === "delivered" ||
    input.deliveryState === "acknowledged"
  ) {
    return input.deliveryState;
  }
  if (input.pendingLocal && !input.serverAccepted) {
    return "queued";
  }
  if (input.inputIntent === "steer" || input.inputIntent === "promoted_queued_to_steer") {
    if (input.turnItemStatus === "waiting") return "queued";
    if (input.turnItemStatus === "pending") return "delivered";
    if (input.turnItemStatus === "running" || input.turnItemStatus === "completed") {
      return "acknowledged";
    }
    return input.serverAccepted ? "delivered" : null;
  }
  if (input.inputIntent === "queued_turn") {
    if (input.turnItemStatus === "pending" || input.turnItemStatus === "waiting") {
      return "queued";
    }
    if (input.turnItemStatus === "running" || input.turnItemStatus === "completed") {
      return "acknowledged";
    }
  }
  return null;
}

export interface UserMessageIntentBadgeOptions {
  readonly unread?: boolean | undefined;
  readonly deliveryState?: UserMessageDeliveryState | null | undefined;
}

export function resolveUserMessageIntentBadge(
  intent: OrchestrationV2UserMessageInputIntent | undefined,
  unreadOrOptions: boolean | UserMessageIntentBadgeOptions = false,
  resolve: MessageResolver = m,
): UserMessageIntentBadgePresentation | null {
  const options: UserMessageIntentBadgeOptions =
    typeof unreadOrOptions === "boolean" ? { unread: unreadOrOptions } : unreadOrOptions;
  const isSteer = intent === "steer" || intent === "promoted_queued_to_steer";
  const effectiveDeliveryState: UserMessageDeliveryState | null =
    options.deliveryState ??
    (options.unread && isSteer
      ? "delivered"
      : options.unread && intent === "queued_turn"
        ? "queued"
        : null);

  if (effectiveDeliveryState === "queued") {
    return isSteer
      ? {
          label: resolve(msg("Steer · Queued")),
          accessibilityLabel: resolve(msg("Steer queued for delivery")),
          deliveryState: "queued",
        }
      : {
          label: resolve(msg("Queued")),
          accessibilityLabel: resolve(msg("Message queued for delivery")),
          deliveryState: "queued",
        };
  }

  if (effectiveDeliveryState === "delivered") {
    return isSteer
      ? {
          label: resolve(msg("Steer · Delivered")),
          accessibilityLabel: resolve(msg("Steer delivered to the agent")),
          deliveryState: "delivered",
        }
      : {
          label: resolve(msg("Delivered")),
          accessibilityLabel: resolve(msg("Message delivered to the agent")),
          deliveryState: "delivered",
        };
  }

  if (effectiveDeliveryState === "acknowledged") {
    if (intent === "promoted_queued_to_steer") {
      return {
        label: resolve(msg("Steer · Acknowledged")),
        accessibilityLabel: resolve(
          msg("Originally queued, then promoted to steer the active turn"),
        ),
        deliveryState: "acknowledged",
      };
    }
    if (intent === "steer") {
      return {
        label: resolve(msg("Steer · Acknowledged")),
        accessibilityLabel: resolve(msg("Steered the active turn")),
        deliveryState: "acknowledged",
      };
    }
    return {
      label: resolve(msg("Acknowledged")),
      accessibilityLabel: resolve(msg("Message acknowledged by the agent")),
      deliveryState: "acknowledged",
    };
  }

  switch (intent) {
    case "steer":
      return {
        label: resolve(msg({ context: "badge, message sent into the running turn" })`Steer`),
        accessibilityLabel: resolve(msg("Steered the active turn")),
        deliveryState: "acknowledged",
      };
    case "promoted_queued_to_steer":
      return {
        label: resolve(msg({ context: "badge, message sent into the running turn" })`Steer`),
        accessibilityLabel: resolve(
          msg("Originally queued, then promoted to steer the active turn"),
        ),
        deliveryState: "acknowledged",
      };
    case "queued_turn":
    case "turn_start":
    case undefined:
      return null;
  }
}
