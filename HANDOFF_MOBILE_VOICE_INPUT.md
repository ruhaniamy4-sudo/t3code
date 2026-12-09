# T3 Code Mobile Voice Input — Swarm Integration Handoff

Updated (UTC): 2026-12-09 00:38
Agent/model: Antigravity, Gemini 4 Neon
Repository: https://github.com/ruhaniamy4-sudo/t3code
Branch: `feat/mobile-voice-input`
Base branch / SHA: `feat/mobile-render-cache` (`4f8d7f72ea67272474ae0a0b4d008200cc38b860`)
Working tree: `E:\dev\t3code` (clean after final commit and push; `main`, `E:\dev\t3code-smoothness`, and `~/.t3/userdata` untouched)

## Start here (Swarm integration lead)

1. Branch `feat/mobile-voice-input` is complete and pushed to `origin/feat/mobile-voice-input` for final multi-branch integration by the designated Antigravity Swarm lead agent.
2. Do **not** duplicate or re-implement mobile voice input. Merge this branch alongside the sibling feature branches (`feat/artifacts-panel`, `feat/mobile-render-cache`, `feat/smoothness-recovery`) and run one consolidated build plus coordinated testing across PC, web, and Android via ADB.
3. No APK was produced, and no app installation, production modification, or ADB device test was performed on this branch (an initial `arm64-v8a` prebuild timed out during Maven dependency resolution; see below); full native build and device verification are deferred to the consolidated Swarm pass.

## Commit inventory

| Commit SHA                                 | Summary                                                                                 | Scope                                                                                                                                                                             |
| ------------------------------------------ | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `09f438655ba31cc58be859b8d9a6562d48fbc5cb` | `feat(mobile,mobile-nitro): add Bengali, English, and Banglish native voice input`      | Core voice input language selection, Android/iOS native speech recognizers, composer mic integration, streaming interim preview, settings, i18n, tests, and user docs (63 files). |
| `8660bfe628769fa54863da323bb914efedfb7a65` | `fix(mobile,client-runtime): harden Android microphone availability and streaming stop` | Microphone visibility & Android speech reliability fixes across 5 files (listed below).                                                                                           |
| Subsequent commit (`HEAD`)                 | `docs: add mobile voice input Swarm integration handoff`                                | Adds this `HANDOFF_MOBILE_VOICE_INPUT.md` file without colliding with `HANDOFF.md` on `feat/smoothness-recovery`.                                                                 |

### Details of microphone visibility & reliability fixes (`8660bfe62`)

- `apps/mobile/modules/t3-voice-transcription/android/src/main/java/expo/modules/t3voicetranscription/T3VoiceTranscriptionModule.kt`: Wraps the Android 12+ ML Kit availability probe in `runCatching` (preserving `CancellationException`) and catches ML Kit prepare errors so devices/emulators without GenAI/AICore still fall through to native Android `SpeechRecognizer` instead of failing availability and hiding the microphone button.
- `apps/mobile/modules/t3-voice-transcription/android/src/main/java/expo/modules/t3voicetranscription/PlatformVoiceRecognizer.kt`: Splits `isOnlineSpeechRecognitionAvailable` from `isPlatformSpeechRecognitionAvailable(context, candidates)` so offline API 33+ availability checks candidate locales accurately; adds `ERROR_RECOGNIZER_BUSY` retry (up to 3 retries at 350ms delay); automatically downgrades on-device/multilingual sessions to online single-locale recognition on error codes `12`, `13`, or on-device `ERROR_CLIENT`.
- `apps/mobile/src/features/voice-input/VoiceInputProvider.tsx`: Re-probes `getLocalVoiceTranscriber` and updates `localVoiceTranscriberAtom` whenever `voiceInputLanguageAtom` changes (keeping microphone button visibility synchronized with the chosen language); skips `activateAudioSession` on Android when using the `"platform"` engine so `SpeechRecognizer` owns audio routing without conflict.
- `packages/client-runtime/src/voice-input/controller.ts` & `controller.test.ts`: Fixes `handleRecorderStatus` (`!status.url && !this.transcription?.streaming`) so streaming sessions that hit the 5-minute limit without an audio file URL commit their accumulated transcript instead of interrupting, with unit test coverage.

