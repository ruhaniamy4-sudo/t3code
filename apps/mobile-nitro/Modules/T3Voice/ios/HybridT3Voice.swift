internal import AudioToolbox
internal import AVFoundation
internal import Foundation
internal import NitroModules
internal import Speech
internal import UIKit

private enum NitroSpeechEngine {
  case appleSpeech26
  case sfSpeech
}

final class HybridT3Voice: HybridT3VoiceSpec {
  private var recorder: AVAudioRecorder?
  private var sessionConfigured = false
  private let engineLock = NSLock()
  private var preparedEngines: [String: NitroSpeechEngine] = [:]

  func microphonePermission() throws -> String {
    switch AVAudioApplication.shared.recordPermission {
    case .granted: return "granted"
    case .denied: return "denied"
    default: return "undetermined"
    }
  }

  func requestMicrophonePermission() throws -> any Promise<Bool> {
    return .async { await AVAudioApplication.requestRecordPermission() }
  }

  func configureRecordingSession(allowBluetooth: Bool) throws -> any Promise<Void> {
    return .async {
      let session = AVAudioSession.sharedInstance()
      var options: AVAudioSession.CategoryOptions = [.defaultToSpeaker]
      if allowBluetooth {
        options.insert(.allowBluetoothHFP)
      }
      try session.setCategory(.playAndRecord, mode: .spokenAudio, options: options)
      try session.setActive(true)
      self.sessionConfigured = true
    }
  }

  func availableInputs() throws -> [VoiceAudioInput] {
    guard let inputs = AVAudioSession.sharedInstance().availableInputs else { return [] }
    return inputs.map { port in
      VoiceAudioInput(uid: port.uid, name: port.portName, type: port.portType.rawValue)
    }
  }

  func setPreferredInput(uid: String) throws -> any Promise<Void> {
    return .async {
      let session = AVAudioSession.sharedInstance()
      if uid.isEmpty {
        try session.setPreferredInput(nil)
        return
      }
      guard let match = session.availableInputs?.first(where: { $0.uid == uid }) else { return }
      try session.setPreferredInput(match)
    }
  }

  func setKeepAwake(enabled: Bool) throws {
    DispatchQueue.main.async {
      UIApplication.shared.isIdleTimerDisabled = enabled
    }
  }

  func prepareRecording() throws -> any Promise<String> {
    return .async {
      if !self.sessionConfigured {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(
          .playAndRecord, mode: .spokenAudio, options: [.defaultToSpeaker, .allowBluetoothHFP])
        try session.setActive(true)
        self.sessionConfigured = true
      }
      let url = FileManager.default.temporaryDirectory
        .appendingPathComponent("dictation-\(UUID().uuidString).m4a")
      // The format apps/mobile records, which Apple's transcriber reads directly.
      let recorder = try AVAudioRecorder(url: url, settings: [
        AVFormatIDKey: kAudioFormatMPEG4AAC,
        AVSampleRateKey: 16_000,
        AVNumberOfChannelsKey: 1,
        AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
      ])
      recorder.isMeteringEnabled = true
      guard recorder.prepareToRecord() else { throw RuntimeError("Could not prepare the microphone") }
      self.recorder = recorder
      return url.path
    }
  }

  func startRecording(maxSeconds: Double) throws {
    guard let recorder else { throw RuntimeError("No recording is prepared") }
    guard recorder.record(forDuration: maxSeconds) else { throw RuntimeError("Could not start recording") }
  }

  func stopRecording() throws -> any Promise<Void> {
    let recorder = self.recorder
    self.recorder = nil
    return .async { recorder?.stop() }
  }

  func sampleRecording() throws -> VoiceRecordingSample? {
    guard let recorder, recorder.isRecording else { return nil }
    recorder.updateMeters()
    return VoiceRecordingSample(
      durationMillis: recorder.currentTime * 1000,
      metering: Double(recorder.averagePower(forChannel: 0)))
  }

  func releaseRecording() throws -> any Promise<Void> {
    self.sessionConfigured = false
    return .async {
      let session = AVAudioSession.sharedInstance()
      try? session.setPreferredInput(nil)
      try session.setActive(false, options: .notifyOthersOnDeactivation)
    }
  }

  func deleteRecording(path: String) throws {
    try? FileManager.default.removeItem(atPath: path)
  }

  func decodeRecording(path: String) throws -> any Promise<ArrayBuffer> {
    return .async {
      let url = URL(fileURLWithPath: path)
      var opened: ExtAudioFileRef?
      try checkOSStatus(ExtAudioFileOpenURL(url as CFURL, &opened))
      guard let file = opened else { throw RuntimeError("Could not open recording file") }
      defer { ExtAudioFileDispose(file) }
      var format = AudioStreamBasicDescription(
        mSampleRate: 16_000, mFormatID: kAudioFormatLinearPCM,
        mFormatFlags: kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked,
        mBytesPerPacket: 2, mFramesPerPacket: 1, mBytesPerFrame: 2,
        mChannelsPerFrame: 1, mBitsPerChannel: 16, mReserved: 0)
      let formatSize = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
      try checkOSStatus(
        ExtAudioFileSetProperty(file, kExtAudioFileProperty_ClientDataFormat, formatSize, &format))
      var pcm = Data()
      var chunk = [Int16](repeating: 0, count: 8192)
      try chunk.withUnsafeMutableBytes { bytes in
        while true {
          var frames = UInt32(bytes.count / 2)
          var buffers = AudioBufferList(
            mNumberBuffers: 1,
            mBuffers: AudioBuffer(
              mNumberChannels: 1, mDataByteSize: UInt32(bytes.count), mData: bytes.baseAddress))
          try checkOSStatus(ExtAudioFileRead(file, &frames, &buffers))
          if frames == 0 { break }
          let count = Int(frames) * 2
          guard pcm.count + count <= 16_000 * 2 * 301 else {
            throw RuntimeError("Recording exceeds five minutes")
          }
          pcm.append(contentsOf: bytes.prefix(count))
        }
      }
      guard !pcm.isEmpty else { throw RuntimeError("Recording is empty") }
      return try ArrayBuffer.copy(data: pcm)
    }
  }

