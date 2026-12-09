# T3 Code — Smoothness Recovery & Agent Handoff

> **Purpose:** Recover Claude's unpushed performance work, finish the remaining smoothness pass, and make the work transferable between coding agents without depending on a chat transcript or a cloud sandbox.
> **Status:** Initial engineering blueprint, not an implementation report. No fixes or tests are marked complete in this recovery branch until independently verified.

## 1. Mission and non-negotiable constraints

- Repository: https://github.com/ruhaniamy4-sudo/t3code
- Known base: `feat/mobile-render-cache`, last observed SHA `4f8d7f72ea67272474ae0a0b4d008200cc38b860`. This branch includes `feat/artifacts-panel` (last observed SHA `1f14277c9d58dfd62ca3cb8b4124c5f87928d777`). Re-fetch and verify before starting; do not blindly pin to an old SHA if legitimate newer work exists.
- Recovery branch: `feat/smoothness-recovery`. Reuse it if already present; never reset or overwrite another agent's work. Leave `feat/smoothness` untouched in case the original Claude cloud session is recovered.
- Local checkout previously reported: `E:\dev\t3code`. Use an isolated worktree/dev instance if the existing checkout is in use. Do not edit the live installed T3 Code or its production data (including `~/.t3/userdata`).
- Experience benchmark: Claude Code's responsiveness, streaming, stable layout, natural motion, and low interaction latency. NOT a redesign and NOT a ChatGPT-style UI.
- Keep existing T3 Code features, layout, styling, provider integrations, sessions, settings, permissions, terminal, Artifact panel and mobile render cache intact. Preserve upstream compatibility where practical.
- No paid VPS, additional paid APIs, needless dependencies, blanket memoization, fake progress, fake typing delays, destructive Git operations, or merge into main. Do not expose secrets or user runtime data.
- This task is smoothness only. Messenger-style floating bubbles, native voice input, cloud/PC-independent execution and offline task queuing are separate features; do not implement them here or disturb their branches.

## 2. Source history and confidence

The owner provided Claude Opus 5.5 High's activity log. Claude stopped in a cloud environment when usage ran out; later subscription payment was overdue. Its cloud branch was `feat/smoothness`. A GitHub check in the conversation found no remote branch by that name (404). The base branches above were available, and a comparison showed that the mobile cache branch was one commit ahead of the artifact branch at that time. This does NOT establish that no newer commits exist today or that the cloud sandbox was deleted.

Claude's unpushed source diff is unavailable. Treat the following as historical reported findings, not verified current implementation. Do not label reconstructed fixes as recovered original source. If an actual patch becomes available, inspect it and integrate only compatible changes without overwriting the current work.

### Historical findings

| Item | Reported finding / status |
|---|---|
| Baseline | Three audits and baseline completed; approximately 64 timeline commits and 1,671 component renders during streaming. Original profiling fixture and measurement method not supplied. |
| Markdown completion | Claude reported fixing the collapse of N streamed blocks into one component keyed `0`, which destroyed/reparsed later nodes and replayed code-block fade-ins. |
| Markdown offsets | Reported preserving block structure, cached parse, message-wide read-aloud and formula offsets; task-list editing stays on unsplit path. |
| Streaming scroll | Reported switching from repeatedly restarted smooth scrolling to instant pinning; removed two unused values. |
| Live preview context / Zen mode | Identified and proposed edits; completion not established by the log. |
| History gaps | Proposed shared empty map to stabilize `renderItem` and `extraData`; completion not established. |
| LegendList | Pure text streaming leaves the row list unchanged; position bookkeeping suspected as a source of extra renders. Riskier change, not verified. |
| Sidebar | Investigated `sortableIds`, `sidebarListItems`, `strategy`, dnd-kit `SortableContext`; concluded remaining cost about 1.5% CPU and left it noted. Do not assume a specific change landed. |
| Reasoning deltas | Timeline shell redraws, memoized rows isolate most work; atom-level isolation deferred due to work-group derivation risk. |
| Shimmer | Stepped rate and off-screen pause intentionally preserved. |
| Artifacts | Stopped after identifying an existing hover preload mechanism for right-panel surfaces; intended to add artifact lazy-chunk preload from “Open in panel” and reveal content when ready. No proof of implementation. |
| Tests | Claude reported unit tests, markdown/read-aloud browser tests and typecheck passed after fixes; a formula-offset regression was found and corrected. Compiler coverage check was run/planned in the log but no explicit result is available. No new before/after metrics reported. |