## Scope & conflict boundaries

Verified against `feat/smoothness-recovery` (`1db3aced77c6c4048867a0cbc54be3345647067b`) from shared base `4f8d7f72ea67272474ae0a0b4d008200cc38b860`:

- **File overlap with `feat/smoothness-recovery`**: **0 overlapping files** (63 feature files on `feat/mobile-voice-input` vs. 21 files on `feat/smoothness-recovery`; this handoff file is named `HANDOFF_MOBILE_VOICE_INPUT.md` specifically to avoid an add/add conflict with `HANDOFF.md`).
- **Preserved untouched areas**: timeline, Markdown renderer, sidebar, Artifact panel, and mobile render cache (`ThreadFeed.tsx`, `htmlRenderOfflineCache.ts`) were not modified.
- **Changed areas**:
  - `packages/client-runtime/src/voice-input/` — language presets (`auto`, `banglish`, `bn-BD`, `bn-IN`, `en-US`, `en-IN`), controller streaming/interim state, cursor insertion, and tests.
  - `apps/mobile/modules/t3-voice-transcription/` — native Android (`PlatformVoiceRecognizer.kt`, `T3VoiceTranscriptionModule.kt`, `GoogleVoiceTranscriber.kt`, `LiveVoiceRecorder.kt`, `AndroidManifest.xml`, `GoogleVoiceTranscriberTest.kt`) and iOS (`T3VoiceTranscriptionModule.swift`, `T3VoiceTranscription.podspec`).
  - `apps/mobile/src/` — `VoiceInputProvider.tsx`, `ComposerDictationControl.tsx`, `ThreadComposer.tsx`, `IssueCommentComposer.tsx`, `SettingsVoiceRouteScreen.tsx`, native voice wrappers, preferences, and 11 locale translation JSON files.
  - `apps/mobile-nitro/` — `HybridT3Voice.kt`, `HybridT3Voice.swift`, `Composer.tsx`, `VoiceScreens.tsx`, `dictation.ts`, `voiceSession.ts`, `voice.ts`, `preferences.logic.ts` (+ test).
  - `apps/web/src/i18n/translations/*.json` — 13 shared voice-input translation keys only (required by `scripts/i18n-check.ts` for shared `packages/client-runtime` strings); no web UI or renderer code changed.
  - `docs/user/voice-input.md` — user documentation and mobile platform limitations.

## Verification ledger

### Verified on latest code commit (`8660bfe62`)

