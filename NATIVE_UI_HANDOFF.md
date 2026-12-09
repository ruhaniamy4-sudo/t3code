# T3 Code — Native UI Swarm Handoff (`NATIVE_UI_HANDOFF.md`)

> **Status:** Implementation & Consolidated QA Complete (Ready for Final Multi-Branch Consolidation & Device/Desktop Build)  
> **Repository:** `ruhaniamy4-sudo/t3code`  
> **Integration Worktree:** `E:\dev\t3code-native-ui`  
> **Integration Branch:** `feat/native-ui-swarm`  
> **Base Commit SHA:** `4f8d7f72ea67272474ae0a0b4d008200cc38b860` (`origin/feat/mobile-render-cache`, includes `1f14277c9` `origin/feat/artifacts-panel`)  
> **Verified Code HEAD SHA (pre-final-handoff):** `414fdf587a337e6e3df4ba50cbc3ad0b20639822`  
> **Scope Lock:** `TTS: Excluded` — zero TTS / AI voice playback implementation in Native UI Swarm.

---

## 1. Agent Ownership, Worktrees & Branch Inventory

| Agent | Role / Workstream | Branch | Worktree | Base SHA | Head SHA (Local & `origin`) | Merge Commit on `feat/native-ui-swarm` | Status |
|---|---|---|---|---|---|---|---|
| `@manager-runtime` | P0 BUG + Spec B (Non-Blocking Manager, Contracts, Server, Client-Runtime, Sidebar) | `feat/native-ui-manager-runtime` | `E:\dev\t3code-ui-runtime` | `4f8d7f72ea67272474ae0a0b4d008200cc38b860` | `25a5577af5b66ae0d28aa623eac0b234872785fb` | `a972a457ae6f4240840d0b817216f8d44eac7ff5` | Merged & Verified |
| `@task-manager-ui` | Spec A + P0 UI (Floating Task Manager UI, Inline Status, Delivery Badges) | `feat/native-ui-task-manager` | `E:\dev\t3code-ui-taskmgr` | `4f8d7f72ea67272474ae0a0b4d008200cc38b860` | `525ebbd47a696ef907c12bc91289416f25f67198` | `a2cfe3579fad13806df90d65094f79696173462f` | Merged & Verified |
| `@model-selector` | Spec C (Provider/Account/Model/Thinking Selector, Compact Sheet/Popover) | `feat/native-ui-model-selector` | `E:\dev\t3code-ui-model` | `4f8d7f72ea67272474ae0a0b4d008200cc38b860` | `ff29d0d77452a4e5d20e217f87beef1cee36108c` | `5c7b624b84588ef93c52204ff86990ee5ce4fd5d` | Merged & Verified |
| `@image-attachments` | Spec D (Contextual Image Markup, Desktop Paste/Drop, Android Native Import/Share) | `feat/native-ui-image-attachments` | `E:\dev\t3code-ui-image` | `4f8d7f72ea67272474ae0a0b4d008200cc38b860` | `98cacb8e3d8a06d58ee915d92d2919961db3c4f0` | `e72c07290b58e3ea687712ab1f576d66853eb7dd` | Merged & Verified |
| `@task-manager-ui` | Post-merge `#24` Live WS RPC Hookup (`FloatingTaskManager.tsx`, `taskManagerEnvironment.ts`) | `feat/native-ui-swarm` | `E:\dev\t3code-native-ui` | `5c7b624b84588ef93c52204ff86990ee5ce4fd5d` | `85a46f79d035fd8b1faeecd96a4305add8653804` | Direct commit on `feat/native-ui-swarm` | Merged & Verified |
| `@verifier` | QA Verifier & Integration Lead (React Compiler bailout fixes + Step 3 QA) | `feat/native-ui-swarm` | `E:\dev\t3code-native-ui` | `85a46f79d035fd8b1faeecd96a4305add8653804` | `414fdf587a337e6e3df4ba50cbc3ad0b20639822` | Direct commit on `feat/native-ui-swarm` | Verified |
| `@handoff` | Persistent Handoff Maintainer | `feat/native-ui-swarm` | `E:\dev\t3code-native-ui` | `414fdf587a337e6e3df4ba50cbc3ad0b20639822` | *(this commit)* | Direct commit on `feat/native-ui-swarm` | Complete |

---

## 2. Original Requirement Mapping & Acceptance Checklist