## 3. Mandatory start / resume protocol (any agent)

1. Read repository `AGENTS.md` and relevant nested instructions. Follow actual toolchain and test scripts in the checked-out revision, not assumed commands. Previous upstream inspection indicated `vp run check:changed`, but verify it exists before use.
2. Fetch remote refs. Inspect status, branch, recent commits, upstream tracking, and any existing worktrees. A clean, dedicated worktree is preferred. Preserve all unrelated uncommitted changes. If recovery branch exists, resume it; otherwise create it from the verified base. Do not force-push.
3. Read this file and the latest `HANDOFF.md` (if present) in the recovery branch. Inspect actual diffs, tests, and pushed commits. Treat the live handoff as the progress record, not this initial blueprint.
4. Ensure this blueprint is committed in the recovery branch as `T3_SMOOTHNESS_MASTER.md` (copy from the supplied file if needed). Create root `HANDOFF.md` using the template at the end. Push this documentation checkpoint before doing risky work. If GitHub writes fail, record the blocker and preserve a local commit/patch; do not claim remote persistence.
5. Verify current code and existing Artifact/mobile cache behavior. Establish a reproducible, short performance baseline: record scenario, commit, build mode, browser/device, fixture, settings, instrumentation and test commands. Historical numbers are reference only; do not claim a direct comparison unless methodology is equivalent. If profiling is blocked, document why and use a targeted reproduction/test first.
6. Select the first incomplete priority item. Do not repeat completed audits or fixes unless code/tests contradict the handoff. One agent writes a branch at a time. If parallel subagents are used, give them non-overlapping scope or read-only analysis and integrate deliberately.

## 4. Execution order — reserve strongest reasoning for critical work

### P0 — Setup and recovery evidence [Astra first]

- [ ] Confirm repository, base and recovery branch; document commit IDs.
- [ ] Persist master file and live handoff; verify remote checkpoint.
- [ ] Reproduce baseline failures and gather comparable profiling data where possible.
- [ ] Identify actual code paths and existing fixes; record file paths and relevant symbols in `HANDOFF.md`.

Keep this targeted: no broad rewrite or redundant repo-wide audit. Start implementation as soon as the relevant reproduction and guardrails exist.

### P1 — Markdown streaming lifecycle and source offsets [hardest; Astra first]

- [ ] Verify the streaming-to-completed reconciliation path in `ChatMarkdown` (locate exact path in current tree). Reproduce block remounting and code-block fade replay.
- [ ] Keep stable block identities and reuse cached parsing across completion where safe. Ensure final rendering is semantically equivalent to the existing full-document behavior; do not blindly split Markdown when cross-block syntax, links/references, tables, lists, fences, formulas or plugins depend on full context. Preserve unsplit task-list editing or a proven equivalent.
- [ ] Compute cumulative message offsets in a compiler-friendly way (Claude proposed a plain loop instead of mutation inside `map`). Shift message-relative read-aloud offsets and `data-math-start/end` consistently, using existing offset conventions. Audit other offset-bearing attributes and Unicode behavior.
- [ ] Verify code-block line rendering and fade behavior when `isStreaming` becomes false. Avoid remounting unchanged blocks and avoid breaking finalization or copy behavior.
- [ ] Regression coverage: chunk boundaries, completion, multiple blocks, code fences, links, lists/task toggles, formulas, read-aloud highlights, existing extensions and Unicode/Bengali. Add or update tests for the bug rather than merely relying on visual impressions.
- [ ] Run targeted unit/browser tests, typecheck and compiler coverage if available. Record actual results and push milestone.

