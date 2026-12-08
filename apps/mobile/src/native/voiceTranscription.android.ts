import { requireOptionalNativeModule } from "expo";
import type { RecorderState, RecordingStatus } from "expo-audio";
import { msg, type Msg } from "gt-react-native";
import { Platform } from "react-native";
import type { NativeVoiceRecorder } from "../features/voice-input/lazyVoiceRecorder";
import { m } from "../i18n/messages";

import {
  DEFAULT_VOICE_INPUT_LANGUAGE,
  VoiceTranscriptionError,
  resolveNativeSpeechRequest,
  throwIfVoiceTranscriptionAborted,
  type VoiceInputLanguage,
  type VoiceTranscriber,
} from "@t3tools/client-runtime/voice-input";
import type { LocalVoiceTranscriberOptions } from "./voiceTranscription";

type AndroidSpeechEngine = "mlkit" | "android-on-device" | "android-platform";

type PreparedGoogleTranscription = {
  readonly engine?: AndroidSpeechEngine;
  readonly locale: string;
  readonly mode: number;
  readonly allowedSwitchLocales?: ReadonlyArray<string>;
};

type PartialTranscriptEvent = {
  readonly id?: number;
  readonly text?: string;
};

type NativeSubscription = { remove(): void };

export interface PlatformNativeVoiceRecorder extends NativeVoiceRecorder<
  RecordingStatus,
  RecorderState
> {
  configure(locale: string, allowedSwitchLocales: ReadonlyArray<string>, onDevice: boolean): void;
  finishTranscription(): Promise<string>;
  cancel(): void;
}

type GoogleTranscriptionModule = {
  checkAvailability(preferredLocales?: ReadonlyArray<string>): Promise<boolean>;
  prepare(
    id: number,
    preferredLocales?: ReadonlyArray<string>,
    allowedSwitchLocales?: ReadonlyArray<string>,
    multilingual?: boolean,
  ): Promise<PreparedGoogleTranscription>;
  transcribe(id: number, uri: string, locale: string, mode: number): Promise<string>;
  cancel(id: number): Promise<void>;
  addListener?(
    eventName: "partialTranscript",
    listener: (event: PartialTranscriptEvent) => void,
  ): NativeSubscription;
  readonly LiveVoiceRecorder?: new () => NativeVoiceRecorder<RecordingStatus, RecorderState>;
  readonly PlatformVoiceRecorder?: new () => PlatformNativeVoiceRecorder;
  startLive?(id: number, uri: string, locale: string, mode: number): Promise<string>;
};

const native = requireOptionalNativeModule<GoogleTranscriptionModule>("T3VoiceTranscription");

const nativeErrorMessages: Readonly<Record<string, string | Msg>> = {
  unavailable: msg("Voice transcription is not available on this device."),
  "unsupported-locale": msg(
    "This speech language is not available on this device. Try switching language or downloading it in device speech settings.",
  ),
  "permission-denied": msg("Microphone access is required for voice input."),
  storage: msg("Not enough storage for on-device dictation. Free device storage and retry."),
  quota: msg("On-device speech quota reached. Let the device rest or charge it, then retry."),
  "no-speech": msg("No speech was detected. Speak again and retry dictation."),
  busy: msg("Speech recognition is busy. Wait for it to finish, then retry dictation."),
  network: msg(
    "Speech recognition needs an internet connection or an installed offline language pack.",
  ),
  audio: msg("Could not capture audio from the microphone. Retry dictation."),
  "needs-update": msg`Update ${{ platform: "Android" }} and its on-device speech services, then retry dictation.`,
  "download-failed": msg("Speech model download failed. Check your network connection and retry."),
  "audio-overflow": msg(
    "The speech engine could not process the complete recording. No text was added. Retry dictation.",
  ),
  "incomplete-audio": msg(
    "Speech recognition could not process the complete recording. No text was added. Retry dictation.",
  ),
};

type PlatformSpeechConfig = {
  readonly locale: string;
  readonly allowedSwitchLocales: ReadonlyArray<string>;
  readonly onDevice: boolean;
};

