import { describe, expect, it } from "@effect/vitest";

import {
  EMPTY_INCOMING_SHARE_PRESENTATION_STATE,
  resolveActiveThreadShareTarget,
  transitionIncomingSharePresentation,
} from "./incoming-share-presentation";

describe("incoming share presentation", () => {
  it("does not reopen a dismissed share when refresh returns a new object for the same id", () => {
    const presented = transitionIncomingSharePresentation(EMPTY_INCOMING_SHARE_PRESENTATION_STATE, {
      isShareSheetPresented: false,
      pendingShareId: "share-1",
    });
    expect(presented.shareIdToPresent).toBe("share-1");

    const whilePresented = transitionIncomingSharePresentation(presented.state, {
      isShareSheetPresented: true,
      pendingShareId: "share-1",
    });
    expect(whilePresented).toEqual({ state: presented.state, shareIdToPresent: null });

    const dismissed = transitionIncomingSharePresentation(whilePresented.state, {
      isShareSheetPresented: false,
      pendingShareId: "share-1",
    });
    expect(dismissed.state.dismissedShareId).toBe("share-1");

    expect(
      transitionIncomingSharePresentation(dismissed.state, {
        isShareSheetPresented: false,
        pendingShareId: "share-1",
      }),
    ).toEqual({ state: dismissed.state, shareIdToPresent: null });
  });

  it("resolves an active live Thread route as the share target", () => {
    expect(
      resolveActiveThreadShareTarget({
        name: "Thread",
        params: { environmentId: "env-1", threadId: "thread-42" },
      }),
    ).toEqual({ environmentId: "env-1", threadId: "thread-42" });

    expect(
      resolveActiveThreadShareTarget({
        name: "Thread",
        params: { environmentId: ["env-2"], threadId: ["thread-99"] },
      }),
    ).toEqual({ environmentId: "env-2", threadId: "thread-99" });
  });

  it("returns null for draft threads, non-thread routes, or incomplete thread params", () => {
    expect(
      resolveActiveThreadShareTarget({
        name: "Thread",
        params: { draft: { incomingShareId: "share-1" } },
      }),
    ).toBeNull();
    expect(resolveActiveThreadShareTarget({ name: "Home" })).toBeNull();
    expect(resolveActiveThreadShareTarget({ name: "Settings" })).toBeNull();
    expect(
      resolveActiveThreadShareTarget({
        name: "Thread",
        params: { environmentId: "env-1", threadId: "   " },
      }),
    ).toBeNull();
    expect(resolveActiveThreadShareTarget(undefined)).toBeNull();
  });
});
