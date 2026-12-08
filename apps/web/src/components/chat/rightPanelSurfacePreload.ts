import { preloadChunk } from "../../lib/chunkReloadGuard";
import type { RightPanelSurface } from "../../rightPanelStore";

export const loadPullRequestDetailPanel = () =>
  import("../pullRequest/PullRequestDetailPanel").then((module) => ({
    default: module.PullRequestDetailPanel,
  }));

export const loadIssueDetailPanel = () =>
  import("../issue/IssueDetailPanel").then((module) => ({
    default: module.IssueDetailPanel,
  }));

export const loadThreadPullRequestsPanel = () =>
  import("../pullRequest/ThreadPullRequestsPanel").then((module) => ({
    default: module.ThreadPullRequestsPanel,
  }));

let artifactsPanelPromise: Promise<{
  default: typeof import("./ArtifactsPanel").ArtifactsPanel;
}> | null = null;

export const loadArtifactsPanel = () => {
  if (artifactsPanelPromise === null) {
    artifactsPanelPromise = import("./ArtifactsPanel")
      .then((module) => ({
        default: module.ArtifactsPanel,
      }))
      .catch((error: unknown) => {
        artifactsPanelPromise = null;
        throw error;
      });
  }
  return artifactsPanelPromise;
};

export function preloadPullRequestDetailPanel(): void {
  preloadChunk(loadPullRequestDetailPanel);
}

export function preloadIssueDetailPanel(): void {
  preloadChunk(loadIssueDetailPanel);
}

export function preloadThreadPullRequestsPanel(): void {
  preloadChunk(loadThreadPullRequestsPanel);
}

export function preloadArtifactsPanel(): void {
  preloadChunk(loadArtifactsPanel);
}

export function preloadRightPanelSurface(kind: RightPanelSurface["kind"]): void {
  switch (kind) {
    case "pull-request":
      preloadPullRequestDetailPanel();
      return;
    case "issue":
      preloadIssueDetailPanel();
      return;
    case "pull-requests":
      preloadThreadPullRequestsPanel();
      return;
    case "artifacts":
      preloadArtifactsPanel();
      return;
    default:
      return;
  }
}
