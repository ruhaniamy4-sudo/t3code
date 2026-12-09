# T3 Code Smoothness — Live Handoff

Updated (UTC): 2026-12-09 01:21
Agent/model: Antigravity, Gemini 4 Neon (High)
Repository: https://github.com/ruhaniamy4-sudo/t3code
Branch: feat/smoothness-recovery
Base SHA: 4f8d7f72ea67272474ae0a0b4d008200cc38b860 (`feat/mobile-render-cache`, which builds on `1f14277c9` `feat/artifacts-panel`)
Latest prior verified remote checkpoint SHA: 1db3aced77c6c4048867a0cbc54be3345647067b
Latest milestone: docs: reconcile full branch diff, conflict checks, live web smoke test, and draft-PR safety audit
Working tree state: dedicated sibling worktree (`E:\dev\t3code-smoothness`); clean after final push.

## Start here (next agent / owner review)

1. Branch `feat/smoothness-recovery` is verified, reconciled against `origin/main`, and ready for a **draft PR** in `ruhaniamy4-sudo/t3code` (confirmed release-safe: zero release/APK/publish workflow triggers).
2. Do **not** merge into `main`, build an APK, or publish a release until all parallel feature branches are integrated together.
3. Because neither `gh` CLI nor `GH_TOKEN` is installed/configured on this machine, open the draft PR directly in GitHub UI (targeting `feat/mobile-render-cache` for the smoothness-only 21-file diff, or `main` for the stacked 56-file diff).

## Branch Topology & Full Diff Reconciliation

Checked via `git fetch origin --prune` and `git rev-list --left-right --count origin/main...HEAD` against `origin/main` (`c2da1308b`):

- **Ahead / behind `origin/main`:** **8 commits ahead, 6 commits behind** at `1db3aced7` (**9 commits ahead, 6 commits behind** including this handoff reconciliation commit).
- **Why full diff vs `origin/main` is 56 files (+1,210 / -183) while smoothness-only diff is 21 files (+663 / -156):**
  1. **Inherited commit `1f14277c9` (`feat/artifacts-panel`):** 24 web/docs/i18n files (`ArtifactsPanel.tsx`, `rightPanelStore.ts`, `RightPanelTabs.tsx`, `HtmlRenderFrame.tsx`, `ChatView.tsx`, `CommandPalette.tsx`, `closedViewStore.ts`, `reopenClosedView.ts`, `TimelineAssistantRows.tsx`, `useRightPanelActions.ts`, `RightPanelSurfaceContent.tsx`, 11 web translation JSONs, `rightPanelStore.test.ts`, `docs/user/html-renders.md`).
  2. **Inherited commit `4f8d7f72e` (`feat/mobile-render-cache`):** 16 mobile/docs/i18n files (`htmlRenderOfflineCache.ts`, `HtmlRenderWebView.tsx`, `client-cache-state.ts`, `environment-owned-data-cleanup.ts`, 11 mobile translation JSONs, `docs/user/html-renders.md`).
  3. **Smoothness recovery (`4f8d7f72e..HEAD`):** 21 files total (19 source/test files + `T3_SMOOTHNESS_MASTER.md` + `HANDOFF.md`), overlapping 4 `feat/artifacts-panel` files (`RightPanelTabs.tsx`, `ArtifactsPanel.tsx`, `HtmlRenderFrame.tsx`, `RightPanelSurfaceContent.tsx`).
- **6 commits behind `origin/main` (`HEAD..origin/main`):** `c2da1308b`, `39af53b99`, `8020fad41`, `df2e49ba8`, `35651e410`, `d01bf6e2a`.

## Read-Only Integration Conflict Checks (zero branches modified)

Executed with `git merge-tree --write-tree <target> HEAD` (pure in-memory 3-way merge):

| Target branch                                                           | Tip SHA             | Result              | Notes                                                                                                     |
| ----------------------------------------------------------------------- | ------------------- | ------------------- | --------------------------------------------------------------------------------------------------------- |
| `origin/main`                                                           | `c2da1308b`         | CLEAN (0 conflicts) | Tested against all 6 newer `main` commits                                                                 |
| `origin/feat/mobile-render-cache`                                       | `4f8d7f72e`         | CLEAN (0 conflicts) | Direct base branch                                                                                        |
| `origin/feat/artifacts-panel`                                           | `1f14277c9`         | CLEAN (0 conflicts) | Base ancestor                                                                                             |
| `feat/mobile-voice-input` (local sibling worktree `E:/dev/t3code`)      | `09f438655`         | CLEAN (0 conflicts) | Read-only check; sibling checkout untouched                                                               |
| Background connectivity / instant resume / seamless APK update branches | Not on `origin` yet | PENDING REMOTE PUSH | Not listed by `git ls-remote --heads origin` at 2026-12-09 00:17 UTC; re-run `git merge-tree` once pushed |