### Implementation Phase (Completed on `feat/native-ui-swarm`)
- [x] **Inventory & Ownership:** Inventoried upstream, sibling branches, and base `4f8d7f72e`; enforced strict file ownership and surgical edit boundaries.
- [x] **P0 BUG & Spec B (`@manager-runtime`):**
  - Manager delegation returns promptly while child work continues; `delegateTask` / `waitForTask` / `waitForThread` unblock immediately on user steer without cancelling independent workers; `REMOTE_DELEGATE_CALL_TIMEOUT_MS = 20_000` bounded timeout.
  - Event deduplication (`TaskManagerEventStore`), `1500ms` progress coalescing (`triggersManagerTurn: false`), sequence replay (`listAfter`), and stale/offline indication.
  - Monotonic `queued -> delivered -> acknowledged` delivery lifecycle on `user_message` items and conversation messages.
- [x] **Spec A + P0 UI (`@task-manager-ui`):**
  - Viewport-fixed top-left circular T3 launcher outside scrolling feed (`ThreadDetailScreen.tsx`, `ChatView.tsx`); compact list, real measured-only status, single-panel `list`/`detail` switcher with `<` Back and scroll restore.
  - Task output previews, save/share/open, reply/steer (`taskId` exact routing), inline approvals/questions, and live WS RPC stream (`subscribeManagerTaskEvents`, `listManagerTasks`, `getManagerTaskDetail`, `acknowledgeManagerTaskEvents`) with offline projection fallback.
  - `queued` / `delivered` / `acknowledged` user message delivery badges replacing legacy `"Steer · waiting to be read"`.
- [x] **Spec C (`@model-selector`):**
  - New thread provider/account/model/thinking flow (`0.45` detent on mobile, compact anchored popover on web); existing thread opens model step (`0.55` detent on mobile); staged-only edits with atomic `Use <ModelName>` commit and cancel rollback; active-turn guard (`confirm-active-turn`).
- [x] **Spec D (`@image-attachments`):**
  - Contextual incoming/outgoing image markup (`ImageMarkupModal.tsx` on mobile, `ImageAnnotationOverlay.tsx` + `ZoomableImage.tsx` on web); non-destructive `<stem>-annotated.<ext>` derivative; zero markup editor inside Task Manager.
  - Desktop screenshot paste/drag-drop and Android native import/share hardening: magic-byte MIME sniffing, 0-byte payload guard, HTTP 2xx upload acknowledgment check, expired `content://` classification, and send/share deduplication.
- [x] **Cross-Cutting UI & Quality:**
  - T3 semantic tokens, reduced motion (`useReducedMotion` / `motion-reduce:transition-none`), React Compiler compliance (`414fdf587`), i18n catalog parity across 11 locales in `apps/{desktop,mobile,web}`, `vp lint`, `vp fmt --check`, 6-package typechecks, and focused Vitest suites.
  - Isolated branches pushed and verified via `git ls-remote --heads origin`. No `main` merge, no APK/desktop release builds, no ADB.

### Deferred Final Consolidated Validation (Next Lead — NOT in this Swarm)
- [ ] Integrate all feature branches (`feat/native-ui-swarm` + `feat/smoothness-recovery` + `feat/mobile-voice-input` + pending sibling branches once pushed) after readiness audit; no lost changes.
- [ ] Build PC/desktop/web and Android deliverables once after owner approval; preserve Android signing/application ID, login and pairing.
- [ ] ADB upgrade existing Vivo app without uninstall; test actual Banglish dictation, task manager, system bubble, notifications, model selection, image editing and attachment transport.
- [ ] Test PC desktop/web simultaneously, including cross-client event delivery, manager responsiveness, live outputs and image attachments.
- [ ] Screen lock, background, USB disconnected, network switch and reconnect, reboot/persistence; separate OriginOS optimization with reversible settings and rollback.
- [ ] Report observed results, regressions, blockers and only then stable release.

---

## 3. Reused Code & Event/API Contracts

- **Locked Contracts (`packages/contracts/src/taskManager.ts`, re-exported from `@t3tools/contracts`):**
  - `UserMessageDeliveryState = "queued" | "delivered" | "acknowledged"` (optional `deliveryState` on `OrchestrationV2TurnItem` `user_message` & `OrchestrationV2ConversationMessage`)
  - `TaskStatus = "queued" | "running" | "needs_input" | "completed" | "failed" | "cancelled" | "interrupted"`
  - `TaskOutputKind = "image" | "video" | "document" | "artifact" | "file"`
  - `TaskItem`, `TaskOutputItem`, `TaskLogEntry`, `TaskQuestionItem`, `TaskApprovalItem`, `TaskDetail`, `TaskManagerEvent`, `TaskManagerStreamItem`, `TaskManagerRpcError`
  - 7 WS RPCs (`ORCHESTRATION_V2_WS_METHODS`): `orchestration.taskManager.{listTasks,getTaskDetail,replyToTask,resolveApproval,answerQuestion,acknowledgeEvents,subscribeEvents}`