  func isAppleSpeechAvailable() throws -> Bool {
    if #available(iOS 26, *), AppleSpeechEngine.isAvailable { return true }
    return !SFSpeechRecognizer.supportedLocales().isEmpty
  }

  func hasOnDeviceSpeech() throws -> any Promise<Bool> {
    let available = try isAppleSpeechAvailable()
    return .async { available }
  }

  func preferredLocales() throws -> [String] {
    Locale.preferredLanguages
  }

  func prepareAppleSpeech(locale: String) throws -> any Promise<String?> {
    return .async {
      if #available(iOS 26, *), AppleSpeechEngine.isAvailable {
        do {
          let resolved = try await AppleSpeechEngine.prepare(locale)
          self.setEngine(.appleSpeech26, for: resolved)
          return resolved
        } catch AppleSpeechEngine.Failure.unsupportedLocale {
          // Fall through to SFSpeechRecognizer for locales AppleSpeechEngine does not ship yet.
        }
      }
      guard let matched = resolveNitroSFSpeechLocale(locale) else { return nil }
      let status = await requestNitroSpeechAuthorization()
      guard status == .authorized else {
        throw RuntimeError("Allow Speech Recognition in Settings to use voice input.")
      }
      self.setEngine(.sfSpeech, for: matched.identifier)
      return matched.identifier
    }
  }

  func transcribeWithAppleSpeech(path: String, locale: String) throws -> any Promise<String> {
    return .async {
      let url = URL(fileURLWithPath: path)
      if #available(iOS 26, *),
         self.engine(for: locale) == .appleSpeech26,
         AppleSpeechEngine.isAvailable {
        return try await AppleSpeechEngine.transcribe(locale, file: url)
      }
      return try await transcribeWithNitroSFSpeech(url: url, localeIdentifier: locale)
    }
  }

  private func setEngine(_ engine: NitroSpeechEngine, for locale: String) {
    engineLock.lock()
    preparedEngines[locale] = engine
    engineLock.unlock()
  }

  private func engine(for locale: String) -> NitroSpeechEngine? {
    engineLock.lock()
    defer { engineLock.unlock() }
    return preparedEngines[locale]
  }
}

private func resolveNitroSFSpeechLocale(_ identifier: String) -> Locale? {
  let supported = SFSpeechRecognizer.supportedLocales()
  let normalized = identifier.replacingOccurrences(of: "_", with: "-").lowercased()
  if let exact = supported.first(where: {
    $0.identifier.replacingOccurrences(of: "_", with: "-").lowercased() == normalized
  }) {
    return exact
  }
  let primary = normalized.split(separator: "-").first.map(String.init) ?? normalized
  return supported.first(where: {
    let candidate = $0.identifier.replacingOccurrences(of: "_", with: "-").lowercased()
    return (candidate.split(separator: "-").first.map(String.init) ?? candidate) == primary
  })
}

private func requestNitroSpeechAuthorization() async -> SFSpeechRecognizerAuthorizationStatus {
  let current = SFSpeechRecognizer.authorizationStatus()
  if current != .notDetermined { return current }
  return await withCheckedContinuation { continuation in
    SFSpeechRecognizer.requestAuthorization { status in
      continuation.resume(returning: status)
    }
  }
}

private func transcribeWithNitroSFSpeech(url: URL, localeIdentifier: String) async throws -> String {
  guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: localeIdentifier)),
        recognizer.isAvailable else {
    throw RuntimeError("Speech recognition is temporarily unavailable on this device.")
  }
  let request = SFSpeechURLRecognitionRequest(url: url)
  request.shouldReportPartialResults = false
  request.addsPunctuation = true
  if recognizer.supportsOnDeviceRecognition {
    request.requiresOnDeviceRecognition = true
  }
  return try await withCheckedThrowingContinuation { continuation in
    let lock = NSLock()
    var settled = false
    var best = ""
    var task: SFSpeechRecognitionTask?
    func finish(_ result: Result<String, Error>) {
      lock.lock()
      if settled {
        lock.unlock()
        return
      }
      settled = true
      lock.unlock()
      task?.cancel()
      task = nil
      switch result {
      case .success(let text):
        continuation.resume(returning: text.trimmingCharacters(in: .whitespacesAndNewlines))
      case .failure(let error):
        continuation.resume(throwing: error)
      }
    }
    task = recognizer.recognitionTask(with: request) { result, error in
      if let result {
        best = result.bestTranscription.formattedString
        if result.isFinal {
          finish(.success(best))
          return
        }
      }
      if let error {
        if !best.isEmpty { finish(.success(best)) } else { finish(.failure(error)) }
      }
    }
  }
}

private func checkOSStatus(_ status: OSStatus) throws {
  guard status == noErr else {
    throw RuntimeError("Audio decode failed with OSStatus \(status)")
  }
}
