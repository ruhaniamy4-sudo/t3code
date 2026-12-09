# T3 Code — Native UI Swarm Handoff (`NATIVE_UI_HANDOFF.md`)

> **Status:** Initialized (Skeleton) — Implementation in progress  
> **Repository:** `ruhaniamy4-sudo/t3code`  
> **Integration Worktree:** `E:\dev\t3code-native-ui`  
> **Integration Branch:** `feat/native-ui-swarm`  
> **Base Commit SHA:** `4f8d7f72ea67272474ae0a0b4d008200cc38b860` (`origin/feat/mobile-render-cache`, includes `1f14277c9` `origin/feat/artifacts-panel`)  

---

## 1. Agent Ownership, Worktrees & Branch Inventory

| Agent | Role / Workstream | Branch | Worktree | Base SHA | Head SHA (Local) | Remote SHA (`origin`) | Status |
|---|---|---|---|---|---|---|---|
| `@manager-runtime` | P0 BUG + Spec A (Manager Runtime, Contracts, Server, Client-Runtime, Sidebar) | `feat/native-ui-manager-runtime` | TBD | `4f8d7f72ea67272474ae0a0b4d008200cc38b860` | Pending | Pending | In Progress |
| `@task-manager-ui` | Spec B (Floating Task Manager UI, Inline Status, Delivery Badges) | `feat/native-ui-task-manager` | TBD | `4f8d7f72ea67272474ae0a0b4d008200cc38b860` | Pending | Pending | In Progress |
| `@model-selector` | Spec C (Provider/Account/Model/Thinking Selector, Half-Screen Scroll) | `feat/native-ui-model-selector` | TBD | `4f8d7f72ea67272474ae0a0b4d008200cc38b860` | Pending | Pending | In Progress |
| `@image-attachments` | Spec D (Contextual Image Markup, Desktop Paste/Drop, Android Native Import/Share) | `feat/native-ui-image-attachments` | `E:\dev\t3code-ui-image` | `4f8d7f72ea67272474ae0a0b4d008200cc38b860` | `98cacb8e3d8a06d58ee915d92d2919961db3c4f0` | `98cacb8e3d8a06d58ee915d92d2919961db3c4f0` | Merged (`e72c07290b58e3ea687712ab1f576d66853eb7dd`) |
| `@verifier` | QA Verifier & Integration Lead | `feat/native-ui-swarm` | `E:\dev\t3code-native-ui` | `4f8d7f72ea67272474ae0a0b4d008200cc38b860` | Pending | Pending | Active |
| `@handoff` | Persistent Handoff Maintainer | `feat/native-ui-swarm` | `E:\dev\t3code-native-ui` | `4f8d7f72ea67272474ae0a0b4d008200cc38b860` | Pending | Pending | Active |

---

## 2. Original Requirement Mapping & Acceptance Checklist

### Implementation Phase (Current Swarm)
- [ ] **Inventory & Ownership:** Inventory original requirements, upstream and existing local/remote code; distinguish already complete, assigned, genuinely missing. Report ownership and base SHA before edits; lead coordinates conflicting shared files.
- [ ] **P0 BUG & Spec A (`@manager-runtime`):**
  - Manager delegation returns promptly while child work continues; new manager instructions remain usable; completion/questions delivered without blocking scheduled polling.
  - Event deduplication, replay and stale/offline indication; no duplicate connections or notifications.
  - No TTS regressions, no duplicate implementations, no silent stubs/mocked capabilities.
- [ ] **Spec B (`@task-manager-ui`):**
  - Floating launcher remains viewport-fixed during chat scroll and streaming; compact list, real status, no fake progress; task selection replaces list; back restores list.
  - Correct task output previews, save/share/open, reply/steer and supported approvals; stable IDs and authorization.
  - `queued` / `delivered` / `acknowledged` user message delivery badges.
- [ ] **Spec C (`@model-selector`):**
  - New thread provider/account/model/thinking flow; existing thread opens model step; half-screen scroll; correct cancellation and supported active-session behavior.