### P2 — Streaming scroll and timeline/state isolation [high reasoning; Astra first]

- [ ] Reproduce repeated smooth-scroll restart on chunks. Use instant pinning during active streaming when following the bottom, preserving manual scroll-away, jump-to-bottom, history loading, navigation and existing scroll anchoring. Account for variable-height rows and mobile keyboard/viewport changes as supported by existing code.
- [ ] Verify live preview context fan-out and Zen-mode effects. Isolate high-frequency state only if profiling shows an issue and existing architecture supports it. Avoid broad provider/state rewrites.
- [ ] Verify shared immutable/never-mutated empty history-gap map or equivalent stable identity. Preserve per-thread semantics and ensure `renderItem`/`extraData` stability where appropriate.
- [ ] Profile timeline and LegendList behavior before changing virtualization. Avoid speculative changes to positioning, keys, layout or scroll bookkeeping. Record and defer if too risky for the measured gain.
- [ ] Validate streaming, rapid updates, history gaps, user scroll, multi-thread switching, and Zen mode. Push milestone.

### P3 — Multi-agent rendering and reasoning [Astra decision gate]

- [ ] Verify sidebar stabilization (`sortableIds`, `sidebarListItems`, `strategy`, `SortableContext`). Do not add fragile signatures or render-phase mutation without a clear measured benefit. Verify reorder, selection, statuses and project/thread changes.
- [ ] Measure reasoning-delta impact. Keep current memoized-row behavior if cheap. Consider isolation only if measured benefit outweighs changes to work-group derivation. If deferred, record reason, evidence and conditions for revisiting.
- [ ] Compare equivalent performance traces with P0 and report real data. Preserve existing shimmer cadence/off-screen pause unless evidence warrants change.
- [ ] Push milestone and write a clear handoff stating whether the difficult architectural work is finished. If not, identify the exact failing reproduction and next step, not merely a percentage.

**Strong-model exit gate:** P1 and P2 should have verified tests and remotely persisted commits; P3 should have a measured decision or an explicitly documented blocker. If usage is constrained, prioritize P1, then P2, then P3. Do not spend the remaining budget on cosmetic polish while these are unresolved. A successor should not need to infer architecture decisions from chat. A less capable model can handle the remaining bounded tasks after this gate, but any unresolved complex regression still warrants an appropriate model.

### P4 — Artifact panel responsiveness [successor-friendly]

Claude's last message: “There's already a preload system for right-panel surfaces (used on hover). I'll add artifacts to it and preload from the 'Open in panel' button.”

- [ ] Locate actual existing lazy right-panel preload mechanism and extend it for Artifact entry points (hover/focus or equivalent appropriate affordance). Deduplicate loading promises and respect mobile/touch behavior; avoid unnecessary eager bundle loading.
- [ ] Prevent unnecessary blank first-open frames and staged painting. Reveal only the correct ready content; keep meaningful loading/error states and prevent stale content flashes during rapid switching. Do not hide slow or failed loads indefinitely.
- [ ] Preserve Artifact preview behavior, cache/offline handling, existing sandbox/security boundaries and resource cleanup.
- [ ] Test cold/warm open, failure, rapid switch, close/reopen, preview updates and cached/offline behavior; measure first-open latency if tooling permits. Push milestone.

### P5 — Interaction and mobile polish [successor-friendly]