let nextOperationId = 0;
let activeLocalEngine: "mlkit" | "platform" = "mlkit";
let pendingPlatformConfig: PlatformSpeechConfig | null = null;
let activePlatformRecorder: PlatformNativeVoiceRecorder | null = null;

function getSystemLocales(): ReadonlyArray<string> {
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale;
    return locale ? [locale] : [];
  } catch {
    return [];
  }
}

export function getActiveLocalVoiceEngine(): "mlkit" | "platform" {
  return activeLocalEngine;
}

export function createLiveVoiceRecorder() {
  return Number(Platform.Version) >= 31 && native?.LiveVoiceRecorder
    ? new native.LiveVoiceRecorder()
    : null;
}

export function createPlatformVoiceRecorder(): NativeVoiceRecorder<
  RecordingStatus,
  RecorderState
> | null {
  if (!native?.PlatformVoiceRecorder) return null;
  const instance = new native.PlatformVoiceRecorder();
  activePlatformRecorder = instance;
  return {
    get uri() {
      return instance.uri;
    },
    prepareToRecordAsync() {
      if (pendingPlatformConfig) {
        instance.configure(
          pendingPlatformConfig.locale,
          [...pendingPlatformConfig.allowedSwitchLocales],
          pendingPlatformConfig.onDevice,
        );
      }
      return instance.prepareToRecordAsync();
    },
    record(options) {
      instance.record(options);
    },
    stop() {
      return instance.stop();
    },
    getStatus() {
      return instance.getStatus();
    },
    addListener(eventName, listener) {
      return instance.addListener(eventName, listener);
    },
    getAvailableInputs() {
      return instance.getAvailableInputs();
    },
    setInput(uid) {
      return instance.setInput(uid);
    },
    cancelInputSelection() {
      instance.cancelInputSelection?.();
    },
    release() {
      if (activePlatformRecorder === instance) activePlatformRecorder = null;
      instance.release();
    },
  };
}

function subscribePartialTranscripts(
  module: GoogleTranscriptionModule,
  onInterimTranscript: ((text: string) => void) | undefined,
  operationId?: number,
): NativeSubscription | null {
  if (!onInterimTranscript || typeof module.addListener !== "function") return null;
  return module.addListener("partialTranscript", (event) => {
    if (operationId !== undefined && event.id !== undefined && event.id !== operationId) return;
    if (typeof event.text === "string") onInterimTranscript(event.text);
  });
}

function mapNativeError(
  error: unknown,
  fallbackCode: "preparation-failed" | "transcription-failed",
): VoiceTranscriptionError {
  const code =
    typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  return new VoiceTranscriptionError({
    code:
      code === "unavailable" || code === "unsupported-locale" || code === "permission-denied"
        ? code
        : fallbackCode,
    message:
      m(typeof code === "string" ? nativeErrorMessages[code] : undefined) ??
      (fallbackCode === "preparation-failed"
        ? m(
            msg`Voice transcription could not prepare this language. Check ${{ service: "Google speech services" }} and try again.`,
          )
        : m(msg("Voice transcription failed."))),
    cause: error,
  });
}

