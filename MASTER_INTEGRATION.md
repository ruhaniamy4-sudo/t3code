# T3 Code — Master Integration & Release Handoff (`MASTER_INTEGRATION.md`)

> **Status:** Phases 1–6 Complete — Consolidated Integration, Windows + Android Release Builds, GitHub Release v2.5.0, Vivo V2527A Install/OriginOS Tuning & Safe Cleanup Complete (Pending On-Device Physical/Interactive User Tests)  
> **Repository:** `ruhaniamy4-sudo/t3code`  
> **Integration Worktree:** `E:\dev\t3code-final`  
> **Integration Branch:** `feat/final-integration`  
> **Verified Feature/QA Code SHA:** `470a2810af6007181ced64b890f34038a4d3dea5` (PC NSIS fix `5aa04c633`, Android APK signed build `d9537f223`, OriginOS doc `6cde6e95f`, final handoff `801b06a1b`+)  
> **Scope Lock:** `TTS: Excluded` — zero TTS / AI voice playback implementation.

---

## 1. Consolidated Branch Ancestry & Verified SHAs (`git ls-remote --heads origin`)

| Order | Source Branch                                      | Remote SHA (`origin`)                      | Merge Commit on `feat/final-integration`   | Notes                                                                                                                                      |
| ----- | -------------------------------------------------- | ------------------------------------------ | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Base  | `origin/feat/native-ui-swarm`                      | `6331c1376e685b10127f449586915a27834bdf9b` | _(starting point)_                         | Specs A/B/C/D, P0, `#24` WS RPC hookup, React Compiler fixes, `4f8d7f72e` + `1f14277c9`                                                    |
| 1     | `origin/feat/smoothness-recovery`                  | `682377ca90e09c332fd42d5adb79ac6ee2c2d1db` | `047dfdab8`                                | 0 conflicts                                                                                                                                |
| 2     | `origin/feat/mobile-voice-input`                   | `0719352b658538545e88ffcc41f498f25a7f6bfe` | `5f723681c4e832afb3ed410448b822b4464a75e5` | 0 code conflicts (`ThreadComposer.tsx` auto-merged); 22 i18n JSONs unioned + `gt generate` + `vp fmt`                                      |
| 3     | `origin/feat/final-bubble-notifications`           | `cceb7300b602f3c4318b4dda80fa1fd4c6fff113` | `8158e78e2`                                | Floating System Bubble (`t3-floating-bubble`) + Local Smart Notifications & `RemoteInput` Direct Reply                                     |
| 4     | `origin/feat/final-background-resume`              | `115b3363d88b59d9b520cd9f81a89e798833a48d` | `0da3a32b2`                                | Android `dataSync` foreground keepalive (`t3-background-keepalive`) + instant `afterSequence` resume                                       |
| 5     | `origin/feat/final-disk-lifecycle`                 | `afca265fbe0dfd87e779df3add5d8692c2bd819c` | `efbae3718`                                | Automated `DiskFullRecovery` + `task_manager_events` retention pruning + `taskManagerStore` cleanup                                        |
| 6     | `origin/feat/final-apk-updater`                    | `a889263a14a843e6b783f18a0fbd75e0e112b871` | `3863192dd`                                | GitHub Releases (`ruhaniamy4-sudo/t3code`) APK self-updater (`t3-apk-updater`) + `FileProvider`                                            |
| 7     | `origin/main`                                      | `c2da1308b99c5ab66675a1eb1a61d2c2f2bb211c` | `470a2810af6007181ced64b890f34038a4d3dea5` | `ClaudeAdapterV2` context-meter fix + 5 upstream bugfixes (0 conflicts; `main` untouched)                                                  |
| 8     | `feat/final-integration` (Windows build fix)       | `5aa04c633355d21944cf7957736373278ca7a418` | `5aa04c633355d21944cf7957736373278ca7a418` | `countPayloadFiles` skips `resources/server-compile-cache` + `AnnotationStyles.generated.ts` (`build-desktop-artifact.test.ts` 27/27 PASS) |
| 9     | `feat/final-integration` (`versionCode` env)       | `3f95f90b16a946f8d76fabbd461f1c3a573d9719` | `3f95f90b16a946f8d76fabbd461f1c3a573d9719` | Optional `T3CODE_MOBILE_VERSION_CODE` positive-integer override in `apps/mobile/app.config.ts`                                             |
| 10    | `feat/final-integration` (Android Kotlin fixes)    | `dd9918cc41cb500c3064001001ec5bab54b207cc` | `dd9918cc41cb500c3064001001ec5bab54b207cc` | Fixed `T3FloatingBubbleModule.kt` `hide()` return type & `AgentSmartActions.kt` `Intent.FLAG_ACTIVITY_SINGLE_TOP`                          |
| 11    | `feat/final-integration` (Release keystore plugin) | `d9537f223635b2f106c09d48c0947b06e0a4e87b` | `d9537f223635b2f106c09d48c0947b06e0a4e87b` | Added `withAndroidReleaseKeystore.cjs` + test (`7/7` PASS); persistent keystore at `E:\Android\keystore\t3code-release.jks`                |
| 12    | `feat/final-integration` (Vivo OriginOS doc)       | `6cde6e95fc7ff02175a2d50f49ffcd20a9821454` | `6cde6e95fc7ff02175a2d50f49ffcd20a9821454` | Added `VIVO_ORIGINOS_OPTIMIZATION.md` (baseline, Gemini `ROLE_ASSISTANT`, 2FA exemptions, rollback)                                        |