- [x] **Spec D (`@image-attachments`):**
  - Contextual incoming/outgoing image markup; original intact; correct region mapping and editable annotation preview; correct thread attachment. (**Verified** on `e72c07290b58e3ea687712ab1f576d66853eb7dd`)
  - Desktop screenshot paste/drag-drop and Android native import/share; nonempty bytes and upload acknowledgement, error/retry paths, no empty phantom attachments. (**Verified** via unit/typecheck; physical device & Electron E2E deferred)
- [ ] **Cross-Cutting UI & Quality:**
  - T3 original blue/theme, responsive layouts, reduced motion, keyboard/safe-area behavior and accessibility.
  - Focused automated regression tests for each workstream, relevant typechecks/lint, report actual commands/results and any untested surfaces.
  - Push isolated branch(es), verify remote SHAs, update `NATIVE_UI_HANDOFF.md`. No main merge or release builds.

### Deferred Final Consolidated Validation (Next Lead — NOT in this Swarm)
- [ ] Integrate all feature branches after readiness audit; no lost changes.
- [ ] Build PC/desktop/web and Android deliverables once after owner approval; preserve Android signing/application ID, login and pairing.
- [ ] ADB upgrade existing Vivo app without uninstall; test actual Banglish dictation, task manager, system bubble, notifications, model selection, image editing and attachment transport.
- [ ] Test PC desktop/web simultaneously, including cross-client event delivery, manager responsiveness, live outputs and image attachments.
- [ ] Screen lock, background, USB disconnected, network switch and reconnect, reboot/persistence; separate OriginOS optimization with reversible settings and rollback.
- [ ] Report observed results, regressions, blockers and only then stable release.

---

## 3. Reused Code & Event/API Contracts

*(To be populated as `@manager-runtime`, `@task-manager-ui`, `@model-selector`, and `@image-attachments` land their implementations and `@verifier` merges them.)*

- **Locked Contracts (`@manager-runtime`):** Pending
- **Reused Seams:**
  - Web Image/Attachment: `ImageAnnotationOverlay.tsx`, `ExpandedImageDialog.tsx`, `ExpandedImagePreview.tsx`, `ComposerImageThumbnail.tsx`, `ComposerAttachmentStrip.tsx`, `ChatMarkdownMedia.tsx`, `useComposerAttachmentIntake.ts`, `composerAttachmentFiles.ts`, `preparingComposerImages.ts`, `composerImagePersistence.ts`, `ComposerSurface.tsx`
  - Mobile Image/Attachment: `ComposerAttachmentButton.tsx`, `ThreadMarkdownImage.tsx`, `ZoomableImagePressable.tsx`, `incomingShareImport.ts`, `features/sharing/incoming-share-model.ts`, `useSubmitAfterNativeImages.ts`
  - Model Selector: `ProviderModelPicker*`, `ModelPicker*`, `ModelListRow.tsx`, `ComposerModelEffort*`, `useComposerProviderModel.ts`, `useApplyThreadModelPick.ts`, `ThreadSettingsRows*`

---

## 4. Changed Files per Branch

### `feat/native-ui-image-attachments` (`98cacb8e3d8a06d58ee915d92d2919961db3c4f0`, 51 files changed, +4966 / -289)
- **Shared (`packages/shared`):** `src/imageMarkup.ts`, `src/attachmentValidation.ts`, `src/imageMarkup.test.ts`, `src/attachmentValidation.test.ts`, `package.json` (exported `./imageMarkup`, `./attachmentValidation`)
- **Web (`apps/web`):** `src/components/chat/{ZoomableImage.tsx,ImageAnnotationOverlay.tsx,ExpandedImageDialog.tsx,ExpandedImagePreview.tsx,ComposerAttachmentStrip.tsx,useComposerAttachmentIntake.ts,workspaceFileDrop.ts,workspaceFileDrop.hardening.test.ts,ChatComposer.tsx}`, `src/lib/attachmentUploadQueue.ts`, `src/i18n/translations/*.json` (11 locales, +12 keys appended)
- **Mobile (`apps/mobile`):** `src/features/image-markup/{ImageMarkupModal.tsx,imageMarkupExport.ts,markupFlattenHtml.ts,markupFlattenHtml.test.ts}`, `src/components/{ComposerAttachmentStrip.tsx,MediaPreviewHeader.tsx}`, `src/components/ui/{FilePreviewModal.types.ts,FilePreviewSession.tsx,FilePreviewModal.android.tsx}`, `src/features/threads/ThreadComposer.tsx`, `src/lib/{attachmentUpload.ts,composerImages.ts}`, `src/features/sharing/{incoming-share-model.ts,incoming-share-dedup.test.ts}`, `src/i18n/translations/*.json` (11 locales, +18 keys appended)