export async function getLocalVoiceTranscriber(
  options?: LocalVoiceTranscriberOptions,
): Promise<VoiceTranscriber | null> {
  if (!native) return null;
  const language: VoiceInputLanguage = options?.getLanguage?.() ?? DEFAULT_VOICE_INPUT_LANGUAGE;
  const probeRequest =
    language === "auto" ? null : resolveNativeSpeechRequest(language, getSystemLocales());
  const available = probeRequest
    ? await native.checkAvailability([...probeRequest.candidateLocales])
    : await native.checkAvailability();
  if (!available) return null;
  const module = native;
  return {
    prepare: async ({ signal, onInterimTranscript }) => {
      const currentLanguage: VoiceInputLanguage =
        options?.getLanguage?.() ?? DEFAULT_VOICE_INPUT_LANGUAGE;
      const request = resolveNativeSpeechRequest(currentLanguage, getSystemLocales());
      const prepared = await runOperation(module, signal, "preparation-failed", (id) =>
        module.prepare(
          id,
          [...request.candidateLocales],
          [...request.allowedSwitchLocales],
          request.multilingual,
        ),
      );
      const isPlatformEngine =
        prepared.engine === "android-on-device" || prepared.engine === "android-platform";
      if (isPlatformEngine && module.PlatformVoiceRecorder) {
        activeLocalEngine = "platform";
        pendingPlatformConfig = {
          locale: prepared.locale,
          allowedSwitchLocales: prepared.allowedSwitchLocales ?? request.allowedSwitchLocales,
          onDevice: prepared.engine === "android-on-device",
        };
        const partialSubscription = subscribePartialTranscripts(module, onInterimTranscript);
        const abortPlatform = () => {
          partialSubscription?.remove();
          activePlatformRecorder?.cancel();
        };
        signal.addEventListener("abort", abortPlatform, { once: true });

        const finishPlatform = async (finishSignal: AbortSignal): Promise<string> => {
          throwIfVoiceTranscriptionAborted(finishSignal);
          const recorder = activePlatformRecorder;
          if (!recorder) {
            throw new VoiceTranscriptionError({
              code: "transcription-failed",
              message: m(msg("The voice recording is no longer available.")),
            });
          }
          const abortFinish = () => recorder.cancel();
          finishSignal.addEventListener("abort", abortFinish, { once: true });
          try {
            const text = await recorder.finishTranscription();
            throwIfVoiceTranscriptionAborted(finishSignal);
            return text;
          } catch (error) {
            throwIfVoiceTranscriptionAborted(finishSignal);
            throw mapNativeError(error, "transcription-failed");
          } finally {
            finishSignal.removeEventListener("abort", abortFinish);
            signal.removeEventListener("abort", abortPlatform);
            partialSubscription?.remove();
          }
        };

        return {
          locale: request.multilingual ? "auto" : prepared.locale,
          streaming: {
            finish: ({ signal: finishSignal }) => finishPlatform(finishSignal),
          },
          transcribe: (_uri, { signal: transcribeSignal }) => finishPlatform(transcribeSignal),
        };
      }

      activeLocalEngine = "mlkit";
      pendingPlatformConfig = null;
      const startLive = module.startLive?.bind(module);
      return {
        locale: prepared.locale,
        ...(module.LiveVoiceRecorder && startLive
          ? {
              start: (uri, { signal: liveSignal, onInterimTranscript: onLiveInterim }) =>
                runOperation(
                  module,
                  liveSignal,
                  "transcription-failed",
                  (id) => startLive(id, uri, prepared.locale, prepared.mode),
                  onLiveInterim ?? onInterimTranscript,
                ),
            }
          : {}),
        transcribe: (uri, { signal: transcribeSignal, onInterimTranscript: onTranscribeInterim }) =>
          runOperation(
            module,
            transcribeSignal,
            "transcription-failed",
            (id) => module.transcribe(id, uri, prepared.locale, prepared.mode),
            onTranscribeInterim ?? onInterimTranscript,
          ),
      };
    },
  };
}

async function runOperation<T>(
  module: GoogleTranscriptionModule,
  signal: AbortSignal,
  fallbackCode: "preparation-failed" | "transcription-failed",
  operation: (id: number) => Promise<T>,
  onInterimTranscript?: (text: string) => void,
): Promise<T> {
  throwIfVoiceTranscriptionAborted(signal);
  const id = ++nextOperationId;
  let cancellation: Promise<void> | undefined;
  const abort = () => {
    cancellation = module.cancel(id).catch(() => {});
  };
  const partialSubscription = subscribePartialTranscripts(module, onInterimTranscript, id);
  signal.addEventListener("abort", abort, { once: true });
  try {
    const result = await operation(id);
    throwIfVoiceTranscriptionAborted(signal);
    return result;
  } catch (error) {
    throwIfVoiceTranscriptionAborted(signal);
    throw mapNativeError(error, fallbackCode);
  } finally {
    partialSubscription?.remove();
    signal.removeEventListener("abort", abort);
    await cancellation;
  }
}
