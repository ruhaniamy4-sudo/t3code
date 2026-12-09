import { describe, expect, it } from "vite-plus/test";

import {
  isUserMessageAwaitingAgentIntake,
  isUserMessageDeliveryTerminal,
  resolveUserMessageDeliveryState,
} from "./userMessageDelivery.ts";

describe("resolveUserMessageDeliveryState", () => {
  it("prefers authoritative server deliveryState across queued -> delivered -> acknowledged", () => {
    expect(
      resolveUserMessageDeliveryState({
        deliveryState: "queued",
        turnItemStatus: "pending",
        inputIntent: "steer",
      }),
    ).toBe("queued");

    expect(
      resolveUserMessageDeliveryState({
        deliveryState: "delivered",
        turnItemStatus: "pending",
        inputIntent: "steer",
      }),
    ).toBe("delivered");

    expect(
      resolveUserMessageDeliveryState({
        deliveryState: "acknowledged",
        turnItemStatus: "completed",
        inputIntent: "steer",
      }),
    ).toBe("acknowledged");
  });

  it("derives queued -> delivered -> acknowledged honestly when falling back to legacy turn/outbox fields", () => {
    expect(
      resolveUserMessageDeliveryState({
        pendingLocal: true,
        serverAccepted: false,
      }),
    ).toBe("queued");

    expect(
      resolveUserMessageDeliveryState({
        inputIntent: "queued_turn",
        runStatus: "queued",
        turnItemStatus: "pending",
      }),
    ).toBe("queued");

    expect(
      resolveUserMessageDeliveryState({
        inputIntent: "steer",
        turnItemStatus: "pending",
        serverAccepted: true,
      }),
    ).toBe("delivered");

    expect(
      resolveUserMessageDeliveryState({
        inputIntent: "promoted_queued_to_steer",
        turnItemStatus: "completed",
      }),
    ).toBe("acknowledged");

    expect(
      resolveUserMessageDeliveryState({
        inputIntent: "turn_start",
        runStatus: "starting",
      }),
    ).toBe("delivered");

    expect(
      resolveUserMessageDeliveryState({
        inputIntent: "turn_start",
        runStatus: "running",
      }),
    ).toBe("acknowledged");
  });

  it("reports terminal vs awaiting-intake helpers accurately", () => {
    expect(isUserMessageAwaitingAgentIntake("queued")).toBe(true);
    expect(isUserMessageAwaitingAgentIntake("delivered")).toBe(true);
    expect(isUserMessageAwaitingAgentIntake("acknowledged")).toBe(false);

    expect(isUserMessageDeliveryTerminal("queued")).toBe(false);
    expect(isUserMessageDeliveryTerminal("delivered")).toBe(false);
    expect(isUserMessageDeliveryTerminal("acknowledged")).toBe(true);
  });
});
