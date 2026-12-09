# Vivo OriginOS 6 Optimization & Phase 4–5 Device Verification (`vivo V2527A`)

- **Branch / Commit Baseline:** `feat/final-integration` (`739fa351f999f80746e5066aa0609c281de61ee2` prior to adding this doc; APK built from `d9537f223635b2f106c09d48c0947b06e0a4e87b`)
- **APK Verified on Device:** `T3-Code-2.5.0-build847-arm64-v8a-release.apk` (`109,670,313` B, `com.t3tools.t3code`, `versionCode=847`, `versionName=2.5.0`)
- **GitHub Release:** `https://github.com/ruhaniamy4-sudo/t3code/releases/tag/v2.5.0`

---

## 1. Device & Firmware Baseline (Observed Read-Only Before Tuning)

- **Model / Device:** `vivo V2527A` (`PD2527`), Serial `10AFBT1AJ30026H`
- **OS / Build:** Android `16` / `OriginOS 6` (`PD2527B_A_16.0.19.14.W10`)
- **ADB Transport Used:** Wireless ADB `10.75.122.239:5555` (`adb tcpip 5555`, `transport_id:2`, after USB handshake drops)
- **Prior T3 Code Package on Phone:** `com.t3tools.t3code` `versionCode=846` (`versionName=2.5.0`), standby bucket `5`, `user` whitelist, `SYSTEM_ALERT_WINDOW: allow`, `WAKE_LOCK: allow`
- **Fresh Build 847 Install Baseline (Immediately After Clean Replace):**
  - Standby bucket: `10` (`ACTIVE`), not yet re-added to `deviceidle whitelist`
  - `dumpsys activity services com.t3tools.t3code`: `(nothing)` prior to launch
- **Android DeviceIdle Parameters (`dumpsys deviceidle`):**
  - `light_after_inactive_to=+4m0s0ms`, `idle_after_inactive_to=+15s0ms`, `idle_to=+1h0m0s0ms`, `max_idle_to=+6h0m0s0ms`, `wait_for_unlock=true`
- **OriginOS Sleep / Power / Jovi Settings Snapshot:**
  - `system.pem_in_sleepmode=0`, `secure.pem_in_sleepmode=0`
  - `system.power_save_type=1`, `secure.power_save_type=1`
  - `system.power_sleep_mode_enabled=1`, `system.power_save_auto_night=1`
  - `system.jovi_longpress_key_function=voice`, `system.jovi_key_function=vision`, `system.jovi_double_click_key_function=vision`
  - `system.vivo_jovi_power_wakeup_switch=1`, `system.vivo_jovi_backer_wakeup_forbid=1`, `global.power_button_long_press=1`

---

## 2. Verified `VoiceInteractionService` & Assistant Capability Matrix

Queried directly via `cmd package query-services -a android.service.voice.VoiceInteractionService` and `cmd package query-services -a android.speech.RecognitionService`:

| App                        | Package                                   | Version                           | `VoiceInteractionService`                                            | `RecognitionService`                             | Notes                                                                      |
| -------------------------- | ----------------------------------------- | --------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------- |
| Google App (Gemini host)   | `com.google.android.googlequicksearchbox` | `17.80.14.ve.arm64` (`301844502`) | `com.google.android.voiceinteraction.GsaVoiceInteractionService`     | `GoogleRecognitionService` (manifest)            | Selected for `ROLE_ASSISTANT` per user preference (Gemini)                 |
| Gemini standalone          | `com.google.android.apps.bard`            | `1.0.1029085851` (`361`)          | None                                                                 | None                                             | Routes voice interaction through `com.google.android.googlequicksearchbox` |
| ChatGPT                    | `com.openai.chatgpt`                      | `1.2026.335` (`2633521`)          | `com.openai.feature.assistant.impl.AssistantVoiceInteractionService` | None                                             | Valid `ROLE_ASSISTANT` candidate                                           |
| Claude                     | `com.anthropic.claude`                    | `26120513`                        | `com.anthropic.claude.bell.assist.ClaudeVoiceInteractionService`     | `ClaudeRecognitionService` (`BIND_TEXT_SERVICE`) | Valid `ROLE_ASSISTANT` candidate                                           |
| Muse                       | `com.facebook.aura`                       | `1062301896`                      | `com.facebook.aura.assist.HatchVoiceInteractionService`              | `HatchRecognitionService`                        | Valid `ROLE_ASSISTANT` candidate                                           |
| BlueLM Copilot             | `com.vivo.ai.copilot`                     | `6.10.0.1` (`6100001`)            | `CopilotVoiceInteractionService`                                     | `CopilotRecognitionService`                      | Vivo system assistant; left enabled                                        |
| AndCode (previous default) | `com.yugahashimoto.andcode`               | `1.2.31` (`70`)                   | `AndCodeVoiceInteractionService`                                     | `AndCodeRecognitionService`                      | Baseline holder before switch                                              |