- [ ] Address measured or reproducible problems in text layout, Markdown streaming, agent state transitions, buttons, menus, panels and responsiveness. Reuse existing animation systems; do not change the visual identity or animate every element.
- [ ] Respect reduced-motion preferences; prefer inexpensive transitions, avoid layout-thrashing, artificial delays and unnecessary work while hidden.
- [ ] Check mobile touch/scroll, keyboard and viewport stability, composer behavior, responsive layouts, multi-agent streaming and memory/resource cleanup. Do not regress existing mobile render cache. Validate real Android device behavior when possible; clearly mark emulator/browser-only results and device tests still needed.
- [ ] Keep changes small and reviewable. Push each independent tested fix.

### P6 — Final verification [successor + independent review]

- [ ] Run repo-required checks and applicable unit, browser, type, compiler, streaming, scrolling, Markdown, read-aloud, Artifact and multi-agent regressions. Record exact commands, exit status and environment; don't claim unrun checks passed.
- [ ] Compare pre/post timeline commits, render counts, main-thread workload, scroll lag/stability, Artifact cold/warm open and mobile responsiveness under equivalent conditions. Record raw measurements, fixture, repetitions and uncertainty. If not measurable, say so; no invented FPS or improvement percentages.
- [ ] Verify all unrelated features still work; review diff for security, state duplication, compatibility, unintended visual changes and unnecessary dependencies.
- [ ] Ensure all intended commits and final `HANDOFF.md` are remote. Provide branch URL, latest commit, modified file summary, test evidence, remaining limitations and next action. Do not merge into main without owner approval.

## 5. Checkpoint and interruption contract — mandatory

This is the core requirement. The previous cloud session ended with unpushed work.

- Before starting each bounded implementation item, update `HANDOFF.md` with the target, relevant files/symbols, acceptance checks and current risk. Commit/push important new investigation findings, even before a fix, if they would be costly to rediscover.
- For each coherent fix: inspect diff, run relevant tests, update `HANDOFF.md` with results and next action, commit implementation and handoff together, push explicitly to the recovery branch, and verify the remote ref points to that commit (or a descendant containing it). Do not wait for all phases to finish. Keep secrets, personal data, generated caches and unrelated edits out of commits.
- Use small milestones, ideally one independently reviewable change. Do not rely on knowing the remaining usage budget or on an interruption hook firing. A milestone is not remotely saved until verified. If a milestone is incomplete, preserve safe progress and investigation notes; clearly label any WIP and test failures, avoid pushing broken/unreviewed code as completed, and keep an optional separate WIP checkpoint branch if necessary and authorized. Never force-push.
- If push fails, preserve local state, record the actual error and recovery command, and tell the owner immediately. Do not imply that a staged file or local commit is present on GitHub.
- Do not overwrite a newer remote handoff or concurrent agent changes. Fetch and reconcile first. No simultaneous writers to the same branch.
- When switching agents, stop the previous writer if possible; the successor reads the remote handoff and code, verifies status, and resumes from the first incomplete item. Chat history is optional, not a dependency.

Suggested Git verification (adapt to actual environment and remote; read-only checks first):

```sh
git status --short --branch
git remote -v
git fetch origin
git log -5 --oneline
git ls-remote --heads origin feat/smoothness-recovery
```

After selectively staging the intended milestone and updating the handoff, commit and push the current recovery branch explicitly, then verify the remote SHA. Do not use `git add -A` without reviewing all changes. Do not print credential-bearing remote URLs in reports. Repository instructions take precedence for build/test commands.

## 6. Definition of done / evidence rules

- `DONE`: implemented (or verified already present), acceptance checks recorded and relevant code/notes remotely persisted. Device-specific requirements still untested must be explicitly labeled.
- `IN_PROGRESS`: exact current change, changed files, latest safe checkpoint and next command recorded.
- `DEFERRED`: evidence and engineering reason recorded; no silent scope removal.
- `BLOCKED`: exact blocker, attempted checks, and what is needed from the owner/next agent recorded.
- `NOT_STARTED`: no implementation claim.

