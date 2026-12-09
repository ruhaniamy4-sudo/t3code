import { describe, expect, it } from "vite-plus/test";

import {
  extractUserMessageDeliveryState,
  resolveUserMessageDeliveryBadge,
  resolveUserMessageDeliveryState,
} from "./TimelineUserMessageRow.logic";

describe("TimelineUserMessageRow delivery badges", () => {
  it("resolves queued, delivered, and acknowledged states explicitly", () => {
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
      }),
    ).toBe("delivered");
    expect(
      resolveUserMessageDeliveryState({
        deliveryState: "acknowledged",
        inputIntent: "steer",
      }),
    ).toBe("acknowledged");
  });

  it("renders queued, delivered, and acknowledged labels without stuck 'waiting to be read' copy", () => {
    const queued = resolveUserMessageDeliveryBadge({
      intent: "steer",
      deliveryState: "queued",
    });
    const delivered = resolveUserMessageDeliveryBadge({
      intent: "steer",
      turnItemStatus: "pending",
    });
    const acknowledged = resolveUserMessageDeliveryBadge({
      intent: "promoted_queued_to_steer",
      turnItemStatus: "running",
    });

    expect(queued?.label).toBe("Steer · Queued");
    expect(queued?.deliveryState).toBe("queued");
    expect(delivered?.label).toBe("Steer · Delivered");
    expect(delivered?.deliveryState).toBe("delivered");
    expect(delivered?.label).not.toContain("waiting to be read");
    expect(acknowledged?.label).toBe("Steer · Acknowledged");
    expect(acknowledged?.deliveryState).toBe("acknowledged");
  });

  it("supports queued_turn badges and hides continued steer rows", () => {
    expect(
      resolveUserMessageDeliveryBadge({
        intent: "queued_turn",
        turnItemStatus: "pending",
      })?.label,
    ).toBe("Queued");
    expect(
      resolveUserMessageDeliveryBadge({
        intent: "steer",
        deliveryState: "delivered",
        continuesSteer: true,
      }),
    ).toBeNull();
    expect(extractUserMessageDeliveryState({ deliveryState: "delivered" })).toBe("delivered");
  });
});
