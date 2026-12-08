# T3 Code Smoothness — Live Handoff

Updated (UTC): 2026-12-08 23:40
Agent/model: Antigravity, Gemini 4 Neon (High)
Repository: https://github.com/ruhaniamy4-sudo/t3code
Branch: feat/smoothness-recovery
Base SHA: 4f8d7f72ea67272474ae0a0b4d008200cc38b860
Latest prior verified remote checkpoint SHA: 50ceb4b5603df82faa253a31188ea3e3e0a845f0
Latest milestone: fix(web): preserve streamed Markdown blocks and message offsets on completion
Working tree state: dedicated sibling worktree (`E:\dev\t3code-smoothness`); clean after P1 push.

## Start here (next agent)

1. Fetch origin and verify `feat/smoothness-recovery` matches `origin/feat/smoothness-recovery`.
2. Implement P2 in:
   - `apps/web/src/components/chat/MessagesTimeline.tsx` (instant pinning via `TIMELINE_MAINTAIN_SCROLL_AT_END` during active streaming; remove unused `TIMELINE_MAINTAIN_SCROLL_AT_END_SMOOTH` and `prefersReducedMotion`; split `liveAnswerPreview` out of `TimelineRowActivityCtx` into `TimelineLiveAnswerPreviewCtx`).
   - `apps/web/src/components/chat/timelineRowContext.ts` and `apps/web/src/components/chat/TimelineWorkGroupRows.tsx` (consume `TimelineLiveAnswerPreviewCtx` only in `ThinkingTimelineRow`).
   - `packages/client-runtime/src/state/threadHistoryMerge.ts` (return shared immutable empty map when `historyGapSeamsByRow` has no seams).
3. Verify with `MessagesTimeline.browser.test.tsx`, `threadHistoryMerge.test.ts`, typecheck, lint, and React Compiler coverage, then record comparable before/after trace metrics.

## Progress

| ID                                  | Status      | Evidence / commit or blocker                                                                                                                     |
| ----------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| P0 Setup and baseline               | DONE        | Verified base `4f8d7f72e`, remote checkpoints `b5753b961` / `50ceb4b56`, browser Markdown repro, timeline trace                                  |
| P1 Markdown lifecycle and offsets   | DONE        | Preserved streamed blocks (`hasStreamed`, `key={messageStart}`), message-relative speech/math offsets, 97/97 tests + compiler + typecheck + lint |
| P2 Scroll and timeline isolation    | IN_PROGRESS | Root causes verified in `MessagesTimeline.tsx`, `timelineRowContext.ts`, `TimelineWorkGroupRows.tsx`, `threadHistoryMerge.ts`                    |
| P3 Multi-agent / reasoning decision | NOT_STARTED | Sidebar already stabilizes `sidebarListItemsKey`; reasoning-delta trace comparison pending after P2.                                             |
| P4 Artifact panel                   | NOT_STARTED | Preload system located in `rightPanelSurfacePreload.ts`, `RightPanelSurfaceContent.tsx`, `HtmlRenderFrame.tsx`, `BrowserDocumentFrame.tsx`.      |
| P5 Interaction/mobile polish        | NOT_STARTED | Pending P2–P4.                                                                                                                                   |
| P6 Final verification               | NOT_STARTED | See master acceptance criteria.                                                                                                                  |

## Completed work and relevant code paths

- **P0 (Setup & baseline):** Verified `origin/feat/artifacts-panel` (`1f14277c9`) is an ancestor of `origin/feat/mobile-render-cache` (`4f8d7f72e`). Created isolated sibling worktree `E:\dev\t3code-smoothness` on `feat/smoothness-recovery` and installed Playwright Chromium shell at `E:\dev\t3code-smoothness-browser`. Reproduced the Markdown completion `<pre>` remount and wrong offsets in Chromium, and collected 3 baseline timeline traces on 16 synthetic active reasoning updates (48 React commits each, 1–3 smooth-scroll requests).
- **P1 (Markdown streaming lifecycle & offsets):**
  - `apps/web/src/components/ChatMarkdown.tsx`: Added `hasStreamed` state (`isStreaming === true || remounted`) so streamed messages keep `splitMarkdownBlocks(text)` across completion (`!inline && extensions === NO_EXTENSIONS && !props.onTaskListChange`). Keyed `MarkdownSource` by cumulative UTF-16 `messageStart` in a compiler-friendly loop, keeping finished `<pre>` / `SuspenseShikiCodeBlock` DOM nodes mounted with zero re-parses and no fade-in replay on completion. Kept `fileLinksKey` aligned with `streamingBlocks`.
  - `apps/web/src/components/chat/markdownRenderer.ts`: Keyed parse cache by `keyPrefix + messageStart + "\u0000" + text` and passed `messageStart` into `rehypeSpeechOffsets`.
  - `apps/web/src/speech/rehypeSpeechOffsets.ts`: Shifted `dataSpeechStart`/`dataSpeechEnd` and `dataMathStart`/`dataMathEnd` by `messageStart` while leaving block-local HAST `node.position` and `ChatMarkdownTextContext` intact for link copying, closed-fence checks, and shell actions.
  - Tests added/updated in `apps/web/src/components/ChatMarkdown.browser.test.tsx`, `apps/web/src/components/chat/markdownRenderer.test.tsx`, `apps/web/src/components/chat/markdownStreamBlocks.test.ts` (including Bengali + emoji prefix, fenced TS block DOM survival, zero extra parses on completion, formula/speech UTF-16 slicing, reference definitions, and multiline HTML comments).