- **Client-Runtime Exports (`@t3tools/client-runtime`):**
  - `./state/user-message-delivery`: `resolveUserMessageDeliveryState`, `isUserMessageDeliveryTerminal`, `isUserMessageAwaitingAgentIntake`
  - `./state/task-manager`: `createInitialTaskManagerState`, `reduceTaskManagerState`, `applyTaskManagerEvent`, `selectSortedTasks`, `selectFilteredTasks`, `selectTaskCounts`, `selectTaskById`, `selectTaskDetailById`, `deriveTaskItemsFromProjection`
  - `./operations/task-manager`: `listManagerTasks`, `getManagerTaskDetail`, `replyToManagerTask`, `resolveManagerTaskApproval`, `answerManagerTaskQuestion`, `acknowledgeManagerTaskEvents`, `subscribeManagerTaskEvents`
- **Reused UI Seams:**
  - Web Image/Attachment: `ImageAnnotationOverlay.tsx`, `ExpandedImageDialog.tsx`, `ExpandedImagePreview.tsx`, `ComposerAttachmentStrip.tsx`, `useComposerAttachmentIntake.ts`, `ChatComposer.tsx`
  - Mobile Image/Attachment: `ComposerAttachmentStrip.tsx`, `MediaPreviewHeader.tsx`, `FilePreviewModal.android.tsx`, `ThreadComposer.tsx`, `incoming-share-model.ts`
  - Model Selector: `ProviderModelPicker.tsx`, `ComposerControlsBar.tsx`, `ChatComposer.tsx`, `ThreadSettingsSheet.tsx`, `Stack.tsx`

---

## 4. Changed Files per Branch

- **`feat/native-ui-manager-runtime` (`25a5577af`, 32 files, +4663 / -25):**
  - `packages/contracts/src/{taskManager.ts,orchestrationV2.ts,rpc.ts,index.ts,rpc.test.ts}`
  - `packages/shared/src/{orchestrationV2PendingBackgroundWork.ts,orchestrationV2PendingBackgroundWork.test.ts}`
  - `packages/client-runtime/{package.json,src/rpc/client.ts,src/operations/index.ts,src/operations/taskManager.ts,src/state/taskManager.ts,src/state/taskManager.test.ts,src/state/userMessageDelivery.ts,src/state/userMessageDelivery.test.ts}`
  - `apps/server/src/{server.ts,ws.ts,ws.test.ts,auth/RpcAuthorization.ts,observability/RpcInstrumentation.ts,peer/RemoteDelegation.ts,integration/wireTransferBenchmark.integration.test.ts}`
  - `apps/server/src/orchestration-v2/{Orchestrator.ts,EffectWorker.ts,ProviderEventIngestor.ts,ProviderEventIngestor.test.ts,TaskManagerEventStore.ts,TaskManagerEventStore.test.ts,TaskManagerService.ts,TaskManagerService.test.ts}`
  - `apps/server/src/mcp/{OrchestratorMcpService.ts,OrchestratorMcpService.test.ts,ManagerResponsiveness.test.ts,toolkits/orchestrator/tools.ts}`
  - `apps/web/src/components/Sidebar.logic.ts`
- **`feat/native-ui-task-manager` (`525ebbd47`, 41 files, +8075 / -348) + `#24` WS RPC hookup (`85a46f79d`, 8 files, +743 / -253):**
  - Mobile: `apps/mobile/src/features/task-manager/{taskManagerModel.ts,taskManagerModel.test.ts,taskManagerStore.ts,taskManagerEnvironment.ts,FloatingTaskManager.tsx}`, `apps/mobile/src/features/threads/{ThreadDetailScreen.tsx,thread-subagent-group.tsx,userMessageIntentBadge.ts,userMessageIntentBadge.test.ts,ThreadFeed.tsx}`, `apps/mobile/src/i18n/translations/*.json` (11 locales)
  - Web: `apps/web/src/components/task-manager/{taskManagerModel.ts,taskManagerModel.test.ts,taskManagerStore.ts,taskManagerEnvironment.ts,FloatingTaskManager.tsx}`, `apps/web/src/components/ChatView.tsx`, `apps/web/src/components/chat/{TimelineV2EventRow.tsx,V2LifecycleRow.tsx,TimelineUserMessageRow.logic.ts,TimelineUserMessageRow.logic.test.ts,TimelineUserMessageRow.tsx}`, `apps/web/src/i18n/translations/*.json` (11 locales)