### Assistant State Before vs After

- **Before:**
  - `cmd role get-role-holders android.app.role.ASSISTANT` = `com.yugahashimoto.andcode`
  - `secure.assistant` = `com.yugahashimoto.andcode/.feature.assistant.AndCodeVoiceInteractionService`
  - `secure.voice_interaction_service` = `com.yugahashimoto.andcode/.feature.assistant.AndCodeVoiceInteractionService`
  - `secure.voice_recognition_service` = `com.vivo.ai.copilot/.framework.wakeup.CopilotRecognitionService`
- **After (Verified Live via `dumpsys voiceinteraction`):**
  - `cmd role get-role-holders android.app.role.ASSISTANT` = `com.google.android.googlequicksearchbox`
  - `secure.assistant` = `com.google.android.googlequicksearchbox/com.google.android.voiceinteraction.GsaVoiceInteractionService`
  - `secure.voice_interaction_service` = `com.google.android.googlequicksearchbox/com.google.android.voiceinteraction.GsaVoiceInteractionService`
  - `dumpsys voiceinteraction`: `mEnableService: true`, `mTemporarilyDisabled: false`, `mComponent=com.google.android.googlequicksearchbox/com.google.android.voiceinteraction.GsaVoiceInteractionService`, `Session service=com.google.android.apps.gsa.nga.engine.viss.NgaVoiceInteractionSessionService`
  - `secure.voice_recognition_service` preserved as `com.vivo.ai.copilot/.framework.wakeup.CopilotRecognitionService`; BlueLM packages (`com.vivo.ai.copilot`, `com.vivo.ai.copilot.shortcut.component`, `com.vivo.assistant`) remain enabled.
- **OriginOS Power Button Behavior Note:** Vivo intercepts hardware power-button long-press via OriginOS Jovi/BlueLM settings (`jovi_longpress_key_function=voice`, `vivo_jovi_power_wakeup_switch=1`, `global.power_button_long_press=1`), which ADB does not override safely without GUI verification. If pressing and holding Power still invokes BlueLM instead of Gemini, adjust OriginOS Settings manually (Section 5).

---

## 3. 2FA & Background Push Audit (Before vs After)

| Package                                           | Before Bucket           | After Bucket | Before `deviceidle whitelist`      | After `deviceidle whitelist`                        | Notable `appops` Before -> After                                                                                                                          |
| ------------------------------------------------- | ----------------------- | ------------ | ---------------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `com.t3tools.t3code` (fresh `847`)                | `10`                    | `5`          | Absent (fresh install)             | `user,com.t3tools.t3code,10501`                     | `RUN_IN_BACKGROUND`, `RUN_ANY_IN_BACKGROUND`, `START_FOREGROUND`, `WAKE_LOCK`: `Default mode: allow` -> `allow`                                           |
| `com.google.android.apps.authenticator2` (`v7.2`) | **`40` (`RESTRICTED`)** | **`5`**      | **Absent**                         | `user,com.google.android.apps.authenticator2,10480` | `RUN_IN_BACKGROUND`/`RUN_ANY_IN_BACKGROUND`: `Default mode: allow` -> `allow`; `POST_NOTIFICATION`: `Uid mode: ignore` -> `Uid mode: ignore`, pkg `allow` |
| `com.google.android.gms`                          | `5`                     | `5`          | `system-excidle`, `system`, `user` | `system-excidle`, `system`, `user`                  | `RUN_IN_BACKGROUND`/`RUN_ANY_IN_BACKGROUND`: `Default mode: allow` -> `allow`                                                                             |
| `com.google.android.gsf`                          | `5`                     | `5`          | `user`                             | `user,com.google.android.gsf,10215`                 | `RUN_IN_BACKGROUND`/`RUN_ANY_IN_BACKGROUND`: `Default mode: allow` -> `allow`; `POST_NOTIFICATION`: `Uid mode: ignore` -> `Uid mode: ignore`, pkg `allow` |

Key baseline root causes identified for delayed 2FA prompts:

1. `com.google.android.apps.authenticator2` (`v7.2`) was throttled in Android App Standby bucket **`40` (`RESTRICTED`)** and excluded from `deviceidle whitelist`.
2. Both `com.google.android.apps.authenticator2` and `com.google.android.gsf` still report `Uid mode: POST_NOTIFICATION: ignore` in `cmd appops get` (OriginOS/OS-level notification toggle for Authenticator should be verified in Settings UI if prompt banners are still suppressed).
3. OriginOS `power_sleep_mode_enabled=1` and `power_save_auto_night=1` remain active; per-app OriginOS background power UI settings ("High background power consumption" + "Auto-start") cannot be guaranteed via ADB alone.

---

## 4. Applied Reversible Commands & Exact Rollback Script

**Applied Changes (Zero global Doze disable, zero system package uninstall):**

```powershell
$adb = "E:\Android\Sdk\platform-tools\adb.exe"
$serial = "10.75.122.239:5555"

& $adb -s $serial shell "dumpsys deviceidle whitelist +com.t3tools.t3code"
& $adb -s $serial shell "cmd appops set com.t3tools.t3code RUN_IN_BACKGROUND allow"
& $adb -s $serial shell "cmd appops set com.t3tools.t3code RUN_ANY_IN_BACKGROUND allow"
& $adb -s $serial shell "cmd appops set com.t3tools.t3code START_FOREGROUND allow"
& $adb -s $serial shell "cmd appops set com.t3tools.t3code WAKE_LOCK allow"
& $adb -s $serial shell "am set-standby-bucket com.t3tools.t3code active"

& $adb -s $serial shell "dumpsys deviceidle whitelist +com.google.android.apps.authenticator2"
& $adb -s $serial shell "cmd appops set com.google.android.apps.authenticator2 RUN_IN_BACKGROUND allow"
& $adb -s $serial shell "cmd appops set com.google.android.apps.authenticator2 RUN_ANY_IN_BACKGROUND allow"
& $adb -s $serial shell "cmd appops set com.google.android.apps.authenticator2 POST_NOTIFICATION allow"
& $adb -s $serial shell "am set-standby-bucket com.google.android.apps.authenticator2 active"

& $adb -s $serial shell "dumpsys deviceidle whitelist +com.google.android.gms"
& $adb -s $serial shell "cmd appops set com.google.android.gms RUN_IN_BACKGROUND allow"
& $adb -s $serial shell "cmd appops set com.google.android.gms RUN_ANY_IN_BACKGROUND allow"
& $adb -s $serial shell "am set-standby-bucket com.google.android.gms active"

& $adb -s $serial shell "dumpsys deviceidle whitelist +com.google.android.gsf"
& $adb -s $serial shell "cmd appops set com.google.android.gsf RUN_IN_BACKGROUND allow"
& $adb -s $serial shell "cmd appops set com.google.android.gsf RUN_ANY_IN_BACKGROUND allow"
& $adb -s $serial shell "cmd appops set com.google.android.gsf POST_NOTIFICATION allow"
& $adb -s $serial shell "am set-standby-bucket com.google.android.gsf active"

& $adb -s $serial shell "cmd role add-role-holder android.app.role.ASSISTANT com.google.android.googlequicksearchbox"
& $adb -s $serial shell "settings put secure assistant com.google.android.googlequicksearchbox/com.google.android.voiceinteraction.GsaVoiceInteractionService"
& $adb -s $serial shell "settings put secure voice_interaction_service com.google.android.googlequicksearchbox/com.google.android.voiceinteraction.GsaVoiceInteractionService"
```

**Exact Rollback Script (Restores Pre-Tuning State Cleanly):**

```powershell
$adb = "E:\Android\Sdk\platform-tools\adb.exe"
$serial = "10.75.122.239:5555"

# Keep com.google.android.gms, com.google.android.gsf, and com.t3tools.t3code in whitelist
# if you want pre-existing v846 baseline; remove authenticator2 which was NOT in baseline whitelist:
& $adb -s $serial shell "dumpsys deviceidle whitelist -com.google.android.apps.authenticator2"
& $adb -s $serial shell "am set-standby-bucket com.google.android.apps.authenticator2 restricted"

foreach ($pkg in @(
  "com.t3tools.t3code",
  "com.google.android.apps.authenticator2",
  "com.google.android.gms",
  "com.google.android.gsf"
)) {
  & $adb -s $serial shell "cmd appops set $pkg RUN_IN_BACKGROUND default"
  & $adb -s $serial shell "cmd appops set $pkg RUN_ANY_IN_BACKGROUND default"
  & $adb -s $serial shell "cmd appops set $pkg START_FOREGROUND default"
  & $adb -s $serial shell "cmd appops set $pkg WAKE_LOCK default"
  & $adb -s $serial shell "cmd appops set $pkg POST_NOTIFICATION default"
}

# Restore baseline ROLE_ASSISTANT holder (AndCode):
& $adb -s $serial shell "cmd role add-role-holder android.app.role.ASSISTANT com.yugahashimoto.andcode"
& $adb -s $serial shell "settings put secure assistant com.yugahashimoto.andcode/.feature.assistant.AndCodeVoiceInteractionService"
& $adb -s $serial shell "settings put secure voice_interaction_service com.yugahashimoto.andcode/.feature.assistant.AndCodeVoiceInteractionService"
```

