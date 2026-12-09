import { describe, expect, it } from "vite-plus/test";

import {
  normalizeVoiceInputLanguage,
  resolveEnvironmentSpeechLanguage,
  resolveNativeSpeechRequest,
  voiceInputLanguageBadge,
  voiceInputLanguageOptions,
} from "./language.ts";

describe("voice input language resolution", () => {
  it("resolves Banglish multilingual code-switching with Bengali primary and English fallbacks", () => {
    const request = resolveNativeSpeechRequest("bn-en", ["en-US"]);
    expect(request).toEqual({
      mode: "bn-en",
      primaryLocale: "bn-BD",
      candidateLocales: ["bn-BD", "bn-IN", "en-IN", "en-US"],
      allowedSwitchLocales: ["bn-BD", "en-US", "bn-IN", "en-IN"],
      multilingual: true,
    });
    expect(resolveEnvironmentSpeechLanguage("bn-en")).toBe("auto");
    expect(voiceInputLanguageBadge("bn-en")).toBe("BN+EN");
  });

  it("resolves explicit Bengali and English modes and falls back safely on unknown values", () => {
    expect(resolveNativeSpeechRequest("bn-BD", ["en-US"])).toEqual({
      mode: "bn-BD",
      primaryLocale: "bn-BD",
      candidateLocales: ["bn-BD", "bn-IN"],
      allowedSwitchLocales: [],
      multilingual: false,
    });
    expect(resolveEnvironmentSpeechLanguage("bn-BD")).toBe("bn");
    expect(resolveEnvironmentSpeechLanguage("bn-IN")).toBe("bn");
    expect(resolveEnvironmentSpeechLanguage("en-US")).toBe("en");
    expect(resolveEnvironmentSpeechLanguage("en-IN")).toBe("en");
    expect(normalizeVoiceInputLanguage("bn-BD")).toBe("bn-BD");
    expect(normalizeVoiceInputLanguage("invalid")).toBe("auto");
    expect(
      resolveNativeSpeechRequest("auto", ["en_US", "bn_BD", "en-US"]).candidateLocales,
    ).toEqual(["en-US", "bn-BD"]);
    expect(voiceInputLanguageOptions().map((option) => option.id)).toEqual([
      "auto",
      "bn-en",
      "bn-BD",
      "bn-IN",
      "en-US",
      "en-IN",
    ]);
  });
});