- **`feat/native-ui-model-selector` (`ff29d0d77`, 37 files, +7466 / -85):**
  - Mobile: `apps/mobile/src/features/model-selector/{hierarchicalModelSelectorState.ts,hierarchicalModelSelectorState.test.ts,HierarchicalModelSelectorSheet.tsx,HierarchicalModelSelectorSheet.test.tsx}`, `apps/mobile/src/features/threads/ThreadSettingsSheet.tsx`, `apps/mobile/src/Stack.tsx`, `apps/mobile/vite.config.ts`, `apps/mobile/src/i18n/translations/*.json` (11 locales)
  - Web: `apps/web/src/components/chat/{hierarchicalModelSelector.logic.ts,hierarchicalModelSelector.logic.test.ts,HierarchicalModelSelectorPopover.tsx,HierarchicalModelSelectorPopover.test.tsx,HierarchicalModelSelectorPopover.browser.test.tsx,ProviderModelPicker.tsx,ComposerControlsBar.tsx,ChatComposer.tsx}`, `apps/web/src/i18n/translations/*.json` (11 locales)
- **`feat/native-ui-image-attachments` (`98cacb8e3`, 51 files, +4966 / -289):**
  - Shared: `packages/shared/{package.json,src/imageMarkup.ts,src/imageMarkup.test.ts,src/attachmentValidation.ts,src/attachmentValidation.test.ts}`
  - Web: `apps/web/src/components/chat/{ZoomableImage.tsx,ImageAnnotationOverlay.tsx,ExpandedImageDialog.tsx,ExpandedImagePreview.tsx,ComposerAttachmentStrip.tsx,useComposerAttachmentIntake.ts,workspaceFileDrop.ts,workspaceFileDrop.hardening.test.ts,ChatComposer.tsx}`, `apps/web/src/lib/attachmentUploadQueue.ts`, `apps/web/src/i18n/translations/*.json` (11 locales)
  - Mobile: `apps/mobile/src/features/image-markup/{ImageMarkupModal.tsx,imageMarkupExport.ts,markupFlattenHtml.ts,markupFlattenHtml.test.ts}`, `apps/mobile/src/components/{ComposerAttachmentStrip.tsx,MediaPreviewHeader.tsx}`, `apps/mobile/src/components/ui/{FilePreviewModal.types.ts,FilePreviewSession.tsx,FilePreviewModal.android.tsx}`, `apps/mobile/src/features/threads/ThreadComposer.tsx`, `apps/mobile/src/lib/{attachmentUpload.ts,composerImages.ts}`, `apps/mobile/src/features/sharing/{incoming-share-model.ts,incoming-share-dedup.test.ts}`, `apps/mobile/src/i18n/translations/*.json` (11 locales)
- **Post-merge React Compiler fixes (`414fdf587`):**
  - `apps/web/src/components/chat/{ExpandedImageDialog.tsx,HierarchicalModelSelectorPopover.tsx}`
  - `apps/mobile/src/features/image-markup/ImageMarkupModal.tsx`, `apps/mobile/src/features/model-selector/HierarchicalModelSelectorSheet.tsx`

---

## 5. Dependency Graph & Recommended Consolidation Order

1. `feat/native-ui-swarm` (`414fdf587` + this handoff commit) — already integrates all 4 Native UI workstreams cleanly (`image-attachments` -> `task-manager` -> `manager-runtime` -> `model-selector` -> `#24` WS RPC hookup -> React Compiler fixes).
2. Merge `origin/feat/smoothness-recovery` (`682377ca90e09c332fd42d5adb79ac6ee2c2d1db`) — **0 conflicts** (`git merge-tree --write-tree` clean).
3. Merge `origin/feat/mobile-voice-input` (`0719352b658538545e88ffcc41f498f25a7f6bfe`) — **0 code conflicts** (`ThreadComposer.tsx` auto-merges cleanly); resolve only the 22 `apps/{mobile,web}/src/i18n/translations/*.json` EOF key-append conflicts by unioning keys + `gt generate` + `vp fmt` + `gt generate --check`.
4. Merge any future sibling branches (Floating Bubble + Smart Notifications; Background connectivity / instant resume / APK update) once pushed to `origin`.
5. Run consolidated PC/web + Android APK builds and physical Vivo ADB validation.