Do not equate subjective smoothness with measured gains. Existing functionality and correctness outrank marginal performance improvements. No percentages of completion without an explicit checklist basis.

## 7. Live HANDOFF.md template (copy into root; update every milestone)

```markdown
# T3 Code Smoothness — Live Handoff

Updated (UTC): <timestamp>
Agent/model: <name and reasoning level if known>
Repository: https://github.com/ruhaniamy4-sudo/t3code
Branch: feat/smoothness-recovery
Base SHA: <verified base>
Latest prior verified remote checkpoint SHA: <sha or none>
Latest milestone: <commit subject; the current commit SHA is available from git log after push>
Working tree state: <clean / exact intended WIP / unrelated changes>

## Start here (next agent)
1. <exact next action>
2. <file path + symbol, failing test or reproduction>
3. <command to verify, as used in this repo>

## Progress
| ID | Status | Evidence / commit or blocker |
|---|---|---|
| P0 Setup and baseline | NOT_STARTED | |
| P1 Markdown lifecycle and offsets | NOT_STARTED | |
| P2 Scroll and timeline isolation | NOT_STARTED | |
| P3 Multi-agent / reasoning decision | NOT_STARTED | |
| P4 Artifact panel | NOT_STARTED | |
| P5 Interaction/mobile polish | NOT_STARTED | |
| P6 Final verification | NOT_STARTED | |

## Completed work and relevant code paths
- <specific change, actual paths and symbols, why it works>

## Decisions and deferred work
- <decision, evidence, alternatives, reason and revisit condition>

## Tests / reproduction
| Command or scenario | Result | Environment / notes |
|---|---|---|
| <actual command> | NOT_RUN | |

## Measurements
Historical Claude reference: ~64 timeline commits / ~1,671 renders (method unavailable).
Current fixture/build/device/instrumentation/repetitions: <details>
| Metric | Before | After | Notes |
|---|---|---|---|
| Timeline commits | not measured | not measured | |
| Component renders | not measured | not measured | |
| Main-thread workload | not measured | not measured | |
| Scroll lag/stability | not measured | not measured | |
| Artifact open (cold/warm) | not measured | not measured | |

## Open regressions / limitations / blockers
- <include device-only testing gaps, failures, push errors and risky WIP>

## Persistence
- Last verified remote checkpoint: <previous checkpoint SHA / verification method>
- Current milestone intended files: <list>
- After pushing, verify current remote head using git ls-remote and report the SHA in chat. The commit containing this file cannot include its own SHA in its contents; the next checkpoint may record it.
```

## 8. Minimal successor prompt

> Continue T3 Code smoothness recovery from https://github.com/ruhaniamy4-sudo/t3code, branch `feat/smoothness-recovery`. Fetch the latest remote state. Read root `T3_SMOOTHNESS_MASTER.md`, `HANDOFF.md`, and repository `AGENTS.md`. Verify the checkpoint and current diff/tests; resume the first incomplete priority item using the exact next action in the handoff. Preserve completed features and do not redo completed work without evidence. Keep Claude Code-level quality and existing T3 Code identity. Test, update `HANDOFF.md`, commit, push and verify each meaningful milestone. Do not merge main or modify production data. Report blockers and actual evidence, not invented progress.

## 9. Sources and limits of this blueprint

- Owner-provided Claude activity transcript in the conversation; no original cloud diff available.
- Previously observed branch list: https://github.com/ruhaniamy4-sudo/t3code/branches
- Previously verified base relationship: https://github.com/ruhaniamy4-sudo/t3code/compare/feat/artifacts-panel...feat/mobile-render-cache
- Known base commit: https://github.com/ruhaniamy4-sudo/t3code/commit/4f8d7f72ea67272474ae0a0b4d008200cc38b860
- The current author of this blueprint has not executed the repository, run tests, changed GitHub, or independently measured performance. All recovery and acceptance statuses start unverified. The coding agent must verify the current checkout and update the live handoff.