---

## 5. Dependency Graph & Merge Order

1. `feat/native-ui-manager-runtime` (Contracts, Server, Client-Runtime) — **Merge First**
2. `feat/native-ui-task-manager` (Consumes manager-runtime contracts)
3. `feat/native-ui-model-selector` (Independent UI/model flow)
4. `feat/native-ui-image-attachments` (Independent image markup/attachment flow)

---

## 6. Verified Automated Commands & Results

### Spec D (`feat/native-ui-image-attachments` merged at `e72c07290b58e3ea687712ab1f576d66853eb7dd`)
- `node scripts/i18n-check.ts`: **PASS** (`i18n catalogs match the source in apps/web, apps/mobile, apps/desktop.`)
- `vp test run packages/shared/src/imageMarkup.test.ts packages/shared/src/attachmentValidation.test.ts`: **PASS** (`2 files, 16/16 passed`)
- `apps/mobile` unit suite (`markupFlattenHtml.test.ts`, `incoming-share-dedup.test.ts`, `incoming-share-model.test.ts`, `attachmentUpload.test.ts`, `composerImages.test.ts`): **PASS** (`5 files, 31/31 passed`)
- `apps/web` unit suite (`workspaceFileDrop.test.ts`, `workspaceFileDrop.hardening.test.ts`, `composerAttachmentFiles.test.ts`, `attachmentUploadQueue.test.ts`): **PASS** (`4 files, 15/15 passed`)
- `vp lint` (28 TS/TSX files) & `vp fmt --check` (51 files): **PASS** (`0 warnings, 0 errors`; formatting clean)
- `vp run --filter @t3tools/shared --filter @t3tools/mobile --filter @t3tools/web typecheck`: **PASS** (`3/3 successful`)

### Explicit UNTESTED List (Deferred to Next Lead)
- Android APK build (`eas` / `gradle` release)
- Desktop NSIS / Electron release build
- Physical phone / ADB testing (Vivo / OriginOS, system bubble, notifications, Banglish dictation)
- Live multi-client PC + Mobile simultaneous runtime testing
- Screen lock / background / USB disconnect / network switch / reboot persistence

---

## 7. Sibling Branch Compatibility (`git merge-tree`)

| Sibling Branch | Target / Remote SHA | `git merge-tree --write-tree` Status | Notes |
|---|---|---|---|
| `feat/mobile-voice-input` | `origin/feat/mobile-voice-input` (`0719352b658538545e88ffcc41f498f25a7f6bfe`) | 0 code conflicts (22 i18n EOF append lines) | `ThreadComposer.tsx` auto-merges cleanly; only expected GT catalog EOF append lines in 22 `apps/{mobile,web}/src/i18n/translations/*.json` files. |
| `feat/smoothness-recovery` | `origin/feat/smoothness-recovery` (`682377ca90e09c332fd42d5adb79ac6ee2c2d1db`) | CLEAN (`EXIT:0`, 0 conflicts) | Verified after Spec D merge (`e72c07290b58e3ea687712ab1f576d66853eb7dd`). |

---

## 8. Integration Tracking & Regression Matrix (Scope Lock: `TTS: Excluded`)

> **Scope Lock:** `TTS: Excluded` — zero TTS / AI voice playback implementation in Native UI Swarm.

