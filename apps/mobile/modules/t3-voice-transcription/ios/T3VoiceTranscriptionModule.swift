import AudioToolbox
import ExpoModulesCore
import Foundation
import Speech

private enum PreparedSpeechEngine {
  case appleSpeech26
  case sfSpeech
}

public class T3VoiceTranscriptionModule: Module {
  private let engineLock = NSLock()
  private var preparedEngines: [String: PreparedSpeechEngine] = [:]

  public func definition() -> ModuleDefinition {
    Name("T3VoiceTranscription")

    Events("partialTranscript")

    Function("isAppleSpeechAvailable") {
      if #available(iOS 26, *), AppleSpeechEngine.isAvailable {
        return true
      }
      return !SFSpeechRecognizer.supportedLocales().isEmpty
    }

    AsyncFunction("prepareAppleSpeech") { (locale: String) async throws -> String? in
      if #available(iOS 26, *), AppleSpeechEngine.isAvailable {
        do {
          let resolved = try await AppleSpeechEngine.prepare(locale)
          self.setEngine(.appleSpeech26, for: resolved)
          return resolved
        } catch AppleSpeechEngine.Failure.unsupportedLocale {
          // Fall through to SFSpeechRecognizer for locales AppleSpeechEngine does not ship yet.
        }
      }

      guard let matched = resolveSFSpeechLocale(locale) else {
        return nil
      }
      let status = await requestSpeechRecognitionAuthorization()
      switch status {
      case .authorized:
        self.setEngine(.sfSpeech, for: matched.identifier)
        return matched.identifier
      case .denied, .restricted:
        throw CodedError(
          code: "permission-denied",
          description: "Allow Speech Recognition for T3 Code in Settings to use voice input."
        )
      case .notDetermined:
        throw CodedError(
          code: "permission-denied",
          description: "Speech recognition permission is required for voice input."
        )
      @unknown default:
        return nil
      }
    }

    AsyncFunction("transcribeWithAppleSpeech") { (uri: URL, locale: String) async throws -> String in
      if #available(iOS 26, *),
         self.engine(for: locale) == .appleSpeech26,
         AppleSpeechEngine.isAvailable {
        return try await AppleSpeechEngine.transcribe(locale, file: uri)
      }
      return try await self.transcribeWithSFSpeech(uri: uri, localeIdentifier: locale)
    }

    AsyncFunction("decodeRecording") { (uri: URL) throws -> Data in
      guard uri.isFileURL else { throw CocoaError(.fileReadUnsupportedScheme) }
      var opened: ExtAudioFileRef?
      try check(ExtAudioFileOpenURL(uri as CFURL, &opened))
      guard let file = opened else { throw CocoaError(.fileReadCorruptFile) }
      defer { ExtAudioFileDispose(file) }
      var format = AudioStreamBasicDescription(
        mSampleRate: 16_000, mFormatID: kAudioFormatLinearPCM,
        mFormatFlags: kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked,
        mBytesPerPacket: 2, mFramesPerPacket: 1, mBytesPerFrame: 2,
        mChannelsPerFrame: 1, mBitsPerChannel: 16, mReserved: 0)
      let formatSize = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
      try check(ExtAudioFileSetProperty(file, kExtAudioFileProperty_ClientDataFormat, formatSize, &format))
      var pcm = Data()
      var chunk = [Int16](repeating: 0, count: 8192)
      try chunk.withUnsafeMutableBytes { bytes in
        while true {
          var frames = UInt32(bytes.count / 2)
          var buffers = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(
            mNumberChannels: 1, mDataByteSize: UInt32(bytes.count), mData: bytes.baseAddress))
          try check(ExtAudioFileRead(file, &frames, &buffers))
          if frames == 0 { break }
          let count = Int(frames) * 2
          guard pcm.count + count <= 16_000 * 2 * 301 else { throw CocoaError(.fileReadTooLarge) }
          pcm.append(contentsOf: bytes.prefix(count))
        }
      }
      guard !pcm.isEmpty else { throw CocoaError(.fileReadCorruptFile) }
      return pcm
    }
  }

  private func setEngine(_ engine: PreparedSpeechEngine, for locale: String) {
    engineLock.lock()
    preparedEngines[locale] = engine
    engineLock.unlock()
  }

  private func engine(for locale: String) -> PreparedSpeechEngine? {
    engineLock.lock()
    defer { engineLock.unlock() }
    return preparedEngines[locale]
  }

  private func transcribeWithSFSpeech(uri: URL, localeIdentifier: String) async throws -> String {
    guard uri.isFileURL else { throw CocoaError(.fileReadUnsupportedScheme) }
    guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: localeIdentifier)),
          recognizer.isAvailable else {
      throw CodedError(
        code: "unavailable",
        description: "Speech recognition is temporarily unavailable on this device."
      )
    }

    let request = SFSpeechURLRecognitionRequest(url: uri)
    request.shouldReportPartialResults = true
    request.addsPunctuation = true
    if recognizer.supportsOnDeviceRecognition {
      request.requiresOnDeviceRecognition = true
    }

    return try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { continuation in
        let settleLock = NSLock()
        var settled = false
        var bestTranscript = ""
        var task: SFSpeechRecognitionTask?

        func finish(_ result: Result<String, Error>) {
          settleLock.lock()
          if settled {
            settleLock.unlock()
            return
          }
          settled = true
          settleLock.unlock()
          task?.cancel()
          task = nil
          switch result {
          case .success(let text):
            continuation.resume(returning: text.trimmingCharacters(in: .whitespacesAndNewlines))
          case .failure(let error):
            continuation.resume(throwing: error)
          }
        }

        task = recognizer.recognitionTask(with: request) { [weak self] result, error in
          if let result {
            let text = result.bestTranscription.formattedString
              .trimmingCharacters(in: .whitespacesAndNewlines)
            if !text.isEmpty {
              bestTranscript = text
              self?.sendEvent("partialTranscript", ["text": text])
            }
            if result.isFinal {
              finish(.success(bestTranscript))
              return
            }
          }
          if let error {
            if !bestTranscript.isEmpty {
              finish(.success(bestTranscript))
            } else {
              finish(.failure(error))
            }
          }
        }
      }
    } onCancel: {
      // SFSpeechRecognitionTask exits when cancelled or when the file completes.
    }
  }
}

private func resolveSFSpeechLocale(_ identifier: String) -> Locale? {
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

private func requestSpeechRecognitionAuthorization() async -> SFSpeechRecognizerAuthorizationStatus {
  let current = SFSpeechRecognizer.authorizationStatus()
  if current != .notDetermined {
    return current
  }
  return await withCheckedContinuation { continuation in
    SFSpeechRecognizer.requestAuthorization { status in
      continuation.resume(returning: status)
    }
  }
}

private func check(_ status: OSStatus) throws {
  guard status == noErr else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
}
