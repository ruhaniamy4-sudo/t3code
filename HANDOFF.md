# T3 Code Smoothness — Live Handoff

Updated (UTC): 2026-12-08 23:51
Agent/model: Antigravity, Gemini 4 Neon (High)
Repository: https://github.com/ruhaniamy4-sudo/t3code
Branch: feat/smoothness-recovery
Base SHA: 4f8d7f72ea67272474ae0a0b4d008200cc38b860
Latest prior verified remote checkpoint SHA: 2a7727a753790cd315b7d95d562547bf462d8f88
Latest milestone: feat(web): preload ArtifactsPanel on hover/focus and reveal artifact frames smoothly
Working tree state: dedicated sibling worktree (`E:\dev\t3code-smoothness`); clean after P3/P4 push.

## Start here (next agent)

1. Fetch origin and verify `feat/smoothness-recovery` matches `origin/feat/smoothness-recovery`.
2. Complete P5 (mobile render-cache / reduced-motion / interaction checks) and P6 (final combined verification suite across all modified packages, diff audit, and final `HANDOFF.md` update).
3. Do not merge into `main` without explicit owner approval; clearly label any real-device Android/iOS checks that still require physical hardware.

## Progress

| ID                                  | Status      | Evidence / commit or blocker                                                                                                                     |
| ----------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| P0 Setup and baseline               | DONE        | Verified base `4f8d7f72e`, remote checkpoints `b5753b961` / `50ceb4b56`, browser Markdown repro, timeline trace                                  |
| P1 Markdown lifecycle and offsets   | DONE        | `4c2c47ed8` — preserved streamed blocks (`hasStreamed`, `key={messageStart}`), message-relative speech/math offsets, 97/97 tests + compiler      |
| P2 Scroll and timeline isolation    | DONE        | `2a7727a75` — instant streaming pinning, `TimelineLiveAnswerPreviewCtx` Zen isolation, shared empty `historyGapSeamsByRow` map (64/64 tests)     |
| P3 Multi-agent / reasoning decision | DONE        | Sidebar already stabilized (`sidebarListItemsKey` + `NO_DRAGGED_ORDER`, 57/57 tests); 3x16 reasoning trace measured 16 commits, 0 smooth scrolls |
| P4 Artifact panel                   | DONE        | Deduplicated `loadArtifactsPanel` / `preloadArtifactsPanel`, hover/focus preload on "Open in panel" & tabs, eager reveal + bounded fallback      |
| P5 Interaction/mobile polish        | IN_PROGRESS | Auditing mobile render-cache tests, reduced-motion, and interaction edge cases.                                                                  |
| P6 Final verification               | NOT_STARTED | Run combined regression suite, diff review, and final remote checkpoint.                                                                         |

## Completed work and relevant code paths

- **P0 (Setup & baseline):** Verified `origin/feat/artifacts-panel` (`1f14277c9`) is an ancestor of `origin/feat/mobile-render-cache` (`4f8d7f72e`). Created sibling worktree `E:\dev\t3code-smoothness` on `feat/smoothness-recovery` and installed Playwright Chromium shell at `E:\dev\t3code-smoothness-browser`.
- **P1 (Markdown streaming lifecycle & offsets, `4c2c47ed8`):**
  - `apps/web/src/components/ChatMarkdown.tsx`, `apps/web/src/components/chat/markdownRenderer.ts`, `apps/web/src/speech/rehypeSpeechOffsets.ts`.
- **P2 (Scroll & timeline isolation, `2a7727a75`):**
  - `apps/web/src/components/chat/MessagesTimeline.tsx`, `apps/web/src/components/chat/timelineRowContext.ts`, `apps/web/src/components/chat/TimelineWorkGroupRows.tsx`, `packages/client-runtime/src/state/threadHistoryMerge.ts`.
- **P3 (Multi-agent & reasoning decision gate):**
  - Verified `apps/web/src/components/Sidebar.tsx` lines 2279–2368 already stabilize `sidebarListItems` via `sidebarListItemsKey` and `draggedSettledOrder` via `NO_DRAGGED_ORDER` when `dragState === null`, allowing React Compiler to memoize `sortableIds` and `sidebarSortingStrategy`. Verified `Sidebar.drag.test.ts` (13/13) and `Sidebar.logic.test.ts` (44/44).
  - Verified `apps/web/src/components/chat/useTimelineRows.ts` (`useIncrementalTimelineRows` + `useStableRows`) keeps unchanged rows referentially stable.
  - Measured 3 runs of 16 active reasoning updates in Chromium (`P3_REASONING_TRACE`): 16 commits each (1 commit/update), 29.6–40.9ms total (~1.85–2.55ms/update), 0 smooth-scroll calls.
  - Verified stepped shimmer animations and off-screen pause (`steps(30)`, `--visible-animation-state: paused`) in `apps/web/src/index.css` remain untouched.
- **P4 (Artifact panel responsiveness):**
  - `apps/web/src/components/chat/rightPanelSurfacePreload.ts`: Added promise-deduplicated `loadArtifactsPanel` (resets on error so retries succeed), `preloadArtifactsPanel()`, and `case "artifacts"` in `preloadRightPanelSurface`.
  - `apps/web/src/components/chat/RightPanelSurfaceContent.tsx`: Wired `ArtifactsPanel` lazy load through `trackRequiredChunkLoad(loadArtifactsPanel)` so hover preloads share the promise while required opens still trigger chunk-reload recovery.
  - `apps/web/src/components/RightPanelTabs.tsx`: Added `onPreload: preloadArtifactsPanel` to both Artifacts surface add-menu entries; inactive Artifacts tabs automatically preload through `preloadRightPanelSurface`.
  - `apps/web/src/components/chat/HtmlRenderFrame.tsx`: Preloads `ArtifactsPanel` on non-touch `onPointerEnter` and `onFocus` on the "Open in panel" button; added `eager` prop and subtle static `aria-busy` placeholder while minting URLs on cold opens.
  - `apps/web/src/components/chat/ArtifactsPanel.tsx`: Passes `eager` to `HtmlRenderFrame` (`key={shown.attachmentId}` prevents stale-content flashes on rapid switch).
  - `apps/web/src/components/files/BrowserDocumentFrame.tsx`: `HtmlRenderDocument` honors `eager` (`loading="eager"`), keeps iframe hidden (`opacity-0`) until `onLoad`/`onError` (with `motion-reduce:transition-none`) and a 1200ms bounded fallback so slow/failing frames are never hidden indefinitely. Preserves `sandbox="allow-scripts allow-forms"` and existing security boundaries.