### 8.1 Exact `git ls-remote origin` Heads (verified)
- `refs/heads/main`: `c2da1308b99c5ab66675a1eb1a61d2c2f2bb211c`
- `refs/heads/feat/artifacts-panel`: `1f14277c9d58dfd62ca3cb8b4124c5f87928d777`
- `refs/heads/feat/mobile-render-cache`: `4f8d7f72ea67272474ae0a0b4d008200cc38b860`
- `refs/heads/feat/mobile-voice-input`: `0719352b658538545e88ffcc41f498f25a7f6bfe`
- `refs/heads/feat/smoothness-recovery`: `682377ca90e09c332fd42d5adb79ac6ee2c2d1db`
- `refs/heads/feat/native-ui-swarm`: `2a5412197326aeb035f2225e13f0300163f68fcf`

### 8.2 Six Tracked Integration Items
1. **Claude Architect's branch & commit mapping:**
   - `feat/artifacts-panel` (`1f14277c9d58dfd62ca3cb8b4124c5f87928d777`) — `feat(web): artifacts tab collects a thread's HTML renders in the right panel` (parent `429cc0b46`, 6 commits behind `origin/main` `c2da1308b99c5ab66675a1eb1a61d2c2f2bb211c`).
   - `feat/mobile-render-cache` (`4f8d7f72ea67272474ae0a0b4d008200cc38b860`) — `feat(mobile): keep viewed HTML renders available offline` (builds on `1f14277c9d58dfd62ca3cb8b4124c5f87928d777`; shared base for all Native UI Swarm & sibling branches).
   - `feat/smoothness` (Claude cloud smoothness branch): **`not yet on origin`** (recovered on `origin` as `feat/smoothness-recovery` `682377ca90e09c332fd42d5adb79ac6ee2c2d1db`).
   - Standalone Claude Architect architecture/plan branch: **`not yet on origin`**.
2. **Floating Bubble and Smart Notifications compatibility:**
   - Branch status: **`not yet on origin`** (absent from `git ls-remote origin` and local `git branch -a`).
   - Ownership: Sibling ownership only; no duplicate re-implementation in Native UI Swarm (Spec B builds strictly the in-app viewport-fixed Task Manager launcher/panel, distinct from the system-wide Android Floating Bubble).
3. **Background connectivity, instant resume & APK update branch compatibility:**
   - Branch status: **`not yet on origin`** (absent from `git ls-remote origin` and local `git branch -a`).
   - Verified sibling branches already on `origin`: `feat/mobile-voice-input` (`0719352b658538545e88ffcc41f498f25a7f6bfe`), `feat/smoothness-recovery` (`682377ca90e09c332fd42d5adb79ac6ee2c2d1db`), `feat/artifacts-panel` (`1f14277c9d58dfd62ca3cb8b4124c5f87928d777`).
4. **Provider failure recovery acceptance criteria:**
   - Status: `PENDING VERIFICATION` on `feat/native-ui-swarm` (stalled tool/provider timeout & failure recovery without killing independent workers or freezing manager turn, plus unavailable/quota/active-session guardrails in model selector).
5. **Regression case — previously unseen assistant messages appear only after sending another user message:**
   - Status: `PENDING VERIFICATION` on `feat/native-ui-swarm` (async durable event/projection delivery & stream replay without requiring a new user turn kick, plus `git merge-tree` compatibility with `feat/smoothness-recovery` `threadHistoryMerge.ts`).
6. **Regression case — manager Steer messages remain unread (`"Steer · waiting to be read"`) during tool execution:**
   - Status: `PENDING VERIFICATION` on `feat/native-ui-swarm` (non-blocking delegation return + `queued` -> `delivered` -> `acknowledged` transitions across `@manager-runtime` and `@task-manager-ui`).

---

## 9. Known Limitations, Remaining Work & Exact Resume Steps

*(To be updated at each milestone and finalized after `@verifier` posts `@handoff @coordinator [done]`.)*
