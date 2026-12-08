import * as Schema from "effect/Schema";
import { requireOptionalNativeModule } from "expo";
import { msg } from "gt-react-native";
import { Settings } from "react-native";
import { m } from "../i18n/messages";

import {
  DEFAULT_VOICE_INPUT_LANGUAGE,
  VoiceTranscriptionError,
  resolveNativeSpeechRequest,
  throwIfVoiceTranscriptionAborted,
  type PreparedVoiceTranscription,
  type VoiceInputLanguage,
  type VoiceTranscriber,
  type VoiceTranscriptionOptions,
} from "@t3tools/client-runtime/voice-input";
import type { LocalVoiceTranscriberOptions } from "./voiceTranscription";

type PartialTranscriptEvent = { readonly text?: string };
type NativeSubscription = { remove(): void };

interface AppleSpeechModule {
  isAppleSpeechAvailable?: () => boolean;
  prepareAppleSpeech: (locale: string) => Promise<string | null>;
  transcribeWithAppleSpeech: (uri: string, locale: string) => Promise<string>;
  addListener?(
    eventName: "partialTranscript",
    listener: (event: PartialTranscriptEvent) => void,
  ): NativeSubscription;
}

const native = requireOptionalNativeModule<AppleSpeechModule>("T3VoiceTranscription");
const isVoiceTranscriptionError = Schema.is(VoiceTranscriptionError);

export function getActiveLocalVoiceEngine(): "mlkit" | "platform" {
  return "mlkit";
}

/** The user's ordered Language & Region list, then the app locale; the app ships in English only. */
function getPreferredLocales(): string[] {
  const languages: unknown = Settings.get("AppleLanguages");
  const preferred = Array.isArray(languages)
    ? languages.filter(
        (language): language is string => typeof language === "string" && language.length > 0,
      )
    : [];
  return [...new Set([...preferred, Intl.DateTimeFormat().resolvedOptions().locale])];
}

function readNativeErrorCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    return typeof error.code === "string" ? error.code : undefined;
  }
  return undefined;
}

function wrapError(
  code: "preparation-failed" | "transcription-failed",
  message: string,
  cause: unknown,
): VoiceTranscriptionError {
  if (isVoiceTranscriptionError(cause)) {
    return cause;
  }
  if (readNativeErrorCode(cause) === "permission-denied") {
    return new VoiceTranscriptionError({
      code: "permission-denied",
      message: m(msg("Allow Speech Recognition in Settings to use voice input.")),
      cause,
    });
  }

  return new VoiceTranscriptionError({ code, message, cause });
}

export async function getLocalVoiceTranscriber(
  options?: LocalVoiceTranscriberOptions,
): Promise<VoiceTranscriber | null> {
  // Availability is a device and OS check; which languages have a model only `prepare` knows.
  if (!native?.isAppleSpeechAvailable?.()) return null;
  const module = native;
  return {
    prepare: (prepareOptions) => {
      const language: VoiceInputLanguage = options?.getLanguage?.() ?? DEFAULT_VOICE_INPUT_LANGUAGE;
      const request = resolveNativeSpeechRequest(language, getPreferredLocales());
      return prepareVoiceTranscription(
        module,
        request.candidateLocales,
        request.multilingual,
        prepareOptions,
      );
    },
  };
}

async function prepareVoiceTranscription(
  native: AppleSpeechModule,
  locales: readonly string[],
  multilingual: boolean,
  { signal, onInterimTranscript }: VoiceTranscriptionOptions,
): Promise<PreparedVoiceTranscription> {
  throwIfVoiceTranscriptionAborted(signal);
  if (!native?.isAppleSpeechAvailable?.()) {
    throw new VoiceTranscriptionError({
      code: "unavailable",
      message: m(msg("On-device voice transcription is not available on this device.")),
    });
  }

  let locale = locales[0]!;
  const model = prepareLocales(native, locales, signal).then((supported) => {
    locale = supported;
  });
  // Recorder setup can fail before either consumer observes the model.
  void model.catch(() => {});

  async function ready(signal: AbortSignal) {
    throwIfVoiceTranscriptionAborted(signal);
    const cancelled = Promise.withResolvers<void>();
    const cancel = () => cancelled.resolve();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      await Promise.race([model, cancelled.promise]);
      throwIfVoiceTranscriptionAborted(signal);
      return locale;
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }
  return {
    get locale() {
      return multilingual ? "auto" : locale;
    },
    start: async (_uri, { signal }) => {
      await ready(signal);
      return null;
    },
    transcribe: async (uri, options) =>
      transcribeVoiceRecording(native, uri, await ready(options.signal), {
        signal: options.signal,
        onInterimTranscript: options.onInterimTranscript ?? onInterimTranscript,
      }),
  };
}

async function prepareLocales(
  native: AppleSpeechModule,
  locales: readonly string[],
  signal: AbortSignal,
): Promise<string> {
  throwIfVoiceTranscriptionAborted(signal);
  let unsupported: VoiceTranscriptionError | undefined;
  for (const locale of locales) {
    try {
      return await prepareLocale(native, locale, signal);
    } catch (error) {
      if (!isVoiceTranscriptionError(error) || error.code !== "unsupported-locale") throw error;
      unsupported = error;
    }
  }
  throw unsupported!;
}

async function prepareLocale(
  native: AppleSpeechModule,
  locale: string,
  signal: AbortSignal,
): Promise<string> {
  let supportedLocale: string | null;
  try {
    supportedLocale = await native.prepareAppleSpeech(locale);
  } catch (error) {
    throwIfVoiceTranscriptionAborted(signal);
    throw wrapError(
      "preparation-failed",
      m(msg("Voice transcription could not prepare this language.")),
      error,
    );
  }
  throwIfVoiceTranscriptionAborted(signal);
  if (supportedLocale === null) {
    throw new VoiceTranscriptionError({
      code: "unsupported-locale",
      message: m(msg("Voice transcription does not support this language on this device.")),
    });
  }
  return supportedLocale;
}

async function transcribeVoiceRecording(
  native: AppleSpeechModule,
  uri: string,
  locale: string,
  { signal, onInterimTranscript }: VoiceTranscriptionOptions,
): Promise<string> {
  const partialSubscription =
    onInterimTranscript && typeof native.addListener === "function"
      ? native.addListener("partialTranscript", (event) => {
          if (typeof event.text === "string") onInterimTranscript(event.text);
        })
      : null;
  try {
    throwIfVoiceTranscriptionAborted(signal);
    const text = await native.transcribeWithAppleSpeech(uri, locale);
    throwIfVoiceTranscriptionAborted(signal);
    return text;
  } catch (error) {
    throwIfVoiceTranscriptionAborted(signal);
    throw wrapError("transcription-failed", m(msg("Voice transcription failed.")), error);
  } finally {
    partialSubscription?.remove();
  }
}
