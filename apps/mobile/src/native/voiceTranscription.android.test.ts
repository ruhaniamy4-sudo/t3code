import { expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  checkAvailability: vi.fn<(locales?: readonly string[]) => Promise<boolean>>(),
  prepare: vi.fn<
    (
      id: number,
      locales?: readonly string[],
      switchLocales?: readonly string[],
      multilingual?: boolean,
    ) => Promise<{
      engine?: "mlkit" | "android-on-device" | "android-platform";
      locale: string;
      mode: number;
      allowedSwitchLocales?: readonly string[];
    }>
  >(),
  transcribe: vi.fn<(id: number, uri: string, locale: string, mode: number) => Promise<string>>(),
  cancel: vi.fn<(id: number) => Promise<void>>(),
  partialListeners: new Set<(event: { id?: number; text?: string }) => void>(),
  platformFinish: vi.fn<() => Promise<string>>(),
  platformCancel: vi.fn<() => void>(),
  platformConfigure:
    vi.fn<(locale: string, switchLocales: readonly string[], onDevice: boolean) => void>(),
  LiveVoiceRecorder: class {
    readonly uri = "file:///live.pcm";
  },
  PlatformVoiceRecorder: class {
    readonly uri = null;
    configure(locale: string, switchLocales: readonly string[], onDevice: boolean) {
      mocks.platformConfigure(locale, switchLocales, onDevice);
    }
    prepareToRecordAsync = vi.fn(async () => {});
    record = vi.fn();
    stop = vi.fn(async () => {});
    finishTranscription = () => mocks.platformFinish();
    cancel = () => mocks.platformCancel();
    getStatus = vi.fn(() => ({ isRecording: true, durationMillis: 1_000, metering: -12 }));
    addListener = vi.fn(() => ({ remove: () => {} }));
    getAvailableInputs = vi.fn(() => []);
    setInput = vi.fn(async () => {});
    cancelInputSelection = vi.fn();
    release = vi.fn();
  },
}));

vi.mock("react-native", () => ({
  Platform: {
    get Version() {
      return 34;
    },
  },
}));

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => ({
    isAvailable: () => true,
    addListener: (_event: string, listener: (event: { id?: number; text?: string }) => void) => {
      mocks.partialListeners.add(listener);
      return { remove: () => mocks.partialListeners.delete(listener) };
    },
    ...mocks,
  }),
}));

import {
  VoiceInputController,
  resetVoiceInputGlobalsForTests,
} from "../../../../packages/client-runtime/src/voice-input/controller";

import {
  createPlatformVoiceRecorder,
  getActiveLocalVoiceEngine,
  getLocalVoiceTranscriber,
} from "./voiceTranscription.android";

it.each([false, true])(
  "waits for device support before offering a transcriber (%s)",
  async (supported) => {
    vi.resetAllMocks();
    const probe = Promise.withResolvers<boolean>();
    mocks.checkAvailability.mockReturnValue(probe.promise);
    let settled = false;
    const result = Promise.resolve(getLocalVoiceTranscriber()).then((transcriber) => {
      settled = true;
      return transcriber;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    probe.resolve(supported);
    expect((await result) !== null).toBe(supported);
  },
);

it.each([
  ["preparation", "storage", /disk|storage|space/i],
  ["transcription", "storage", /disk|storage|space/i],
] as const)("preserves an actionable %s error: %s", async (phase, code, expected) => {
  vi.resetAllMocks();
  resetVoiceInputGlobalsForTests();
  mocks.checkAvailability.mockResolvedValue(true);
  mocks.prepare.mockResolvedValue({ locale: "en-US", mode: 0 });
  mocks.transcribe.mockResolvedValue("Complete transcript.");
  mocks.cancel.mockResolvedValue(undefined);
  const rejection = Object.assign(new Error("Native SDK failure"), { code });
  (phase === "preparation" ? mocks.prepare : mocks.transcribe).mockRejectedValue(rejection);
  const transcriber = await getLocalVoiceTranscriber();
  const commit = vi.fn();
  const draft = {
    ownerKey: "acceptance:dictation",
    text: "Preserved draft.",
    selection: { start: 16, end: 16 },
    revision: 1,
  };
  const prepareToRecordAsync = vi.fn(async () => {});
  const controller = new VoiceInputController({
    recorder: {
      uri: "file:///acceptance.m4a",
      prepareToRecordAsync,
      record: () => {},
      stop: async () => {},
    },
    getTranscriber: () => transcriber,
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: async () => {},
    deleteRecording: () => {},
    readDraft: () => draft,
    commitDraft: commit,
    onStateChange: () => {},
  });
  await controller.start();
  if (phase === "transcription") await controller.stop();

  expect(controller.currentState).toMatchObject({ phase: "error", errorAction: "retry" });
  expect(commit).not.toHaveBeenCalled();
  expect(draft.text).toBe("Preserved draft.");
  expect(controller.currentState.error).toMatch(expected);
  expect(prepareToRecordAsync).toHaveBeenCalledTimes(phase === "preparation" ? 0 : 1);
});

it("streams Banglish platform recognition with live partials and inserts editable text into draft", async () => {
  vi.resetAllMocks();
  mocks.partialListeners.clear();
  resetVoiceInputGlobalsForTests();
  mocks.checkAvailability.mockResolvedValue(true);
  mocks.prepare.mockResolvedValue({
    engine: "android-platform",
    locale: "bn-BD",
    mode: 0,
    allowedSwitchLocales: ["bn-BD", "en-US", "bn-IN", "en-IN"],
  });
  mocks.platformFinish.mockResolvedValue("এই button টা fix করো");
  mocks.cancel.mockResolvedValue(undefined);

  const transcriber = await getLocalVoiceTranscriber({ getLanguage: () => "bn-en" });
  expect(transcriber).not.toBeNull();
  const platformRecorder = createPlatformVoiceRecorder()!;
  const commits: Array<{ text: string; selection: { start: number; end: number } }> = [];
  const interimHistory: string[] = [];
  const controller = new VoiceInputController({
    recorder: platformRecorder,
    getTranscriber: () => transcriber,
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: async () => {},
    deleteRecording: () => {},
    readDraft: () => ({
      ownerKey: "thread:1",
      text: "Please",
      selection: { start: 6, end: 6 },
    }),
    commitDraft: (text, selection) => commits.push({ text, selection }),
    onStateChange: (state) => {
      if (state.interimTranscript) interimHistory.push(state.interimTranscript);
    },
  });

  await controller.start();
  expect(getActiveLocalVoiceEngine()).toBe("platform");
  expect(mocks.prepare).toHaveBeenCalledWith(
    expect.any(Number),
    expect.arrayContaining(["bn-BD", "bn-IN", "en-IN", "en-US"]),
    ["bn-BD", "en-US", "bn-IN", "en-IN"],
    true,
  );
  expect(mocks.platformConfigure).toHaveBeenCalledWith(
    "bn-BD",
    ["bn-BD", "en-US", "bn-IN", "en-IN"],
    false,
  );
  for (const listener of mocks.partialListeners) {
    listener({ text: "এই button" });
  }
  expect(interimHistory).toContain("এই button");

  await controller.stop();
  expect(commits).toEqual([
    {
      text: "Please এই button টা fix করো",
      selection: { start: 27, end: 27 },
    },
  ]);
  expect(controller.currentState.phase).toBe("idle");
});