| Check                                                                                     | Result | Notes                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vp test run` (6 voice test files across `@t3tools/client-runtime` and `@t3tools/mobile`) | PASS   | 6/6 files, 48/48 tests passed (`language.test.ts`, `controller.test.ts`, `voiceTranscription.android.test.ts`, `voiceTranscription.ios.test.ts`, `voiceInputSession.test.ts`, `voiceDestination.test.ts`) |
| `vp run --filter @t3tools/client-runtime --filter @t3tools/mobile typecheck`              | PASS   | 2/2 packages passed (`effect-tsgo tsrs --noEmit`, exit 0)                                                                                                                                                 |
| `vp test run apps/mobile/src/reactCompilerCoverage.test.ts -t "VoiceInputProvider"`       | PASS   | `VoiceInputProvider.tsx` compiles under React Compiler (all 13 changed mobile files also verified on `09f438655`)                                                                                         |
| `vp lint --report-unused-disable-directives` (changed TS/TSX files)                       | PASS   | 0 warnings, 0 errors (206 rules) + pre-commit hook clean                                                                                                                                                  |
| `vp fmt --check` (changed TS/TSX files)                                                   | PASS   | Formatted cleanly + pre-commit hook clean                                                                                                                                                                 |
| Kotlin line-length check (`PlatformVoiceRecognizer.kt`, `T3VoiceTranscriptionModule.kt`)  | PASS   | 0 lines over 120 characters (`apps/mobile/detekt.yml`)                                                                                                                                                    |

### Verified on base implementation commit (`09f438655`)

- Full voice test suite across `@t3tools/client-runtime`, `@t3tools/mobile`, and `@t3tools/mobile-nitro`: 9/9 test files, 55/55 tests passed.
- `node scripts/i18n-check.ts`: passed across all web and mobile locales.
- React Compiler coverage: passed on all 13 changed mobile files.

### Pending consolidated Swarm build & device verification (not yet run)

- **Initial `arm64-v8a` Gradle pre-build status (`task-335`, cancelled/stopped after failure):**
  - `vp exec node scripts/mobile-native-client.ts ensure android --prepare --abi arm64-v8a` succeeded through `expo prebuild --clean --platform android`, Gradle `9.4.1` setup, Expo autolinking (including `t3-voice-transcription`), and project configuration.
  - `gradlew.bat app:assembleDebug -PreactNativeArchitectures=arm64-v8a` then exited with `BUILD FAILED in 15m 8s` (`36 actionable tasks: 36 executed`) due solely to transient Maven dependency download timeouts (`Read timed out` on `gif-3.0.5.pom` plus 36 identical failures).
  - **No Kotlin/C++ compilation errors occurred** — Gradle halted during dependency resolution before compiling `t3-voice-transcription`, and no `app-debug.apk` was produced.
- **Preserved Windows toolchain & caches ready for the Swarm lead:**
  - JDK `17.0.21.1` (`JAVA_HOME`), `vp` `1.9.0` (`Node v26.14.0`, `pnpm v12.26.0`), `E:\Android\Sdk` (`platforms/android-37.0`, `build-tools/37.0.0`, `ndk/27.1.12297006`, `cmake/3.22.1`, `platform-tools` `adb` `37.0.3`, `cmdline-tools/latest`, accepted licenses), and `E:\Android\gradle` (`GRADLE_USER_HOME` caches preserved).
- Native Android/iOS build (`expo prebuild` / Gradle / Xcode / APK packaging) — required because native Kotlin/Swift modules, Android `RecognitionService` manifest `<queries>`, and iOS `NSSpeechRecognitionUsageDescription` were updated.
- Coordinated Android ADB, iOS simulator/device, and desktop/web verification after Swarm branch integration.

## Platform limitations

- **Android**: Prefers on-device recognition (ML Kit GenAI on Android 12+ or Android 13+ on-device `SpeechRecognizer` when the language pack is installed) and falls back to Android's built-in free Google Speech Services when an offline pack is unavailable. Automatic **Banglish (বাংলা + English)** code-switching uses Android 14+ (API 34+) `EXTRA_ENABLE_LANGUAGE_SWITCH`; Android 13 and earlier use single-locale recognition (`bn-BD` / `en-IN`). Offline Bengali requires downloading the Bengali pack in Android Speech Services settings; otherwise online free platform speech recognition requires internet connectivity.
- **iOS**: Prefers Apple's on-device `SpeechTranscriber` on iOS 26+ when available and falls back to `SFSpeechRecognizer` on iOS 18+. Native Bengali availability varies by iOS version/device; when unavailable, Banglish falls back to `en-IN` / `en-US` or free local Whisper on a paired T3 Code environment.
- **No paid APIs / subscriptions**: All mobile dictation modes rely strictly on native device speech recognition or an existing paired local environment.

## Swarm integration checklist

1. Integrate `feat/artifacts-panel`, `feat/mobile-render-cache`, `feat/smoothness-recovery`, and `feat/mobile-voice-input` onto the integration branch (verify `HANDOFF.md` and `HANDOFF_MOBILE_VOICE_INPUT.md` merge cleanly with 0 conflicts).
2. Re-run `node scripts/i18n-check.ts`, targeted typechecks (`@t3tools/client-runtime`, `@t3tools/mobile`, `@t3tools/web`), and unit/browser test suites on the merged integration branch.
3. Run one consolidated native rebuild (`expo prebuild` / Android APK build) so the updated `T3VoiceTranscription` native module and manifest permissions are compiled into the binary.
4. Execute coordinated testing across PC, web, and Android via ADB:
   - Verify the microphone button renders reliably in `ThreadComposer` and `IssueCommentComposer` across Auto, Banglish, Bengali, and English settings.
   - Verify tap/hold recording feedback, live interim preview, cancel/discard, error recovery (permission denied, offline fallback), and combining typed text with cursor-inserted dictation before sending.
   - Verify existing features remain intact (Artifact panel, mobile offline HTML render cache, timeline/Markdown smoothness).
