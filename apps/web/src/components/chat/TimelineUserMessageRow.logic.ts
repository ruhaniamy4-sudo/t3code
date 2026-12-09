import { type ChatFileAttachment, type ChatImageAttachment } from "../../types";
import type {
  ComposerContextRecord,
  KnownComposerContextRecord,
  OrchestrationV2TurnItem,
  OrchestrationV2UserMessageInputIntent,
} from "@t3tools/contracts";
import { msg } from "gt-react";
import { m, type MessageResolver } from "~/i18n/messages";
import { asKnownContextRecord } from "~/lib/composerContextRecords";

export type UserMessageDeliveryState = "queued" | "delivered" | "acknowledged";

export interface UserMessageDeliveryBadge {
  readonly label: string;
  readonly tooltip: string;
  readonly deliveryState: UserMessageDeliveryState;
  readonly isSteer: boolean;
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

export function resolveUserMessageDeliveryState(input: {
  readonly deliveryState?: UserMessageDeliveryState | null | undefined;
  readonly turnItemStatus?: OrchestrationV2TurnItem["status"] | null | undefined;
  readonly inputIntent?: OrchestrationV2UserMessageInputIntent | null | undefined;
}): UserMessageDeliveryState | null {
  if (
    input.deliveryState === "queued" ||
    input.deliveryState === "delivered" ||
    input.deliveryState === "acknowledged"
  ) {
    return input.deliveryState;
  }
  if (input.inputIntent === "steer" || input.inputIntent === "promoted_queued_to_steer") {
    if (input.turnItemStatus === "waiting") return "queued";
    if (input.turnItemStatus === "pending") return "delivered";
    if (input.turnItemStatus === "running" || input.turnItemStatus === "completed") {
      return "acknowledged";
    }
    return null;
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

export function resolveUserMessageDeliveryBadge(
  input: {
    readonly intent: OrchestrationV2UserMessageInputIntent | undefined;
    readonly deliveryState?: UserMessageDeliveryState | null | undefined;
    readonly turnItemStatus?: OrchestrationV2TurnItem["status"] | null | undefined;
    readonly continuesSteer?: boolean | undefined;
  },
  resolve: MessageResolver = m,
): UserMessageDeliveryBadge | null {
  if (input.continuesSteer) return null;
  const isSteer = input.intent === "steer" || input.intent === "promoted_queued_to_steer";
  const state = resolveUserMessageDeliveryState({
    deliveryState: input.deliveryState,
    turnItemStatus: input.turnItemStatus,
    inputIntent: input.intent,
  });

  if (state === "queued") {
    return {
      label: isSteer ? resolve(msg("Steer · Queued")) : resolve(msg("Queued")),
      tooltip: isSteer
        ? resolve(msg("Queued for delivery into the active turn."))
        : resolve(msg("Queued for delivery to the agent.")),
      deliveryState: "queued",
      isSteer,
    };
  }
  if (state === "delivered") {
    return {
      label: isSteer ? resolve(msg("Steer · Delivered")) : resolve(msg("Delivered")),
      tooltip: isSteer
        ? resolve(msg("Delivered to the agent runtime and waiting for turn intake."))
        : resolve(msg("Delivered to the agent runtime.")),
      deliveryState: "delivered",
      isSteer,
    };
  }
  if (state === "acknowledged") {
    if (input.intent === "promoted_queued_to_steer") {
      return {
        label: resolve(msg("Steer · Acknowledged")),
        tooltip: resolve(
          msg("Originally queued, then promoted and acknowledged by the active turn."),
        ),
        deliveryState: "acknowledged",
        isSteer: true,
      };
    }
    if (input.intent === "steer") {
      return {
        label: resolve(msg("Steer · Acknowledged")),
        tooltip: resolve(msg("Acknowledged by the active turn.")),
        deliveryState: "acknowledged",
        isSteer: true,
      };
    }
    if (input.deliveryState === "acknowledged") {
      return {
        label: resolve(msg("Acknowledged")),
        tooltip: resolve(msg("Acknowledged by the agent.")),
        deliveryState: "acknowledged",
        isSteer: false,
      };
    }
    return null;
  }
  if (isSteer) {
    return {
      label: resolve(msg("Steer · Acknowledged")),
      tooltip:
        input.intent === "promoted_queued_to_steer"
          ? resolve(msg("Originally queued, then promoted to steer the active turn"))
          : resolve(msg("Steered the active turn")),
      deliveryState: "acknowledged",
      isSteer: true,
    };
  }
  return null;
}

export function userMessageFileLabel(
  file: Pick<ChatFileAttachment, "name" | "source">,
  resolve: MessageResolver = m,
) {
  return file.source?._tag === "pasted-text" ? resolve(msg("Pasted text")) : file.name;
}

/** An annotation owns only the screenshot its record names; messages from before structured context matched by file name. */
export function resolvePreviewAnnotationImage(input: {
  record: Extract<KnownComposerContextRecord, { kind: "preview-annotation" }>;
  recordsById: ReadonlyMap<string, ComposerContextRecord>;
  userImages: ReadonlyArray<ChatImageAttachment>;
  legacy: boolean;
}): ChatImageAttachment | null {
  if (input.record.screenshotContextId) {
    const screenshotRecord = asKnownContextRecord(
      input.recordsById.get(input.record.screenshotContextId),
    );
    return screenshotRecord?.kind === "image"
      ? (input.userImages.find((image) => image.id === screenshotRecord.attachmentId) ?? null)
      : null;
  }
  if (!input.legacy) return null;
  return (
    input.userImages.find(
      (image) => image.name === `preview-annotation-${input.record.annotationId}.png`,
    ) ?? null
  );
}
