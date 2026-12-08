# T3 Code Smoothness — Live Handoff

Updated (UTC): 2026-12-08 23:46
Agent/model: Antigravity, Gemini 4 Neon (High)
Repository: https://github.com/ruhaniamy4-sudo/t3code
Branch: feat/smoothness-recovery
Base SHA: 4f8d7f72ea67272474ae0a0b4d008200cc38b860
Latest prior verified remote checkpoint SHA: 4c2c47ed8a61591d6a5c1a02c4a990aee0e698c3
Latest milestone: fix(web): pin streaming scroll instantly, isolate Zen live preview context, and share empty history-gap map
Working tree state: dedicated sibling worktree (`E:\dev\t3code-smoothness`); clean after P2 push.

## Start here (next agent)

1. Fetch origin and verify `feat/smoothness-recovery` matches `origin/feat/smoothness-recovery`.
2. Complete P3 decision gate:
   - Run comparable 3x16 active-reasoning trace in Chromium against the P0 baseline (commits, duration, smooth-scroll calls) and evaluate whether reasoning-delta isolation or LegendList changes are warranted vs. deferred.
   - Record Sidebar verification (`sidebarListItemsKey` + `NO_DRAGGED_ORDER` already stabilize `sortableIds` and `sidebarSortingStrategy` during streaming) and reasoning-delta decision in `HANDOFF.md`.
3. Execute P4 (Artifact panel preload & smooth reveal):
   - Add `loadArtifactsPanel` / `preloadArtifactsPanel` to `apps/web/src/components/chat/rightPanelSurfacePreload.ts`.
   - Wire `trackRequiredChunkLoad(loadArtifactsPanel)` in `RightPanelSurfaceContent.tsx`, `onPreload: preloadArtifactsPanel` in `RightPanelTabs.tsx`, and `onPointerEnter`/`onFocus` preload on "Open in panel" in `HtmlRenderFrame.tsx`.
   - Prevent blank/staged first-open flashes in `HtmlRenderDocument` / `HtmlRenderFrame` while keeping loading/error states and sandbox boundaries intact.

## Progress

| ID                                  | Status      | Evidence / commit or blocker                                                                                                                                |
| ----------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0 Setup and baseline               | DONE        | Verified base `4f8d7f72e`, remote checkpoints `b5753b961` / `50ceb4b56`, browser Markdown repro, timeline trace                                             |
| P1 Markdown lifecycle and offsets   | DONE        | `4c2c47ed8` — preserved streamed blocks (`hasStreamed`, `key={messageStart}`), message-relative speech/math offsets, 97/97 tests + compiler + lint          |
| P2 Scroll and timeline isolation    | DONE        | Instant streaming pinning, `TimelineLiveAnswerPreviewCtx` Zen isolation, shared empty `historyGapSeamsByRow` map; 26/26 client-runtime + 38/38 web          |
| P3 Multi-agent / reasoning decision | IN_PROGRESS | Sidebar stabilization verified already present in `Sidebar.tsx`; running post-P2 synthetic reasoning trace before locking P3 decision.                      |
| P4 Artifact panel                   | NOT_STARTED | Preload system & Artifact entry points mapped (`rightPanelSurfacePreload.ts`, `RightPanelSurfaceContent.tsx`, `RightPanelTabs.tsx`, `HtmlRenderFrame.tsx`). |
| P5 Interaction/mobile polish        | NOT_STARTED | Pending P3–P4.                                                                                                                                              |
| P6 Final verification               | NOT_STARTED | See master acceptance criteria.                                                                                                                             |

## Completed work and relevant code paths

- **P0 (Setup & baseline):** Verified `origin/feat/artifacts-panel` (`1f14277c9`) is an ancestor of `origin/feat/mobile-render-cache` (`4f8d7f72e`). Created sibling worktree `E:\dev\t3code-smoothness` on `feat/smoothness-recovery` and installed Playwright Chromium shell at `E:\dev\t3code-smoothness-browser`.
- **P1 (Markdown streaming lifecycle & offsets, `4c2c47ed8`):**
  - `apps/web/src/components/ChatMarkdown.tsx`: `hasStreamed`, cumulative UTF-16 `key={messageStart}`, unsplit fallback preserved for `onTaskListChange`, custom extensions, and cross-block syntax.
  - `apps/web/src/components/chat/markdownRenderer.ts` + `apps/web/src/speech/rehypeSpeechOffsets.ts`: `(messageStart, text)` cache keying and message-relative `data-speech-*` / `data-math-*` offsets.
