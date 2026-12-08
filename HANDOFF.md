# T3 Code Smoothness — Live Handoff

Updated (UTC): 2026-12-08 23:54
Agent/model: Antigravity, Gemini 4 Neon (High)
Repository: https://github.com/ruhaniamy4-sudo/t3code
Branch: feat/smoothness-recovery
Base SHA: 4f8d7f72ea67272474ae0a0b4d008200cc38b860
Latest prior verified remote checkpoint SHA: d28a2f5fa617c380f88be4437394eb7373d477b4
Latest milestone: docs: finalize smoothness recovery handoff and P6 verification evidence
Working tree state: dedicated sibling worktree (`E:\dev\t3code-smoothness`); clean after final push.

## Start here (next agent / owner review)

1. Branch `feat/smoothness-recovery` is ready for owner review and optional interactive smoke-testing in desktop/web and on a real Android/iOS device.
2. Do **not** merge into `main` without explicit owner approval.
3. Unverified surfaces requiring interactive / device hardware: visual eye-check in a live desktop/web dev session and real Android/iOS touch scroll + offline HTML render cache check on a connected device/simulator.

## Progress

| ID                                  | Status | Evidence / commit or blocker                                                                                                                                      |
| ----------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0 Setup and baseline               | DONE   | Verified base `4f8d7f72e` (ancestor `1f14277c9`), remote checkpoints `b5753b961` / `50ceb4b56`, Markdown repro, 3×16 timeline baseline                            |
| P1 Markdown lifecycle and offsets   | DONE   | `4c2c47ed8` — preserved streamed blocks (`hasStreamed`, `key={messageStart}`), message-relative speech/math offsets, 0 extra parses on completion                 |
| P2 Scroll and timeline isolation    | DONE   | `2a7727a75` — instant streaming pinning, `TimelineLiveAnswerPreviewCtx` Zen isolation, shared empty `historyGapSeamsByRow` map (web + mobile)                     |
| P3 Multi-agent / reasoning decision | DONE   | `d28a2f5fa` — Sidebar already stabilized (`sidebarListItemsKey` + `NO_DRAGGED_ORDER`, 57/57 tests); 3×16 reasoning trace measured 16 commits, 0 smooth            |
| P4 Artifact panel                   | DONE   | `d28a2f5fa` — promise-deduplicated `loadArtifactsPanel` / `preloadArtifactsPanel`, hover/focus preload, eager reveal + 1200ms bounded fallback                    |
| P5 Interaction/mobile polish        | DONE   | `motion-reduce:transition-none` on frame reveal, non-touch pointer guard on hover preload, `apps/mobile` typecheck + `client-runtime` pass (real device untested) |
| P6 Final verification               | DONE   | Full combined check pass: `vp fmt`, `vp lint` (0 errors), 3 package typechecks (`client-runtime`, `mobile`, `web`), React Compiler, 224/224 tests                 |

## Completed work and relevant code paths

- **P1 (`4c2c47ed8`):**
  - `apps/web/src/components/ChatMarkdown.tsx`: Keeps streamed messages split via `hasStreamed` (`!inline && extensions === NO_EXTENSIONS && !props.onTaskListChange`), keys `MarkdownSource` by cumulative UTF-16 `messageStart` in a compiler-friendly loop, keeps `<pre>` / `SuspenseShikiCodeBlock` mounted across completion with zero reparses and no fade replay, and aligns `fileLinksKey`.
  - `apps/web/src/components/chat/markdownRenderer.ts` & `apps/web/src/speech/rehypeSpeechOffsets.ts`: Keys parse cache by `(messageStart, text)` and shifts `data-speech-start/end` and `data-math-start/end` by `messageStart` while keeping block-local HAST `node.position` and `ChatMarkdownTextContext` intact.
  - Regression tests in `ChatMarkdown.browser.test.tsx`, `markdownRenderer.test.tsx`, `markdownStreamBlocks.test.ts` (Bengali + emoji prefix, fenced block DOM survival, zero extra parses, formula/speech slicing, reference definitions, multiline HTML comments).
