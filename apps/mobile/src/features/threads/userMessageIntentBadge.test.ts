import { describe, expect, it } from "vite-plus/test";

import {
  extractUserMessageDeliveryState,
  resolveUserMessageDeliveryState,
  resolveUserMessageIntentBadge,
} from "./userMessageIntentBadge";

describe("resolveUserMessageDeliveryState", () => {
  it("honors explicit queued, delivered, and acknowledged states from runtime payloads", () => {
    expect(
      resolveUserMessageDeliveryState({
        deliveryState: "queued",
        inputIntent: "steer",
        turnItemStatus: "completed",
      }),
    ).toBe("queued");
    expect(
      resolveUserMessageDeliveryState({
        deliveryState: "delivered",
        inputIntent: "steer",
        turnItemStatus: "pending",
      }),
    ).toBe("delivered");
    expect(
      resolveUserMessageDeliveryState({
        deliveryState: "acknowledged",
        inputIntent: "steer",
        turnItemStatus: "pending",
      }),
    ).toBe("acknowledged");
  });

  it("derives queued for unaccepted local outbox messages", () => {
    expect(
      resolveUserMessageDeliveryState({
        inputIntent: "steer",
        pendingLocal: true,
        serverAccepted: false,
      }),
    ).toBe("queued");
  });

  it("derives queued, delivered, and acknowledged across steer and queued turn statuses", () => {
    expect(
      resolveUserMessageDeliveryState({ inputIntent: "steer", turnItemStatus: "waiting" }),
    ).toBe("queued");
    expect(
      resolveUserMessageDeliveryState({ inputIntent: "steer", turnItemStatus: "pending" }),
    ).toBe("delivered");
    expect(
      resolveUserMessageDeliveryState({ inputIntent: "steer", turnItemStatus: "running" }),
    ).toBe("acknowledged");
    expect(
      resolveUserMessageDeliveryState({ inputIntent: "queued_turn", turnItemStatus: "pending" }),
    ).toBe("queued");
    expect(
      resolveUserMessageDeliveryState({ inputIntent: "queued_turn", turnItemStatus: "completed" }),
    ).toBe("acknowledged");
  });

  it("extracts valid deliveryState strings structurally", () => {
    expect(extractUserMessageDeliveryState({ deliveryState: "queued" })).toBe("queued");
    expect(extractUserMessageDeliveryState({ deliveryState: "delivered" })).toBe("delivered");
    expect(extractUserMessageDeliveryState({ deliveryState: "acknowledged" })).toBe("acknowledged");
    expect(extractUserMessageDeliveryState({ deliveryState: "unknown" })).toBeUndefined();
    expect(extractUserMessageDeliveryState(null)).toBeUndefined();
  });
});

describe("resolveUserMessageIntentBadge", () => {
  it("renders queued, delivered, and acknowledged labels and never emits 'Steer · waiting to be read'", () => {
    const queued = resolveUserMessageIntentBadge("steer", { deliveryState: "queued" });
    const delivered = resolveUserMessageIntentBadge("steer", { deliveryState: "delivered" });
    const acknowledged = resolveUserMessageIntentBadge("steer", { deliveryState: "acknowledged" });
    const legacyUnread = resolveUserMessageIntentBadge("steer", true);

    expect(queued?.label).toBe("Steer · Queued");
    expect(queued?.deliveryState).toBe("queued");
    expect(delivered?.label).toBe("Steer · Delivered");
    expect(delivered?.deliveryState).toBe("delivered");
    expect(acknowledged?.label).toBe("Steer · Acknowledged");
    expect(acknowledged?.deliveryState).toBe("acknowledged");
    expect(legacyUnread?.label).toBe("Steer · Delivered");
    expect(legacyUnread?.label).not.toContain("waiting to be read");
  });

  it("shows honest delivery badges for non-steer queued_turn messages", () => {
    expect(resolveUserMessageIntentBadge("queued_turn", { deliveryState: "queued" })?.label).toBe(
      "Queued",
    );
    expect(
      resolveUserMessageIntentBadge("queued_turn", { deliveryState: "delivered" })?.label,
    ).toBe("Delivered");
    expect(
      resolveUserMessageIntentBadge("queued_turn", { deliveryState: "acknowledged" })?.label,
    ).toBe("Acknowledged");
    expect(resolveUserMessageIntentBadge("turn_start")).toBeNull();
  });
});
