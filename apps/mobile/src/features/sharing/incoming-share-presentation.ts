import { isDraftThreadRoute } from "../threads/thread-route-state";

export interface IncomingSharePresentationState {
  readonly presentedShareId: string | null;
  readonly dismissedShareId: string | null;
}

export interface IncomingSharePresentationTransition {
  readonly state: IncomingSharePresentationState;
  readonly shareIdToPresent: string | null;
}

export interface ActiveThreadShareTarget {
  readonly environmentId: string;
  readonly threadId: string;
}

function firstNonEmptyParam(value: unknown): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Returns the open live thread when the user is currently viewing an active
 * thread route (not a new-task draft, home, or settings screen).
 */
export function resolveActiveThreadShareTarget(
  route:
    | {
        readonly name: string;
        readonly params?: object;
      }
    | undefined,
): ActiveThreadShareTarget | null {
  if (!route || route.name !== "Thread" || isDraftThreadRoute(route)) {
    return null;
  }
  const params = route.params as
    | { readonly environmentId?: unknown; readonly threadId?: unknown }
    | undefined;
  const environmentId = firstNonEmptyParam(params?.environmentId);
  const threadId = firstNonEmptyParam(params?.threadId);
  if (environmentId === null || threadId === null) {
    return null;
  }
  return { environmentId, threadId };
}

export const EMPTY_INCOMING_SHARE_PRESENTATION_STATE: IncomingSharePresentationState = {
  presentedShareId: null,
  dismissedShareId: null,
};

export function transitionIncomingSharePresentation(
  state: IncomingSharePresentationState,
  input: {
    readonly isShareSheetPresented: boolean;
    readonly pendingShareId: string | null;
  },
): IncomingSharePresentationTransition {
  if (input.isShareSheetPresented) {
    if (state.presentedShareId !== null && input.pendingShareId !== state.presentedShareId) {
      // Forget consumed presentations immediately so later handoffs can reuse their ids.
      return {
        state: EMPTY_INCOMING_SHARE_PRESENTATION_STATE,
        shareIdToPresent: null,
      };
    }
    return { state, shareIdToPresent: null };
  }

  let nextState = state;
  if (state.presentedShareId !== null) {
    if (input.pendingShareId === state.presentedShareId) {
      return {
        state: {
          presentedShareId: null,
          dismissedShareId: state.presentedShareId,
        },
        shareIdToPresent: null,
      };
    }
    nextState = { ...state, presentedShareId: null };
  }

  if (input.pendingShareId === null) {
    return {
      state: EMPTY_INCOMING_SHARE_PRESENTATION_STATE,
      shareIdToPresent: null,
    };
  }

  if (nextState.dismissedShareId === input.pendingShareId) {
    return { state: nextState, shareIdToPresent: null };
  }

  return {
    state: {
      presentedShareId: input.pendingShareId,
      dismissedShareId: null,
    },
    shareIdToPresent: input.pendingShareId,
  };
}