---

## 5. Required OriginOS 6 GUI Toggles (Verify on Phone)

ADB exemptions improve AOSP App Standby and Doze scheduling, while OriginOS 6 also enforces UI-gated controls in Settings:

1. **Background Power Consumption:** `Settings -> Battery -> Background power consumption management` -> set **High background power consumption** for **T3 Code**, **Google Play Services**, and **Google Authenticator** (or **GMS / Authenticator**).
2. **Auto-Start & Associated Startup:** `Settings -> Apps -> App management -> Special app access` (or App info -> Permissions) -> enable **Auto-start** and **Associated startup** for **T3 Code** and **Google Authenticator**.
3. **Authenticator Notifications:** `Settings -> Apps -> Google Authenticator -> Notifications` -> verify **Allow notifications**, **Lock screen notifications**, and **Floating notifications** are enabled (addresses `Uid mode: POST_NOTIFICATION: ignore`).
4. **Power-Button Long Press -> Digital Assistant:**
   - `Settings -> Apps -> Default apps -> Digital assistant app` -> confirm **Google** (`Gemini` mode selected inside Google App).
   - `Settings -> Shortcuts & accessibility -> Press and hold the power button` -> switch from BlueLM/Jovi wake to **Wake digital assistant** (or Power menu + Assistant gesture).
5. **T3 Code App Runtime Permissions:** Inside **T3 Code**, grant **Notifications**, **Microphone** (`RECORD_AUDIO`), **Display over other apps** (`SYSTEM_ALERT_WINDOW` for Floating Bubble), and **Install unknown apps** (`REQUEST_INSTALL_PACKAGES` for in-app APK updater) when prompted.

---

## 6. Verification Status (Observed vs Pending User Testing)

### Verified via ADB & Isolated Server Health Check

- Clean uninstall (`v846`) -> fresh install (`v847`) -> in-place `-r -d` signature preservation (`Success`, zero `INSTALL_FAILED_UPDATE_INCOMPATIBLE`).
- Installed package `com.t3tools.t3code`: `versionCode=847`, `versionName=2.5.0`, signing cert SHA-256 `FB:C3:86:5D:A5:15:10:D4:A0:05:A8:0D:EF:C7:12:8C:0D:9A:DD:5F:FF:C7:1B:53:26:41:EC:77:60:44:B7:EC`.
- Cold launch `com.t3tools.t3code/.MainActivity` verified live (`PID:24258`, `topResumedActivity`, `logcat` `Running "main"` with zero `AndroidRuntime:E` crashes).
- Isolated PC test server (`apps/server/dist/bin.mjs serve --host 0.0.0.0 --port 3873 --base-dir .tmp-t3-home --no-browser`): HTTP `200` (`23,678` B) on both `http://127.0.0.1:3873/` and `http://10.75.122.129:3873/`, plus `adb -s 10.75.122.239:5555 reverse tcp:3873 tcp:3873` verified (`host-24 tcp:3873 tcp:3873`), then server & `.tmp-t3-home` cleanly stopped/removed.

### Pending On-Device Physical / Interactive Verification (Not Yet Tested)

- **USB-Disconnected Lock-Screen 2FA Latency Test:** Unplugging USB (and disabling wireless charging/ADB if wake-holding), locking screen for 3–5+ minutes untouched on cellular/Wi-Fi, and verifying real Google/GitHub 2FA prompts arrive promptly.
- **Reboot Persistence:** Rebooting the Vivo phone and confirming `deviceidle whitelist`, standby buckets, and `ROLE_ASSISTANT` remain preserved across OriginOS startup.
- **Hardware Power-Button Long Press:** Testing physical Power button hold on-device to verify Gemini launches instead of BlueLM.
- **Interactive UI Walkthrough (`T3 Code` + Live Desktop/Server Pairing):** Pairing phone to PC server, testing microphone voice dictation (`Auto`/`Banglish`/`Bengali`/`English`), Floating Task Manager, Floating System Bubble + notification Direct Reply, background keepalive + instant resume, 4-step Model Selector, Image Markup, and About -> APK Updater check against GitHub Release `v2.5.0`.