---

## 6. Verified Automated Commands & Results (on `414fdf587a337e6e3df4ba50cbc3ad0b20639822`)

| Check | Command | Result |
|---|---|---|
| 6-Package Typecheck | `vp run --filter @t3tools/contracts --filter @t3tools/shared --filter @t3tools/client-runtime --filter t3 --filter @t3tools/mobile --filter @t3tools/web typecheck` | **PASS** (`6/6 successful`, exit 0) |
| Lint (94 changed/new `.ts`/`.tsx`) | `vp lint --report-unused-disable-directives <94 files>` | **PASS** (`Found 0 warnings and 0 errors.`, exit 0) |
| Formatting (118 code/JSON files) | `vp fmt --check <118 files excl. NATIVE_UI_HANDOFF.md>` | **PASS** (`All matched files use the correct format.`, exit 0) |
| i18n Catalog Check (3 apps) | `node node_modules/gt/bin/main.js generate --check` in `apps/desktop`, `apps/mobile`, `apps/web` (on `85a46f79d`; 0 i18n changes in `414fdf587`) | **PASS** (`Translation files are up to date.`, exit 0 in all 3 apps) |
| Core / Runtime / Server Vitest | `vp test run` across 13 files (`imageMarkup`, `attachmentValidation`, `orchestrationV2PendingBackgroundWork`, `rpc`, `userMessageDelivery`, `taskManager`, `TaskManagerEventStore`, `TaskManagerService`, `ProviderEventIngestor`, `ThreadManagementService`, `ManagerResponsiveness`, `OrchestratorMcpService`, `RemoteDelegation`) | **PASS** (`Test Files 13 passed (13)`, `Tests 199 passed (199)`, 68.79s) |
| Mobile Unit Vitest | `cd apps/mobile; vp test run --project unit` across 10 files | **PASS** (`Test Files 10 passed (10)`, `Tests 68 passed (68)`) |
| Mobile React Vitest | `cd apps/mobile; vp test run --project react src/features/model-selector/HierarchicalModelSelectorSheet.test.tsx` | **PASS** (`Test Files 1 passed (1)`, `Tests 2 passed (2)`) |
| Mobile React Compiler Coverage | `cd apps/mobile; vp test run --project unit src/reactCompilerCoverage.test.ts -t "ImageMarkupModal\|HierarchicalModelSelectorSheet\|FloatingTaskManager\|FilePreviewModal\|ThreadComposer\|ThreadDetailScreen\|ThreadSettingsSheet\|thread-subagent-group\|ThreadFeed\|ComposerAttachmentStrip\|MediaPreviewHeader\|Stack\.tsx"` | **PASS** (`15 passed \| 1217 skipped`) |
| Web Unit Vitest | `cd apps/web; vp test run --project unit` across 10 files | **PASS** (`Test Files 10 passed (10)`, `Tests 80 passed (80)`) |
| Web Full React Compiler Coverage | `cd apps/web; vp test run --project unit src/reactCompilerCoverage.test.ts` | **PASS** (`Test Files 1 passed (1)`, `Tests 1616 passed (1616)`) |
| Scope & Zero-TTS Audit | `git diff 4f8d7f72e..414fdf587` | **PASS** (0 TTS additions, 0 new npm/native deps, 0 APK/desktop builds, 0 ADB, 0 `main` merges) |

### Explicit UNTESTED List (Deferred to Consolidated Build & Device Validation)
- Physical Android (Vivo) APK build, ADB upgrade, touch/pinch gestures & offscreen `WebView` HTML5 Canvas rasterization in `ImageMarkupModal.tsx`, `ACTION_SEND`/`ACTION_SEND_MULTIPLE` share-sheet intents, `expo-secure-store` manager persistence, bottom-sheet `0.45`/`0.55` detents, Reanimated transitions, safe-area/keyboard avoidance, and native Share/Save-to-MediaLibrary flows.
- Desktop Electron / NSIS installer build and live OS drag-and-drop / clipboard paste runtime.
- Playwright Chromium browser execution (`HierarchicalModelSelectorPopover.browser.test.tsx`, `ExpandedImageDialog.browser.test.tsx` — `chrome-headless-shell.exe` not installed locally; SSR/unit/logic tests verified).
- Live external LLM provider CLI runs (Codex/Claude/Gemini actual wire steer, real long-running tool stalls, and cross-client live WS streaming between PC web/desktop and Android).
- `apps/mobile/src/reactCompilerCoverage.test.ts` Metro transformer test (`Metro's transformer applies the compiler` timed out at 60s under earlier parallel load; all 15 touched/new mobile modules passed 15/15 cleanly).

