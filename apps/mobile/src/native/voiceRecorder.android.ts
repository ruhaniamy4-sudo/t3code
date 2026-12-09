import { AudioModule } from "expo-audio";
import { createLiveVoiceRecorder, createPlatformVoiceRecorder } from "./voiceTranscription.android";

export function createVoiceRecorder(
  options: ConstructorParameters<typeof AudioModule.AudioRecorder>[0],
  engine: "mlkit" | "platform" = "mlkit",
) {
  if (engine === "platform") {
    return (
      createPlatformVoiceRecorder() ??
      createLiveVoiceRecorder() ??
      new AudioModule.AudioRecorder(options)
    );
  }
  return createLiveVoiceRecorder() ?? new AudioModule.AudioRecorder(options);
}
