import type { VoiceInputLanguage, VoiceTranscriber } from "@t3tools/client-runtime/voice-input";

export type LocalVoiceTranscriberOptions = {
  readonly getLanguage?: () => VoiceInputLanguage;
};

export async function getLocalVoiceTranscriber(
  _options?: LocalVoiceTranscriberOptions,
): Promise<VoiceTranscriber | null> {
  return null;
}

export function getActiveLocalVoiceEngine(): "mlkit" | "platform" {
  return "mlkit";
}