---

## 7. Sibling Branch Compatibility (`git merge-tree --write-tree` on `414fdf587`)

| Sibling Branch | Target / Remote SHA | `git merge-tree --write-tree` Status | Notes |
|---|---|---|---|
| `feat/smoothness-recovery` | `origin/feat/smoothness-recovery` (`682377ca90e09c332fd42d5adb79ac6ee2c2d1db`) | **CLEAN (`EXIT: 0`, 0 conflicts)** | Tree `643d61233d1e3e2997a56951cc10e2ae75ae6a5b` |
| `main` | `origin/main` (`c2da1308b99c5ab66675a1eb1a61d2c2f2bb211c`) | **CLEAN (`EXIT: 0`, 0 conflicts)** | Tree `b07f447ccbb094d1337c3f499b61e5673dfed13f` |
| `feat/mobile-voice-input` | `origin/feat/mobile-voice-input` (`0719352b658538545e88ffcc41f498f25a7f6bfe`) | **0 code conflicts** (22 i18n JSON EOF append conflicts) | `ThreadComposer.tsx` auto-merges cleanly; union 22 locale JSONs + `gt generate` + `vp fmt` + `gt generate --check` |

---

## 8. Integration Tracking & Regression Matrix (Scope Lock: `TTS: Excluded`)

1. **Claude Architect's branch & commit mapping:**
   - `feat/artifacts-panel`: `1f14277c9d58dfd62ca3cb8b4124c5f87928d777`
   - `feat/mobile-render-cache`: `4f8d7f72ea67272474ae0a0b4d008200cc38b860` (shared base)
   - `feat/smoothness` (Claude cloud): **`not yet on origin`** (recovered as `feat/smoothness-recovery` `682377ca90e09c332fd42d5adb79ac6ee2c2d1db`)
   - Standalone Claude Architect architecture/plan branch: **`not yet on origin`**
2. **Floating Bubble and Smart Notifications compatibility:** **`not yet on origin`** (sibling ownership only; no duplicate re-implementation in Native UI Swarm).
3. **Background connectivity, instant resume & APK update branch compatibility:** **`not yet on origin`**.
4. **Provider failure recovery acceptance criteria:** **PASS (automated)** — `RemoteDelegation.ts` (`20_000ms` timeout), `RemoteDelegation.test.ts` (41/41), `ManagerResponsiveness.test.ts`, and model selector active-turn guard.
5. **Regression case — previously unseen assistant messages appear only after sending another user message:** **PASS (automated)** — `TaskManagerEventStore.ts` + `TaskManagerService.ts` + `.test.ts` verify SQLite durable event inbox, sequence replay (`listAfter`), and live WS subscription without requiring another user prompt.
6. **Regression case — manager Steer messages remain unread (`"Steer · waiting to be read"`) during tool execution:** **PASS (automated)** — `OrchestratorMcpService.ts`, `ProviderEventIngestor.ts`, `ManagerResponsiveness.test.ts`, `ProviderEventIngestor.test.ts`, `userMessageDelivery.test.ts`, `userMessageIntentBadge.test.ts`, and `TimelineUserMessageRow.logic.test.ts` verify non-blocking dispatch, steer-interruptible waits, monotonic `queued -> delivered -> acknowledged` states, and removal of legacy `"Steer · waiting to be read"` badges.

---

## 9. Exact Resume Steps for Next Lead

```powershell
cd E:\dev\t3code-native-ui
git fetch origin
git checkout feat/native-ui-swarm
git pull --ff-only origin feat/native-ui-swarm
# 1. Merge feat/smoothness-recovery (0 conflicts expected)
git merge --no-ff origin/feat/smoothness-recovery
# 2. Merge feat/mobile-voice-input (union 22 i18n JSONs + gt generate + vp fmt)
git merge --no-ff origin/feat/mobile-voice-input
# 3. Proceed to PC/web & Android APK build + physical Vivo ADB validation
```