## Decisions and deferred work

- **P3 Reasoning-delta atom isolation — DEFERRED:** Measured cost is 1 commit/update and ~1.85–2.55ms/update across 16 active reasoning deltas with memoized rows and `useStableRows`. Splitting reasoning text into per-item atoms would increase work-group derivation and folding complexity for negligible gain. Revisit only if long-thread traces show reasoning deltas exceeding >8ms/update.
- **P3 Sidebar SortableContext — NO CHANGE NEEDED:** Already stabilized in `Sidebar.tsx` via `sidebarListItemsKey` + `NO_DRAGGED_ORDER`.
- **P2 LegendList internals — DEFERRED:** High regression risk; after instant pinning and shared empty history-gap map, smooth-scroll calls dropped to 0 and commits stay 1:1 with updates.

## Tests / reproduction

| Check                                                                                     | Result               | Environment / notes                                      |
| ----------------------------------------------------------------------------------------- | -------------------- | -------------------------------------------------------- |
| P1 suite (`ChatMarkdown*`, `markdownStreamBlocks`, `markdownRenderer`, `rightPanelStore`) | PASS (97/97)         | Chromium headless shell, `4c2c47ed8`                     |
| P2 suite (`threadHistoryMerge`, `MessagesTimeline.browser.test.tsx`, typecheck, compiler) | PASS (26/26 + 38/38) | Chromium headless shell, `2a7727a75`                     |
| P3 Sidebar unit tests (`Sidebar.drag.test.ts`, `Sidebar.logic.test.ts`)                   | PASS (13/13 + 44/44) | Windows, Node 26                                         |
| P3 ephemeral reasoning trace (3 runs × 16 deltas)                                         | PASS (3/3)           | Chromium headless shell; temp file removed after capture |
| P4 `vp fmt` + `vp lint` (7 modified files)                                                | PASS                 | 0 warnings, 0 errors (206 rules)                         |
| P4 `reactCompilerCoverage.test.ts` (6 modified web modules)                               | PASS (6/6)           | Windows, Node 26                                         |
| P4 `apps/web` `vp run typecheck`                                                          | PASS                 | `effect-tsgo tsrs --noEmit`, exit 0                      |
| P4 `BrowserDocumentFrame.browser.test.tsx` + `rightPanelStore.test.ts`                    | PASS (6/6 + 31/31)   | Chromium headless shell                                  |

## Measurements

Historical Claude reference: approximately 64 timeline commits and 1,671 renders (fixture/method unavailable).
Current synthetic fixture: Chromium headless shell, 3 runs of 16 active reasoning updates. Note: P0 baseline (`RECOVERY_TRACE`) and P3 post-fix trace (`P3_REASONING_TRACE`) both ran 3×16 synthetic reasoning updates in Chromium headless shell; P0 was captured before the temporary trace was cleaned up so fixture setup details may vary slightly.

| Metric                                  | Before (P0 baseline)                    | After (P2/P3)                     | Notes                                                     |
| --------------------------------------- | --------------------------------------- | --------------------------------- | --------------------------------------------------------- |
| Markdown parses on completion           | Full-document reparse + `<pre>` remount | 0 extra parses, `<pre>` preserved | Verified in `ChatMarkdown.browser.test.tsx`               |
| Smooth-scroll requests during streaming | 3 / 1 / 1 (3 runs)                      | 0 / 0 / 0 (3 runs)                | Verified in P2 browser test & P3 trace                    |
| Timeline commits (16 reasoning updates) | 48 / 48 / 48 (3 runs)                   | 16 / 16 / 16 (3 runs)             | P3 durations: 40.9ms, 30.8ms, 29.6ms (~1.85–2.55ms/delta) |
| ArtifactsPanel chunk load deduplication | Separate uncached `import()`            | Shared deduplicated promise       | Verified in `BrowserDocumentFrame.browser.test.tsx`       |

## Open regressions / limitations / blockers

- `T3_SMOOTHNESS_MASTER.md` has formatting differences under `vp format --check` because it was committed verbatim from the supplied blueprint; all modified source/test files pass `vp fmt --check`.
- Real Android/iOS device validation not run here (no simulator/device attached); mobile shared state verified via `client-runtime` and mobile tests (next step).

## Persistence

- Last verified remote checkpoint: `2a7727a753790cd315b7d95d562547bf462d8f88` (`git ls-remote --heads origin feat/smoothness-recovery`).
- Current milestone intended files: `HANDOFF.md`, `apps/web/src/components/chat/rightPanelSurfacePreload.ts`, `apps/web/src/components/chat/RightPanelSurfaceContent.tsx`, `apps/web/src/components/RightPanelTabs.tsx`, `apps/web/src/components/chat/ArtifactsPanel.tsx`, `apps/web/src/components/chat/HtmlRenderFrame.tsx`, `apps/web/src/components/files/BrowserDocumentFrame.tsx`, `apps/web/src/components/files/BrowserDocumentFrame.browser.test.tsx`.