- **P2 (Scroll & timeline isolation):**
  - `apps/web/src/components/chat/MessagesTimeline.tsx`: Replaced `TIMELINE_MAINTAIN_SCROLL_AT_END_SMOOTH` (`animated: true`) with instant `TIMELINE_MAINTAIN_SCROLL_AT_END` (`animated: false`) whenever live-following is active, preserving all navigation/restore/citation/anchored-space/fullscreen guards; removed unused `TIMELINE_MAINTAIN_SCROLL_AT_END_SMOOTH`, `prefersReducedMotion`, `useMediaQuery`, and destructured `syncing`.
  - `apps/web/src/components/chat/timelineRowContext.ts`, `MessagesTimeline.tsx`, `TimelineWorkGroupRows.tsx`: Split `liveAnswerPreview` out of `TimelineRowActivityCtx` into `TimelineLiveAnswerPreviewCtx`, consumed solely by `ThinkingTimelineRow`, eliminating full-timeline context invalidations on every token during Zen mode.
  - `packages/client-runtime/src/state/threadHistoryMerge.ts`: Return shared immutable `EMPTY_HISTORY_GAP_SEAMS_BY_ROW` when `historyGapSeamsByRow` receives no seams, stabilizing `gapSeamsByRow` / `gapControls` / `renderItem` across both web (`MessagesTimeline.tsx`) and mobile (`ThreadFeed.tsx`).
  - Regression coverage added in `packages/client-runtime/src/state/threadHistoryMerge.test.ts` and `apps/web/src/components/chat/MessagesTimeline.browser.test.tsx`.

## Decisions and deferred work

- LegendList virtualization internals (`@legendapp/list`) left untouched in P2 until post-P2 profiling shows whether any remaining commit/layout cost justifies virtualization risk.
- `Sidebar.tsx` already stabilizes `sidebarListItems` via `sidebarListItemsKey` and `draggedSettledOrder` via `NO_DRAGGED_ORDER` when `dragState === null` (React Compiler memoizes `sortableIds` and `sidebarSortingStrategy`).

## Tests / reproduction

| Check                                                                                                       | Result       | Environment / notes                                             |
| ----------------------------------------------------------------------------------------------------------- | ------------ | --------------------------------------------------------------- |
| P1 suite (`ChatMarkdown*`, `markdownStreamBlocks`, `markdownRenderer`, `rightPanelStore`)                   | PASS (97/97) | Chromium headless shell, `4c2c47ed8`                            |
| P2 `vp fmt` + `vp lint` (6 modified files)                                                                  | PASS         | 0 warnings, 0 errors (206 rules)                                |
| `packages/client-runtime` `vp test run src/state/threadHistoryMerge.test.ts`                                | PASS (26/26) | Windows, Node 26                                                |
| `packages/client-runtime` `vp run typecheck`                                                                | PASS         | `effect-tsgo tsrs --noEmit`, exit 0                             |
| `apps/web` `reactCompilerCoverage.test.ts -t "MessagesTimeline\|timelineRowContext\|TimelineWorkGroupRows"` | PASS         | Exit 0                                                          |
| `apps/web` `vp run typecheck`                                                                               | PASS         | `effect-tsgo tsrs --noEmit`, exit 0                             |
| `apps/web` `vp test run src/components/chat/MessagesTimeline.browser.test.tsx`                              | PASS (38/38) | Chromium headless shell, includes zero-smooth-scroll + Zen test |

## Measurements

Historical Claude reference: approximately 64 timeline commits and 1,671 renders (fixture/method unavailable).
Current synthetic fixture: Chromium headless shell (`MessagesTimeline.browser.test.tsx`), 3 runs of 16 active reasoning updates.

| Metric                                  | Before (P0 baseline)                    | After (P2)                        | Notes                                           |
| --------------------------------------- | --------------------------------------- | --------------------------------- | ----------------------------------------------- |
| Markdown parses on completion           | Full-document reparse + `<pre>` remount | 0 extra parses, `<pre>` preserved | Verified in `ChatMarkdown.browser.test.tsx`     |
| Smooth-scroll requests during streaming | 3 / 1 / 1 (3 runs)                      | 0                                 | Verified in `MessagesTimeline.browser.test.tsx` |
| Timeline commits (16 reasoning updates) | 48 / 48 / 48 (3 runs)                   | Measuring in P3                   | P0 durations: 61.1ms, 17.7ms, 18.1ms            |
| Artifact open, cold and warm            | Unmeasured                              | Unmeasured                        | P4                                              |

## Open regressions / limitations / blockers

- `T3_SMOOTHNESS_MASTER.md` has formatting differences under `vp format --check` because it was committed verbatim from the supplied master blueprint; all changed source/test files pass `vp fmt --check`.
- Real Android/iOS mobile device validation cannot be run without a connected simulator/device; mobile code paths verified via `client-runtime` unit tests and static inspection.

## Persistence

- Last verified remote checkpoint: `4c2c47ed8a61591d6a5c1a02c4a990aee0e698c3` (`git ls-remote --heads origin feat/smoothness-recovery`).
- Current milestone intended files: `HANDOFF.md`, `packages/client-runtime/src/state/threadHistoryMerge.ts`, `packages/client-runtime/src/state/threadHistoryMerge.test.ts`, `apps/web/src/components/chat/timelineRowContext.ts`, `apps/web/src/components/chat/TimelineWorkGroupRows.tsx`, `apps/web/src/components/chat/MessagesTimeline.tsx`, `apps/web/src/components/chat/MessagesTimeline.browser.test.tsx`.