### Native UI Sub-Branches on `origin`

- `feat/native-ui-image-attachments`: `98cacb8e3d8a06d58ee915d92d2919961db3c4f0`
- `feat/native-ui-task-manager`: `525ebbd47a696ef907c12bc91289416f25f67198`
- `feat/native-ui-manager-runtime`: `25a5577af5b66ae0d28aa623eac0b234872785fb`
- `feat/native-ui-model-selector`: `ff29d0d77452a4e5d20e217f87beef1cee36108c`

---

## 2. 18-Workstream Completeness Matrix (All 18/18 Implemented on `470a2810a`)

1. **Claude Architect (Recovered):** `1f14277c9` + `4f8d7f72e` + `feat/smoothness-recovery` (`682377ca9`) — **PRESENT**
2. **Artifact Panel & Offline Render Cache:** `ArtifactsPanel.tsx` + `htmlRenderOfflineCache.ts` (200 MB LRU) — **PRESENT**
3. **Smoothness P0–P6:** `feat/smoothness-recovery` (`682377ca9`) — **PRESENT**
4. **Bengali/English/Banglish Voice Input:** `feat/mobile-voice-input` (`09f438655`) — **PRESENT**
5. **Android Mic Fix:** `feat/mobile-voice-input` (`8660bfe62`) — **PRESENT**
6. **Floating System Bubble:** `apps/mobile/modules/t3-floating-bubble/` (`SYSTEM_ALERT_WINDOW` draggable edge-snapping overlay, auto-hidden in foreground) — **PRESENT**
7. **Smart Notifications & Direct Reply:** `apps/mobile/modules/t3-agent-notifications/` (`AgentSmartActions.kt` `RemoteInput` inline Direct Reply + `Approve`/`Decline` without T3 Connect) — **PRESENT**
8. **Background Connectivity:** `apps/mobile/modules/t3-background-keepalive/` (`FOREGROUND_SERVICE_TYPE_DATA_SYNC` + 60s heartbeat + Android 12+/15 guards) — **PRESENT**
9. **Instant Resume & Live Sync:** `app-state-wakeups.ts` + `network-state.ts` + `afterSequenceLedger.ts` + `taskManagerEnvironment.ts` (`afterSequence` replay) — **PRESENT**
10. **Seamless APK Updates:** `apps/mobile/modules/t3-apk-updater/` + `apps/mobile/src/features/updates/` (GitHub Releases `ruhaniamy4-sudo/t3code`, HTTPS + SHA-256 + `FileProvider` + `REQUEST_INSTALL_PACKAGES`) — **PRESENT**
11. **Native Floating Task Manager:** `feat/native-ui-swarm` (`525ebbd47` + `85a46f79d` + `414fdf587`) — **PRESENT**
12. **Parallel-first Non-blocking Manager + Delivery States:** `feat/native-ui-swarm` (`25a5577af` + `525ebbd47`) — **PRESENT**
13. **Provider Failure & Disk-Full Recovery:** `RemoteDelegation.ts` (20s timeout) + `ManagerResponsiveness.test.ts` + `apps/server/src/persistence/DiskFullRecovery.ts` (`ENOSPC`/`SQLITE_FULL` + `PRAGMA wal_checkpoint(TRUNCATE)`) — **PRESENT**
14. **Hierarchical Model Selector:** `feat/native-ui-swarm` (`ff29d0d77` + `414fdf587`) — **PRESENT**
15. **Contextual Image Markup:** `feat/native-ui-swarm` (`0f3096053` + `414fdf587`) — **PRESENT**
16. **Screenshot Paste/Drag-drop & Attachment Reliability:** `feat/native-ui-swarm` (`0f3096053`) — **PRESENT**
17. **Resource Lifecycle & Safe Cleanup:** `environment-owned-data-cleanup.ts` (`clearTaskManagerEnvironment`) + `TaskManagerEventStore.pruneRetention` (7d / 5,000-row cap) — **PRESENT**
18. **TTS / AI Voice Playback:** **EXCLUDED BY SCOPE LOCK** (0 TTS additions verified)

