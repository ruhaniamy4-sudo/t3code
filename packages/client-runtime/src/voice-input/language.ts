import { mFallback, msg, type M } from "gt-i18n";

export const VOICE_INPUT_LANGUAGE_IDS = [
  "auto",
  "bn-en",
  "bn-BD",
  "bn-IN",
  "en-US",
  "en-IN",
] as const;

export type VoiceInputLanguage = (typeof VOICE_INPUT_LANGUAGE_IDS)[number];

export const DEFAULT_VOICE_INPUT_LANGUAGE: VoiceInputLanguage = "auto";

export type VoiceInputLanguageOption = {
  readonly id: VoiceInputLanguage;
  readonly badge: string;
  readonly label: string;
  readonly description: string;
};

export type NativeSpeechLocaleRequest = {
  readonly mode: VoiceInputLanguage;
  readonly primaryLocale: string;
  readonly candidateLocales: readonly string[];
  readonly allowedSwitchLocales: readonly string[];
  readonly multilingual: boolean;
};

const VOICE_INPUT_LANGUAGE_SET = new Set<string>(VOICE_INPUT_LANGUAGE_IDS);

export function isVoiceInputLanguage(value: unknown): value is VoiceInputLanguage {
  return typeof value === "string" && VOICE_INPUT_LANGUAGE_SET.has(value);
}

export function normalizeVoiceInputLanguage(value: unknown): VoiceInputLanguage {
  return isVoiceInputLanguage(value) ? value : DEFAULT_VOICE_INPUT_LANGUAGE;
}

const VOICE_INPUT_LANGUAGE_META: ReadonlyArray<{
  readonly id: VoiceInputLanguage;
  readonly badge: string;
  readonly label: string;
  readonly description: string;
}> = [
  {
    id: "auto",
    badge: "Auto",
    label: msg("Auto (Device language)"),
    description: msg("Follows your device language"),
  },
  {
    id: "bn-en",
    badge: "BN+EN",
    label: msg("Banglish (বাংলা + English)"),
    description: msg("Mix Bengali and English in the same sentence"),
  },
  {
    id: "bn-BD",
    badge: "বাং",
    label: msg("বাংলা (Bangladesh)"),
    description: msg("Bengali speech recognition (Bangladesh)"),
  },
  {
    id: "bn-IN",
    badge: "বাং IN",
    label: msg("বাংলা (India)"),
    description: msg("Bengali speech recognition (India)"),
  },
  {
    id: "en-US",
    badge: "EN",
    label: msg("English (US)"),
    description: msg("English speech recognition"),
  },
  {
    id: "en-IN",
    badge: "EN IN",
    label: msg("English (India)"),
    description: msg("English and romanized Banglish"),
  },
];

export function voiceInputLanguageOptions(
  resolve: M = mFallback,
): ReadonlyArray<VoiceInputLanguageOption> {
  return VOICE_INPUT_LANGUAGE_META.map((entry) => ({
    id: entry.id,
    badge: entry.badge,
    label: resolve(entry.label),
    description: resolve(entry.description),
  }));
}

export function voiceInputLanguageBadge(language: VoiceInputLanguage): string {
  return (
    VOICE_INPUT_LANGUAGE_META.find((entry) => entry.id === language)?.badge ??
    VOICE_INPUT_LANGUAGE_META[0]!.badge
  );
}

export function voiceInputLanguageLabel(
  language: VoiceInputLanguage,
  resolve: M = mFallback,
): string {
  const entry = VOICE_INPUT_LANGUAGE_META.find((candidate) => candidate.id === language);
  return resolve(entry?.label ?? VOICE_INPUT_LANGUAGE_META[0]!.label);
}

function dedupeLocales(locales: ReadonlyArray<string>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of locales) {
    const trimmed = raw.trim().replace(/_/g, "-");
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

export function resolveNativeSpeechRequest(
  language: VoiceInputLanguage,
  systemLocales: ReadonlyArray<string>,
): NativeSpeechLocaleRequest {
  const cleanedSystem = dedupeLocales(systemLocales);
  switch (language) {
    case "auto": {
      const candidateLocales = cleanedSystem.length > 0 ? cleanedSystem : ["en-US"];
      return {
        mode: language,
        primaryLocale: candidateLocales[0]!,
        candidateLocales,
        allowedSwitchLocales: [],
        multilingual: false,
      };
    }
    case "bn-en": {
      const candidateLocales = dedupeLocales([
        "bn-BD",
        "bn-IN",
        "en-IN",
        "en-US",
        ...cleanedSystem,
      ]);
      return {
        mode: language,
        primaryLocale: "bn-BD",
        candidateLocales,
        allowedSwitchLocales: ["bn-BD", "en-US", "bn-IN", "en-IN"],
        multilingual: true,
      };
    }
    case "bn-BD":
      return {
        mode: language,
        primaryLocale: "bn-BD",
        candidateLocales: ["bn-BD", "bn-IN"],
        allowedSwitchLocales: [],
        multilingual: false,
      };
    case "bn-IN":
      return {
        mode: language,
        primaryLocale: "bn-IN",
        candidateLocales: ["bn-IN", "bn-BD"],
        allowedSwitchLocales: [],
        multilingual: false,
      };
    case "en-US":
      return {
        mode: language,
        primaryLocale: "en-US",
        candidateLocales: ["en-US", "en-GB", "en-IN"],
        allowedSwitchLocales: [],
        multilingual: false,
      };
    case "en-IN":
      return {
        mode: language,
        primaryLocale: "en-IN",
        candidateLocales: ["en-IN", "en-US", "en-GB"],
        allowedSwitchLocales: [],
        multilingual: false,
      };
  }
}

export function resolveEnvironmentSpeechLanguage(language: VoiceInputLanguage): string {
  switch (language) {
    case "bn-BD":
    case "bn-IN":
      return "bn";
    case "en-US":
    case "en-IN":
      return "en";
    case "bn-en":
    case "auto":
      return "auto";
  }
}
