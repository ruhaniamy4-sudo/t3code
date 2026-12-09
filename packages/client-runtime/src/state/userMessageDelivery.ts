import type {
  OrchestrationV2RunStatus,
  OrchestrationV2TurnItemStatus,
  OrchestrationV2UserMessageInputIntent,
  UserMessageDeliveryState,
} from "@t3tools/contracts";

export type { UserMessageDeliveryState };

export interface UserMessageDeliveryStateInput {
  /** Authoritative server-emitted delivery state when present. */
  readonly deliveryState?: UserMessageDeliveryState | undefined;
  readonly turnItemStatus?: OrchestrationV2TurnItemStatus | undefined;
  readonly inputIntent?: OrchestrationV2UserMessageInputIntent | undefined;
  readonly runStatus?: OrchestrationV2RunStatus | undefined;
  /** True when the message only exists in a local client outbox and has not been accepted by the server. */
  readonly pendingLocal?: boolean | undefined;
  /** True when the server has acknowledged receipt of the message command. */
  readonly serverAccepted?: boolean | undefined;
}

/**
 * Resolves the honest delivery lifecycle state (`queued` | `delivered` | `acknowledged`)
 * for a user message, preferring authoritative server `deliveryState` and falling back
 * cleanly to turn-item/run/outbox signals for backward compatibility.
 */
export function resolveUserMessageDeliveryState(
  input: UserMessageDeliveryStateInput,
): UserMessageDeliveryState {
  if (input.deliveryState !== undefined) {
    return input.deliveryState;
  }
  if (input.pendingLocal === true && input.serverAccepted !== true) {
    return "queued";
  }
  if (input.inputIntent === "queued_turn") {
    if (input.runStatus === "queued" || input.turnItemStatus === "pending") {
      return "queued";
    }
    if (input.runStatus === "preparing" || input.runStatus === "starting") {
      return "delivered";
    }
    return "acknowledged";
  }
  if (input.inputIntent === "steer" || input.inputIntent === "promoted_queued_to_steer") {
    if (input.turnItemStatus === "pending") {
      // Steer is in the provider runtime waiting for next-step intake confirmation.
      return "delivered";
    }
    if (input.turnItemStatus === "completed") {
      return "acknowledged";
    }
    return input.serverAccepted ? "delivered" : "queued";
  }
  if (input.runStatus === "queued") {
    return "queued";
  }
  if (input.runStatus === "preparing" || input.runStatus === "starting") {
    return "delivered";
  }
  if (input.turnItemStatus === "pending") {
    return "queued";
  }
  return "acknowledged";
}

export function isUserMessageDeliveryTerminal(state: UserMessageDeliveryState): boolean {
  return state === "acknowledged";
}

export function isUserMessageAwaitingAgentIntake(state: UserMessageDeliveryState): boolean {
  return state === "queued" || state === "delivered";
}