---

## 3. Consolidated Automated QA Results (on `470a2810af6007181ced64b890f34038a4d3dea5`)

| Check                           | Scope & Result                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6-Package Typechecks            | `@t3tools/contracts`, `@t3tools/shared`, `@t3tools/client-runtime`, `t3`, `@t3tools/mobile`, `@t3tools/web`: **PASS (`6/6 successful`)**                                                                                                                                                                                                                                                                 |
| i18n Catalog Check              | `node node_modules/gt/bin/main.js generate --check` in `apps/desktop`, `apps/mobile`, `apps/web`: **PASS (`3/3`)**                                                                                                                                                                                                                                                                                       |
| Lint & Formatting (Phase 2)     | `vp lint` (45 TS/TSX): **0 errors** (3 pre-existing warnings in upstream `origin/main` `packages/shared/src/paletteSearch.ts`); `vp fmt --check` (59 TS/TSX/JSON): **PASS**                                                                                                                                                                                                                              |
| Zero-TTS & Deps Audit           | `git diff 4f8d7f72e..470a2810a` (`*.ts`/`*.tsx`/`*.kt` & `package.json`): **0 TTS additions**, **0 new external npm dependencies**                                                                                                                                                                                                                                                                       |
| `packages/shared` + `contracts` | 6 files (`changedFileKind`, `imageMarkup`, `attachmentValidation`, `rpc`, `orchestrationV2PendingBackgroundWork`, `paletteSearch`): **PASS (`72/72` tests)**                                                                                                                                                                                                                                             |
| `packages/client-runtime`       | 6 files (`userMessageDelivery` 3, `taskManager` 3, `voice-input/controller` 25, `voice-input/language` 2, `threadHistoryMerge` 26, `commandLabel` 57): **PASS (`116/116` tests)**                                                                                                                                                                                                                        |
| `apps/server`                   | `RemoteDelegation.test.ts` (**41/41**), `ProviderEventIngestor.test.ts` (**22/22**), `DiskFullRecovery.test.ts` (**2/2**), `TaskManagerEventStore.test.ts` (**2/2**), `TaskManagerService.test.ts` (**1/1**), `ManagerResponsiveness.test.ts` (**4/4**); `ClaudeAdapterV2.test.ts` **335/337** (2 pre-existing Windows-host `symlink` `EPERM` + `/workspace` vs `E:\workspace` unrelated to merged code) |
| `apps/mobile` Unit & React      | 20 unit files: **PASS (`125/125` tests)**; React (`HierarchicalModelSelectorSheet.test.tsx`): **PASS (`2/2`)**; Phase 2 React Compiler (`10 passed \| 1234 skipped`)                                                                                                                                                                                                                                     |
| `apps/web` Unit & Compiler      | 6 unit files (**62/62**) + smoothness unit (`markdownRenderer.test.tsx` 3/3, `markdownStreamBlocks.test.ts` 19/19 -> **22/22**) + full `reactCompilerCoverage.test.ts` (**1616/1616**): **PASS**                                                                                                                                                                                                         |

---

## 4. Phase 3 Build & Device Validation Status

### PC Desktop + Web Windows x64 NSIS Build — **PASSED** (`5aa04c633355d21944cf7957736373278ca7a418`)