- **P2 (`2a7727a75`):**
  - `apps/web/src/components/chat/MessagesTimeline.tsx`: Replaced `TIMELINE_MAINTAIN_SCROLL_AT_END_SMOOTH` with instant `TIMELINE_MAINTAIN_SCROLL_AT_END` during active streaming (keeping all navigation, restore, citation, anchored-space, and fullscreen guards); removed unused `TIMELINE_MAINTAIN_SCROLL_AT_END_SMOOTH`, `prefersReducedMotion`, `useMediaQuery`, and destructured `syncing`.
  - `apps/web/src/components/chat/timelineRowContext.ts`, `MessagesTimeline.tsx`, `TimelineWorkGroupRows.tsx`: Split `liveAnswerPreview` out of `TimelineRowActivityCtx` into `TimelineLiveAnswerPreviewCtx` read only by `ThinkingTimelineRow`.
  - `packages/client-runtime/src/state/threadHistoryMerge.ts`: Returns shared immutable `EMPTY_HISTORY_GAP_SEAMS_BY_ROW` when `seams` is empty, stabilizing `gapSeamsByRow` / `gapControls` / `renderItem` on both web (`MessagesTimeline.tsx`) and mobile (`ThreadFeed.tsx`).
  - Regression tests in `threadHistoryMerge.test.ts` and `MessagesTimeline.browser.test.tsx`.
- **P3 & P4 (`d28a2f5fa`):**
  - `apps/web/src/components/chat/rightPanelSurfacePreload.ts`: Added promise-deduplicated `loadArtifactsPanel` (resets on rejection for retry), `preloadArtifactsPanel()`, and `case "artifacts"` in `preloadRightPanelSurface`.
  - `apps/web/src/components/chat/RightPanelSurfaceContent.tsx`: Wired `ArtifactsPanel` via `trackRequiredChunkLoad(loadArtifactsPanel)`.
  - `apps/web/src/components/RightPanelTabs.tsx`: Added `onPreload: preloadArtifactsPanel` to both Artifacts add-menu items.
  - `apps/web/src/components/chat/HtmlRenderFrame.tsx` & `ArtifactsPanel.tsx`: Non-touch `onPointerEnter` + `onFocus` preload on "Open in panel", `eager` loading in `ArtifactsPanel`, static `aria-busy` placeholder while minting URLs.
  - `apps/web/src/components/files/BrowserDocumentFrame.tsx`: `HtmlRenderDocument` honors `eager` (`loading="eager"`), reveals smoothly on `onLoad`/`onError` (`motion-reduce:transition-none`) with a 1200ms bounded fallback, preserving `sandbox="allow-scripts allow-forms"`.
  - Regression tests in `BrowserDocumentFrame.browser.test.tsx`.

## Decisions and deferred work

- **P3 Reasoning-delta atom isolation — DEFERRED:** Measured 1 commit/update and ~1.85–2.55ms/update across 16 active reasoning updates with memoized rows and `useStableRows`. Splitting reasoning text into per-item atoms would complicate work-group derivation for negligible gain. Revisit only if long-thread traces exceed >8ms/delta.
- **P3 Sidebar SortableContext — NO CHANGE NEEDED:** Already stabilized via `sidebarListItemsKey` + `NO_DRAGGED_ORDER` in `Sidebar.tsx`.
- **P2 LegendList internals — DEFERRED:** High risk; after instant pinning and shared empty history-gap map, smooth-scroll calls dropped to 0 and commits stay 1:1 with updates.

## Tests / reproduction

