# T3 Code Smoothness — Live Handoff

Updated (UTC): 2026-12-08 23:09
Agent/model: Codex, GPT-6.2 Astra High
Repository: https://github.com/ruhaniamy4-sudo/t3code
Branch: feat/smoothness-recovery
Base SHA: 4f8d7f72ea67272474ae0a0b4d008200cc38b860
Latest prior verified remote checkpoint SHA: none
Latest milestone: docs: establish the smoothness recovery checkpoint
Working tree state: dedicated sibling worktree; intended files listed below.

## Start here (next agent)

1. Fetch origin and compare the local branch to origin/feat/smoothness-recovery. Read the master and this handoff.
2. Start with the completion branch in `apps/web/src/components/ChatMarkdown.tsx` and the splitter in `apps/web/src/components/chat/markdownStreamBlocks.ts`. Capture DOM identity across finalization in the existing ChatMarkdown browser suite.
3. From apps/web run `vp test run src/components/ChatMarkdown.browser.test.tsx src/components/chat/markdownStreamBlocks.test.ts`. Record the failing baseline before editing implementation.

## Progress

| ID | Status | Evidence / commit or blocker |
|---|---|---|
| P0 Setup and baseline | IN_PROGRESS | Verified remote base and ancestry. Browser baseline pending. |
| P1 Markdown lifecycle and offsets | NOT_STARTED | First reproduction above. |
| P2 Scroll and timeline isolation | NOT_STARTED | Use MessagesTimeline browser suite. |
| P3 Multi-agent / reasoning decision | NOT_STARTED | Needs comparable fixture. |
| P4 Artifact panel | NOT_STARTED | Successor task. |
| P5 Interaction/mobile polish | NOT_STARTED | Successor task. |
| P6 Final verification | NOT_STARTED | See master acceptance criteria. |

## Completed work and relevant code paths

Fetched origin. Artifact commit `1f14277c9d58dfd62ca3cb8b4124c5f87928d777` is an ancestor of the mobile cache base. Neither smoothness branch was advertised by origin at setup. The separate voice-input checkout remains available to its owner.

## Decisions and deferred work

Use a sibling worktree and synthetic data. Preserve full-document semantics where block-local parsing cannot resolve syntax. Establish evidence before changing virtualization.

## Tests / reproduction

| Check | Result | Environment / notes |
|---|---|---|
| git merge-base --is-ancestor origin/feat/artifacts-panel origin/feat/mobile-render-cache | PASS | Fetched fork, Windows |
| Master file SHA-256 | 4b58c0371368fda5df891966e7532f3a46578903e39f2dae5055dd6e35d474a7 | Supplied attachment |

## Measurements

Historical Claude reference: approximately 64 timeline commits and 1,671 renders. Its fixture and methodology are unavailable.

| Metric | Before | After | Notes |
|---|---|---|---|
| Timeline commits / component renders | Unmeasured | Unmeasured | Collect comparable synthetic traces. |
| Main-thread workload / scroll stability | Unmeasured | Unmeasured | Browser fixture pending. |
| Artifact open, cold and warm | Unmeasured | Unmeasured | P4. |

## Open regressions / limitations / blockers

Browser, compiler, native device, and integrated client checks outstanding. No original cloud diff available.

## Persistence

First checkpoint contains only T3_SMOOTHNESS_MASTER.md and HANDOFF.md. Verify with `git ls-remote --heads origin feat/smoothness-recovery`.