- **Command:** `$env:T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR = "true"; vp run dist:desktop:win:x64` (`DIST_EXIT:0`, duration `2m36s`)
- **Validation:** `[desktop-artifact] Validated Windows payload (66 files, 25 sidecar natives).` (`verifyWindowsPrimaryFffNativeLoad` + `verifyPackagedBundleIsSelfContained` + `server.asar` `258,363,539` bytes + native `server-compile-cache`)
- **Generated Artifacts (`E:\dev\t3code-final\release\`):**
  - `E:\dev\t3code-final\release\T3-Code-0.1.15-x64.exe` — **`220,194,190` bytes**
  - `E:\dev\t3code-final\release\T3-Code-0.1.15-x64.exe.blockmap` — **`228,618` bytes**
  - `E:\dev\t3code-final\release\builder-debug.yml` — **`9,401` bytes**

### Android Gradle / Kotlin Pre-Build Check — **PASSED** (`dd9918cc41cb500c3064001001ec5bab54b207cc`)

- **Prebuild:** `node node_modules/expo/bin/cli prebuild --clean --platform android` (`T3CODE_MOBILE_UPDATES_ENABLED=0`, `PREBUILD_EXIT:0`)
- **Gradle Manifest Merge & Kotlin Compile:** `:app:processReleaseMainManifest` + `compileReleaseKotlin` (`GRADLE_EXIT:0` & `REMAINING_KOTLIN_EXIT:0`) **PASS** across all 5 Phase 2–3 modules (`:t3-floating-bubble`, `:t3-agent-notifications`, `:t3-background-keepalive`, `:t3-apk-updater`, `:t3-voice-transcription`) plus `:t3-native-controls`, `:t3-preview-tunnel`, `:t3-widget-expiry`, `:t3-composer-editor`, `:t3tools-mobile-review-diff-native`, `:t3tools-mobile-terminal-native`.
- **Merged Manifest Verified:** `SYSTEM_ALERT_WINDOW`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`, `WAKE_LOCK`, `REQUEST_INSTALL_PACKAGES`, `RECORD_AUDIO`, `POST_NOTIFICATIONS`, `POST_PROMOTED_NOTIFICATIONS`, plus all receivers/services/providers (`FloatingBubbleOverlayService`, `T3BackgroundKeepaliveService`, `T3ApkUpdaterFileProvider`, `AgentDirectReplyReceiver`, `AgentQuickActionReceiver`).

### Android Production Release APK (`versionCode=847`) — **PASSED** (`d9537f223635b2f106c09d48c0947b06e0a4e87b`)

- **Command:** `.\gradlew.bat assembleRelease --no-daemon --console=plain --max-workers=4 -PreactNativeArchitectures=arm64-v8a` (`BUILD SUCCESSFUL in 37m 15s`, `2138` tasks)
- **Artifact:** `E:\dev\t3code-final\release\T3-Code-2.5.0-build847-arm64-v8a-release.apk` (`109,670,313` B)
- **SHA-256 (`T3-Code-2.5.0-build847-arm64-v8a-release.apk.sha256`):** `c3afd6bd677bbb94eb4b4bccde0c4d53579c55cb0cd5bb55d1baae5e158274c3`
- **`apksigner.bat verify --print-certs`:** `APKSIGNER_EXIT:0` (`CN=T3 Code, O=T3 Tools, L=Dhaka, C=BD`, SHA-256 `fbc3865da51510d4a005a80defc7128c0d9add5fffc71b532641ec776044b7ec`, matches `E:\Android\keystore\t3code-release.jks`)
- **`aapt2 dump badging`:** `package='com.t3tools.t3code'`, `versionCode='847'`, `versionName='2.5.0'`, `native-code='arm64-v8a'`, all Phase 2–3 permissions verified.

### Phase 4 Public GitHub Release (`v2.5.0`) — **PUBLISHED**

- **Release URL:** `https://github.com/ruhaniamy4-sudo/t3code/releases/tag/v2.5.0` (`isDraft: false`, `isPrerelease: false`)
- **Assets:**
  - `T3-Code-2.5.0-build847-arm64-v8a-release.apk` (`109,670,313` B)
  - `T3-Code-2.5.0-build847-arm64-v8a-release.apk.sha256` (`111` B)
  - `T3-Code-0.1.15-x64.exe` (`220,194,190` B, SHA-256 `6736f0797673e6f8b00b3235c64bb9b84b3a4980925cb2661408e012a5b4d58b`)
  - `T3-Code-0.1.15-x64.exe.blockmap` (`228,618` B, SHA-256 `41136ea3f5fff00fbfe7ace8697efd01c972bbc71b6505b40ec0e1b0ceacb15b`)

### Phase 5 Vivo `V2527A` (`10.75.122.239:5555`, Android 16 / OriginOS 6) — **VERIFIED** (`6cde6e95fc7ff02175a2d50f49ffcd20a9821454`)

- **Clean Replace + Signature + Launch:** `adb uninstall com.t3tools.t3code` (`v846`) -> `adb install T3-Code-2.5.0-build847-arm64-v8a-release.apk` (`INSTALL_EXIT:0`) -> in-place `adb install -r -d` (`REINSTALL_EXIT:0`, `Success`, zero `INSTALL_FAILED_UPDATE_INCOMPATIBLE`); `dumpsys` confirms `versionCode=847`, `versionName=2.5.0`, cert SHA-256 `FB:C3:86:5D:A5:15:10:D4:A0:05:A8:0D:EF:C7:12:8C:0D:9A:DD:5F:FF:C7:1B:53:26:41:EC:77:60:44:B7:EC`; cold launch `PID:24258` (`Running "main"`, zero `AndroidRuntime:E` crashes).
- **Isolated PC Server + `adb reverse`:** `node apps/server/dist/bin.mjs serve --host 0.0.0.0 --port 3873 --base-dir E:\dev\t3code-final\.tmp-t3-home --no-browser` -> `http://127.0.0.1:3873/` & `http://10.75.122.129:3873/` HTTP `200` (`23,678` B), `adb reverse tcp:3873 tcp:3873` verified, then cleanly stopped.
- **Reversible OriginOS 6 Exemptions & Gemini `ROLE_ASSISTANT`:** See `VIVO_ORIGINOS_OPTIMIZATION.md` (`com.t3tools.t3code` bucket `10 -> 5` + whitelist + appops; `com.google.android.apps.authenticator2` bucket `40 -> 5` + whitelist + appops; `ROLE_ASSISTANT` switched to `com.google.android.googlequicksearchbox/com.google.android.voiceinteraction.GsaVoiceInteractionService`; BlueLM intact; zero global Doze disable).

### Honestly Untested / Pending On-Device Physical & Interactive Verification

- USB/wireless-unplugged 3–5 min lock-screen 2FA prompt delivery latency.
- Reboot persistence of `deviceidle` / standby / `ROLE_ASSISTANT` across OriginOS boot.
- Physical Power-button hold behavior (`OriginOS -> Shortcuts & accessibility -> Press and hold the power button` GUI toggle).
- Interactive UI feature walkthrough (`T3 Code` paired to PC server: mic dictation, Floating Bubble + Direct Reply, Task Manager, Keepalive/Resume, Model Selector, Image Markup, About -> APK Updater against `v2.5.0`).

---

## 5. Phase 6 Resource Cleanup & Preserved Assets

- **Reclaimed Disk Space (Verified Before/After `Get-PSDrive`):**
  - Drive `E:` Free Space: `80,493,871,104` B -> `86,853,582,848` B (**`6,359,711,744` bytes / `5.92 GiB` reclaimed**).
  - Drive `C:` Free Space: `31,615,553,536` B -> `31,619,444,736` B (**`3,891,200` bytes delta**; `C:\Users\ruhan\.t3` completely untouched).
- **Removed Verified Merged Worktrees & Disposable Temporary Dirs:**
  - Merged peer worktrees (`dirty=0`, verified ancestors on `origin`): `E:\dev\t3code-smoothness`, `E:\dev\t3code-native-ui`, `E:\dev\t3code-ui-taskmgr`, `E:\dev\t3code-ui-model`, `E:\dev\t3code-ui-runtime`, `E:\dev\t3code-ui-image` (+ `git worktree prune`).
  - Disposable build/download caches: `E:\dev\t3code-smoothness-browser`, `E:\Android\downloads`, `E:\dev\t3-native-ui-swarm-spec`, `E:\Android\gradle\{a,c,.tmp}`, `E:\dev\t3code-final\apps\mobile\android\app\build`, `E:\dev\t3code-final\apps\mobile\android\.gradle`.
- **Protected & Intact:** `E:\dev\t3code` (`.git` + `.pnpm` root), `E:\dev\t3code-final` (including `release\T3-Code-0.1.15-x64.exe` + `.blockmap` + `T3-Code-2.5.0-build847-arm64-v8a-release.apk` + `.sha256` and `apps\server\dist` + `apps\web\dist` + `apps\desktop\dist-electron`), `E:\Android\Sdk`, `E:\Android\gradle\caches`, `E:\Android\keystore\t3code-release.jks`, `E:\Tools\gh\bin\gh.exe`, and `C:\Users\ruhan\.t3`.