| Command                                                                                                                                                                                                                                                                                                                                  | Result | Environment / notes                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------- |
| `vp fmt --check` (all 20 changed files excl. verbatim `T3_SMOOTHNESS_MASTER.md`)                                                                                                                                                                                                                                                         | PASS   | Windows, 216ms                                                                              |
| `vp lint` (all 19 changed `.ts`/`.tsx` files)                                                                                                                                                                                                                                                                                            | PASS   | 0 warnings, 0 errors (206 rules)                                                            |
| `packages/client-runtime`: `vp test run src/state/threadHistoryMerge.test.ts` + `vp run typecheck`                                                                                                                                                                                                                                       | PASS   | 26/26 passed, typecheck exit 0                                                              |
| `apps/mobile`: `vp run typecheck`                                                                                                                                                                                                                                                                                                        | PASS   | `effect-tsgo tsrs --noEmit`, exit 0 (`ThreadFeed.tsx` + `htmlRenderOfflineCache.ts` intact) |
| `apps/web`: `vp test run src/reactCompilerCoverage.test.ts -t "ChatMarkdown\|markdownRenderer\|rehypeSpeechOffsets\|MessagesTimeline\|timelineRowContext\|TimelineWorkGroupRows\|rightPanelSurfacePreload\|RightPanelSurfaceContent\|RightPanelTabs\|ArtifactsPanel\|HtmlRenderFrame\|BrowserDocumentFrame"`                             | PASS   | All modified web modules compile under React Compiler                                       |
| `apps/web`: `vp run typecheck`                                                                                                                                                                                                                                                                                                           | PASS   | `effect-tsgo tsrs --noEmit`, exit 0                                                         |
| `apps/web`: `vp test run` (9 files: `ChatMarkdown.browser.test.tsx`, `ChatMarkdown.permissions.browser.test.tsx`, `markdownStreamBlocks.test.ts`, `markdownRenderer.test.tsx`, `MessagesTimeline.browser.test.tsx`, `BrowserDocumentFrame.browser.test.tsx`, `rightPanelStore.test.ts`, `Sidebar.drag.test.ts`, `Sidebar.logic.test.ts`) | PASS   | 9/9 files, 198/198 passed (Chromium headless shell + unit, 22.87s)                          |

## Measurements

Historical Claude reference: approximately 64 timeline commits and 1,671 renders (fixture/method unavailable).
Current synthetic fixture: Chromium headless shell, 3 runs of 16 active reasoning updates. (P0 baseline `RECOVERY_TRACE` and P3 `P3_REASONING_TRACE` both ran 3×16 reasoning updates in Chromium headless shell; P0 was captured prior to cleanup so minor fixture setup differences may exist.)

| Metric                                      | Before (P0 baseline)                    | After (P1–P4)                         | Notes                                                                                            |
| ------------------------------------------- | --------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Markdown parses on completion               | Full-document reparse + `<pre>` remount | 0 extra parses, `<pre>` DOM preserved | Verified in `ChatMarkdown.browser.test.tsx`                                                      |
| Smooth-scroll requests during streaming     | 3 / 1 / 1 (3 runs)                      | 0 / 0 / 0 (3 runs)                    | Verified in `MessagesTimeline.browser.test.tsx` & P3 trace                                       |
| Timeline commits (16 reasoning updates)     | 48 / 48 / 48 (3 runs)                   | 16 / 16 / 16 (3 runs)                 | P3 durations: 40.9ms, 30.8ms, 29.6ms (~1.85–2.55ms/delta)                                        |
| ArtifactsPanel chunk load deduplication     | Separate uncached `import()`            | Shared deduplicated promise           | Verified in `BrowserDocumentFrame.browser.test.tsx`                                              |
| Cold/warm interactive Artifact open latency | Not measured interactively              | Not measured interactively            | Automated Chromium unit/browser tests verified eager load & reveal; live eye-check still pending |

## Open regressions / limitations / blockers

- `T3_SMOOTHNESS_MASTER.md` has formatting differences under `vp format --check` because it was committed verbatim from the supplied blueprint (SHA-256 `4b58c037...`); all 20 other changed files pass `vp fmt --check`.
- Real Android/iOS physical device/simulator testing and interactive desktop/web visual eye-check were not executed in this headless run and remain pending owner verification.
- Diff audit verified: 21 changed files total, 0 new dependencies, 0 security/sandbox relaxations, 0 changes to unrelated features or `~/.t3/userdata`, and `main` untouched.

## Persistence

- Last verified remote checkpoint: `d28a2f5fa617c380f88be4437394eb7373d477b4` (`git ls-remote --heads origin feat/smoothness-recovery`).
- Current milestone intended files: `HANDOFF.md`.
