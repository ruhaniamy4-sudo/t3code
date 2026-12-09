# Voice input

Dictate into the composer, citation comments, diff/file annotations, PR comments, and desktop browser annotations. Transcripts land in your draft for review—nothing is sent to an agent until you submit.

## Choose where audio goes

- **Web and desktop**: Nothing is recorded or sent until you choose a destination in **Settings → Voice → Transcribe with**:
  - **On this Mac (Apple Speech)** (macOS 26+ desktop): Transcribes locally on your Mac (silence filtering and filler removal unavailable; dictionary applies only with cleanup enabled).
  - **A connected environment**: Sends audio over your authenticated connection to transcribe locally on that host and discards the audio. Never silently fails over to another host.
  - **Cloud providers (OpenAI, Grok Voice Transcribe, OpenRouter, ElevenLabs)**: Configure an API key (or [secret reference](./secrets.md)) on an environment to forward recordings to that provider. For OpenRouter you can choose **Sign in with OpenRouter** instead of pasting a key. Dictation starts on a default OpenRouter model; each user can pick another from its live STT catalog in **Settings → Voice**, and T3 Code requests zero data retention.
- **Mobile (iOS and Android)**: Transcribes on-device first, then falls back to built-in native speech recognition when needed (no paid APIs or subscriptions required). Choose a dictation language—**Auto (Device language)**, **Banglish (বাংলা + English)**, **বাংলা (Bangladesh / India)**, or **English (US / India)**—in **Settings → Voice** or by long-pressing the microphone button in the composer. Live interim text previews appear as you speak, and finished transcripts insert at your cursor so you can edit or combine typed and spoken text before sending. To transcribe on a paired environment or cloud provider instead, configure **Settings → Voice → Transcribe on**. Keep T3 Code open while dictating on Android.

### Mobile platform limitations

- **Android**: Prefers on-device recognition (ML Kit GenAI on Android 12+ or Android 13+ on-device `SpeechRecognizer` when the language pack is installed) and falls back to Android's built-in Google Speech Services when an offline pack isn't installed for Bengali or mixed Banglish. Mixed **Banglish (বাংলা + English)** automatic language switching uses Android 14+ (API 34+) `EXTRA_ENABLE_LANGUAGE_SWITCH`; Android 13 and earlier use single-locale free-form recognition (`bn-BD` still recognizes many common English technical terms, and `en-IN` works well for romanized Banglish). Offline Bengali requires downloading the Bengali pack in Android Speech Services settings; otherwise Android's free platform speech service requires an internet connection.
- **iOS**: Prefers Apple's on-device `SpeechTranscriber` on iOS 26+ when supported for the selected language, and falls back to `SFSpeechRecognizer` on iOS 18+ (using on-device recognition whenever the device supports it). Apple's native iOS speech models do not ship Bengali (`bn-BD` / `bn-IN`) on all iOS versions; on devices without native Bengali support, Banglish falls back to English (`en-IN` / `en-US`) or you can route dictation for free to a local Whisper model on a paired T3 Code environment in **Settings → Voice**.
- **Native builds**: Native Android/iOS speech module and permission updates (`RecognitionService` query on Android, `NSSpeechRecognitionUsageDescription` on iOS) require rebuilding the native mobile binary (`expo prebuild` / EAS build) rather than an OTA-only JS update.

## Set up a local transcription model

In **Settings → Voice → Transcription**, filter by language, download a model, and select **Use model** (reuses matching files from Handy or the Hugging Face cache, or link an existing file via **Use existing**—Core ML/ONNX/MLX builds aren't supported).

- **Advanced**: Configure GPU/CPU (**Auto** falls back to CPU once on GPU error), idle unload timeout, and **Streaming transcription** (disable if live preview lags).
- **Unload now** in **Advanced** frees the loaded model from memory while the engine is idle. The model stays downloaded and selected and loads again when you next transcribe.

## Dictate and shortcuts

- Press the microphone button or `mod+shift+d` to start/stop (`Esc` discards; max recording length: **5 minutes**).
- Configure tap vs. hold behavior in **Settings → Voice → Dictation shortcut** (**Auto**, **Hold**, or **Toggle**), or remap the chord in [Keybindings](./keybindings.md).
- Pressing **Send** (or Save/Comment/Submit) while recording finishes transcription and submits automatically.

## Improve recognition and cleanup

- **Language & translation**: Pick a language or **Auto** (plus **Translate to English** where supported).
- **Personal & project dictionaries**: Add custom terms and common misspelling aliases in **Settings → Voice** (device-level) or scoped to a project/environment (up to 100 combined entries; project entries take priority).
- **Silence filtering & filler removal**: Skip silence (on by default) and strip hesitation words.
- **Transcript cleanup** (off by default): Sends the finished transcript and surrounding draft text (never audio) to your [text generation model](./text-generation.md) (or a dedicated **Cleanup model**) to fix punctuation, numbers, and spoken self-corrections (optionally using a custom **Correction cue** like "scratch that"). Press **Skip** during cleanup to insert raw text.

## Microphones and testing

- **Microphone priority**: Rank built-in, wired, Bluetooth, and CarPlay (iOS) devices in **Settings → Voice**—T3 Code uses the first connected device in the list.
- **Test**: Use **Test microphone** (local 10-second loopback, no transcription) to verify input, and **Test model** to preview raw transcription without cleanup.
- Browser recording requires **HTTPS** or `localhost`—for plain-HTTP remote servers, use the desktop app.