## Draft PR & Release-Workflow Safety Audit

Audited all 30 workflows under `.github/workflows/`:

- **Release / APK / Publish workflows have NO `pull_request` trigger:** `release.yml` (tags/schedule/dispatch), `release-desktop.yml` (`workflow_call`), `mobile-android-apk.yml` (schedule/dispatch + `pingdotgg/t3code` guard), `mobile-eas-production.yml`, `mobile-eas-production-build.yml`, `mobile-eas-preview-build.yml`, `deploy-relay.yml`, `publish-aur.yml`.
- **PR preview workflows require explicit opt-in labels or workflow-file edits:** `desktop-macos-preview.yml` (`preview:mac`), `desktop-macos-preview-publish.yml`, `mobile-eas-preview.yml` & `mobile-eas-preview-fork.yml` (`🚀 Mobile Continuous Deployment`), `web-preview.yml` (`preview:web`), `mobile-dev-client.yml` (only when `.github/workflows/mobile-dev-client.yml` changes).
- **Conclusion:** Opening a **draft PR** in `ruhaniamy4-sudo/t3code` without preview/release labels is **release-safe** (runs standard CI/check workflows only).
- **Automation blocker:** Neither `gh` CLI nor `GH_TOKEN` is installed/configured on this Windows host, and no PR-create MCP tool is available; owner can open the draft PR in one click via GitHub web UI.

## Progress

| ID                                  | Status | Evidence / commit or blocker                                                                                                                              |
| ----------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0 Setup and baseline               | DONE   | Verified base `4f8d7f72e` (ancestor `1f14277c9`), remote checkpoints `b5753b961` / `50ceb4b56`, Markdown repro, 3×16 timeline baseline                    |
| P1 Markdown lifecycle and offsets   | DONE   | `4c2c47ed8` — preserved streamed blocks (`hasStreamed`, `key={messageStart}`), message-relative speech/math offsets, 0 extra parses on completion         |
| P2 Scroll and timeline isolation    | DONE   | `2a7727a75` — instant streaming pinning, `TimelineLiveAnswerPreviewCtx` Zen isolation, shared empty `historyGapSeamsByRow` map (web + mobile)             |
| P3 Multi-agent / reasoning decision | DONE   | `d28a2f5fa` — Sidebar already stabilized (`sidebarListItemsKey` + `NO_DRAGGED_ORDER`, 57/57 tests); 3×16 reasoning trace measured 16 commits, 0 smooth    |
| P4 Artifact panel                   | DONE   | `d28a2f5fa` — promise-deduplicated `loadArtifactsPanel` / `preloadArtifactsPanel`, hover/focus preload, eager reveal + 1200ms bounded fallback            |
| P5 Interaction/mobile polish        | DONE   | `motion-reduce:transition-none`, non-touch pointer guard, `apps/mobile` typecheck + live web desktop/mobile viewport smoke pass (physical device pending) |
| P6 Final verification & handoff     | DONE   | Automated checks (224/224 tests), live web smoke test (`Replay (dev)`), full 56-file diff reconciliation, conflict checks, and workflow safety audit      |

## Completed work and relevant code paths

- **P1 (`4c2c47ed8`):** `apps/web/src/components/ChatMarkdown.tsx`, `apps/web/src/components/chat/markdownRenderer.ts`, `apps/web/src/speech/rehypeSpeechOffsets.ts` + regression tests.
- **P2 (`2a7727a75`):** `apps/web/src/components/chat/MessagesTimeline.tsx`, `apps/web/src/components/chat/timelineRowContext.ts`, `apps/web/src/components/chat/TimelineWorkGroupRows.tsx`, `packages/client-runtime/src/state/threadHistoryMerge.ts` + regression tests.
- **P3 & P4 (`d28a2f5fa`):** `apps/web/src/components/chat/rightPanelSurfacePreload.ts`, `apps/web/src/components/chat/RightPanelSurfaceContent.tsx`, `apps/web/src/components/RightPanelTabs.tsx`, `apps/web/src/components/chat/ArtifactsPanel.tsx`, `apps/web/src/components/chat/HtmlRenderFrame.tsx`, `apps/web/src/components/files/BrowserDocumentFrame.tsx` + regression tests.

## Decisions and deferred work

- **P3 Reasoning-delta atom isolation — DEFERRED:** Measured 1 commit/update and ~1.85–2.55ms/update across 16 active reasoning updates with memoized rows and `useStableRows`. Revisit only if long-thread traces exceed >8ms/delta.
- **P3 Sidebar SortableContext — NO CHANGE NEEDED:** Already stabilized via `sidebarListItemsKey` + `NO_DRAGGED_ORDER` in `Sidebar.tsx`.
- **P2 LegendList internals — DEFERRED:** High risk; after instant pinning and shared empty history-gap map, smooth-scroll calls dropped to 0 and commits stay 1:1 with updates.

## Tests & Live Smoke Results