## Decisions and deferred work

- Use a sibling worktree (`E:\dev\t3code-smoothness`) and synthetic fixtures; preserve full-document parsing for editable task lists (`onTaskListChange`), custom extensions, and cross-block syntax rejected by `splitMarkdownBlocks`.
- Keep `T3_SMOOTHNESS_MASTER.md` unmodified verbatim to preserve its recorded SHA-256 (`4b58c037...`).

## Tests / reproduction

| Check                                                                                                                                                                                                                                          | Result          | Environment / notes                                        |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ---------------------------------------------------------- |
| `git merge-base --is-ancestor origin/feat/artifacts-panel origin/feat/mobile-render-cache`                                                                                                                                                     | PASS            | Fetched fork, Windows                                      |
| Baseline Markdown browser repro (`ChatMarkdown.browser.test.tsx -t "keeps a streamed fence"`)                                                                                                                                                  | FAIL (expected) | Reproduced `<pre>` remount + offset mismatch before P1 fix |
| `vp fmt --check` (6 P1 files)                                                                                                                                                                                                                  | PASS            | Windows, 159ms                                             |
| `vp lint` (6 P1 files)                                                                                                                                                                                                                         | PASS            | 0 warnings, 0 errors (206 rules)                           |
| `vp run typecheck` (`apps/web`)                                                                                                                                                                                                                | PASS            | `effect-tsgo tsrs --noEmit`, exit 0                        |
| `vp test run src/reactCompilerCoverage.test.ts -t "ChatMarkdown\|markdownRenderer\|rehypeSpeechOffsets"`                                                                                                                                       | PASS            | 4 passed, 0 skipped failures                               |
| `vp test run src/components/ChatMarkdown.browser.test.tsx src/components/ChatMarkdown.permissions.browser.test.tsx src/components/chat/markdownStreamBlocks.test.ts src/components/chat/markdownRenderer.test.tsx src/rightPanelStore.test.ts` | PASS            | 5 files, 97/97 passed (Chromium headless shell)            |

## Measurements

Historical Claude reference: approximately 64 timeline commits and 1,671 renders (fixture/method unavailable).
Current synthetic fixture: Chromium headless shell (`MessagesTimeline.browser.test.tsx`), 3 runs of 16 active reasoning updates.

| Metric                                  | Before (P0 baseline)                    | After                                      | Notes                                              |
| --------------------------------------- | --------------------------------------- | ------------------------------------------ | -------------------------------------------------- |
| Markdown parses on completion           | Full-document reparse + `<pre>` remount | 0 extra parses, `<pre>` DOM node preserved | Verified in `ChatMarkdown.browser.test.tsx`        |
| Timeline commits (16 reasoning updates) | 48 / 48 / 48 (3 runs)                   | Pending P2/P3                              | Duration: 61.1ms, 17.7ms, 18.1ms                   |
| Smooth-scroll requests during streaming | 3 / 1 / 1 (3 runs)                      | Pending P2                                 | Caused by `TIMELINE_MAINTAIN_SCROLL_AT_END_SMOOTH` |
| Artifact open, cold and warm            | Unmeasured                              | Unmeasured                                 | P4                                                 |

## Open regressions / limitations / blockers

- `T3_SMOOTHNESS_MASTER.md` has formatting differences under `vp format --check` because it was committed verbatim from the supplied master blueprint; all changed source/test files pass `vp fmt --check`.
- Browser, integrated web client, and mobile device checks still pending after P2–P5.

## Persistence

- Last verified remote checkpoint: `50ceb4b5603df82faa253a31188ea3e3e0a845f0` (`git ls-remote --heads origin feat/smoothness-recovery`).
- Current milestone intended files: `HANDOFF.md`, `apps/web/src/components/ChatMarkdown.tsx`, `apps/web/src/components/ChatMarkdown.browser.test.tsx`, `apps/web/src/components/chat/markdownRenderer.ts`, `apps/web/src/components/chat/markdownRenderer.test.tsx`, `apps/web/src/components/chat/markdownStreamBlocks.test.ts`, `apps/web/src/speech/rehypeSpeechOffsets.ts`.