| Check                                                                                                                                                                         | Result | Environment / notes                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vp fmt --check` (all 20 changed files excl. verbatim `T3_SMOOTHNESS_MASTER.md`)                                                                                              | PASS   | Windows, 216ms                                                                                                                                                                                                                                                                                                                                                                                      |
| `vp lint` (all 19 changed `.ts`/`.tsx` files)                                                                                                                                 | PASS   | 0 warnings, 0 errors (206 rules)                                                                                                                                                                                                                                                                                                                                                                    |
| `packages/client-runtime`: `threadHistoryMerge.test.ts` + `typecheck`                                                                                                         | PASS   | 26/26 passed, exit 0                                                                                                                                                                                                                                                                                                                                                                                |
| `apps/mobile`: `vp run typecheck`                                                                                                                                             | PASS   | Exit 0 (`ThreadFeed.tsx` + `htmlRenderOfflineCache.ts` intact)                                                                                                                                                                                                                                                                                                                                      |
| `apps/web`: `reactCompilerCoverage.test.ts` (all modified web modules) + `typecheck`                                                                                          | PASS   | All modified modules compile, exit 0                                                                                                                                                                                                                                                                                                                                                                |
| `apps/web`: 9-file regression suite (`ChatMarkdown*`, `markdownStreamBlocks`, `markdownRenderer`, `MessagesTimeline`, `BrowserDocumentFrame`, `rightPanelStore`, `Sidebar.*`) | PASS   | 198/198 passed (Chromium headless shell + unit, 22.87s)                                                                                                                                                                                                                                                                                                                                             |
| **Live web interactive smoke test** (`vp run dev --no-seed`, `http://127.0.0.1:7353`, `Replay (dev) -> Showcase`)                                                             | PASS   | Streamed full turn end-to-end (`streamingSeen: true`, `errors: []`, `survivedPres: 1/1`, `distFromEnd: 0px`, `instantScrolls: 20`, manual scroll-up to `0` OK); opened Right Panel -> hovered & opened `Artifacts` tab (`No artifacts yet`, 0 errors); mobile responsive preset `430×932` had `overflowPx: 0` & 0 errors. Dev server & preview tab stopped after check; `~/.t3/userdata` untouched. |

## Measurements

Historical Claude reference: approximately 64 timeline commits and 1,671 renders (fixture/method unavailable).

| Metric                                  | Before (P0 baseline)                    | After (P1–P4)                         | Notes                                                                                                     |
| --------------------------------------- | --------------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Markdown parses on completion           | Full-document reparse + `<pre>` remount | 0 extra parses, `<pre>` DOM preserved | Verified in `ChatMarkdown.browser.test.tsx` + live `Showcase` smoke (`survivedPres: 1/1`)                 |
| Smooth-scroll requests during streaming | 3 / 1 / 1 (3 runs)                      | 0 / 0 / 0 (3 runs)                    | Verified in P2 browser test & P3 trace (live submit had 1 initial jump-to-bottom + 20 instant chunk pins) |
| Timeline commits (16 reasoning updates) | 48 / 48 / 48 (3 runs)                   | 16 / 16 / 16 (3 runs)                 | P3 durations: 40.9ms, 30.8ms, 29.6ms (~1.85–2.55ms/delta)                                                 |
| ArtifactsPanel chunk load deduplication | Separate uncached `import()`            | Shared deduplicated promise           | Verified in `BrowserDocumentFrame.browser.test.tsx`                                                       |

## Remaining Physical-Device & Consolidated-Integration Checks

- **Physical Android / iOS device checks (not runnable without hardware/simulator):**
  - Native touch scroll feel, momentum, and keyboard avoidance on `ThreadFeed.tsx`.
  - Real offline HTML render cache (`apps/mobile/src/lib/htmlRenderOfflineCache.ts`) cold/warm/offline replay on device.
- **Desktop Electron shell (`vp run dev:desktop`) & populated HTML Artifact check:**
  - Confirm Electron native window feel and hover-preload -> iframe reveal on a thread containing multiple live HTML render artifacts (the `Showcase` dev replay does not emit an HTML render attachment, so `HtmlRenderDocument` eager reveal was verified in Chromium browser tests + empty-state `ArtifactsPanel` in the live web app).
- **Consolidated integration check:**
  - Re-run read-only `git merge-tree` against the parallel branches (background connectivity, instant resume, seamless APK updates) once pushed to `origin`, prior to the consolidated release build.
- `T3_SMOOTHNESS_MASTER.md` retains verbatim formatting from the supplied blueprint (SHA-256 `4b58c037...`); all 20 other changed smoothness files pass `vp fmt --check`.

## Persistence

- Last verified remote checkpoint: `1db3aced77c6c4048867a0cbc54be3345647067b` (`git ls-remote --heads origin feat/smoothness-recovery`).
- Current milestone intended files: `HANDOFF.md`.
