package expo.modules.t3voicetranscription

import android.content.res.Resources
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.modules.ModuleDefinitionBuilder
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class T3VoiceTranscriptionModule : Module() {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val lock = Any()
  private var operation: Pair<Int, Job>? = null
  private val recorders = ConcurrentHashMap<String, LiveVoiceRecorder>()
  private val platformRecorders = ConcurrentHashMap<String, PlatformVoiceRecorder>()

  override fun definition() = ModuleDefinition {
    Name("T3VoiceTranscription")

    Events("partialTranscript")

    defineDecodeRecording()

    AsyncFunction("checkAvailability").Coroutine { preferredLocales: List<String>? ->
      withContext(Dispatchers.IO) {
        val context = requireNotNull(appContext.reactContext)
        val candidates = resolveCandidateLocales(preferredLocales)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          val mlKitSupported = runCatching {
            candidates.any { tag ->
              val locale = speechLocale(Locale.forLanguageTag(tag))
              isGoogleVoiceTranscriptionSupported { MlKitSpeechClient(context, locale, it) }
            }
          }.onFailure { if (it is CancellationException) throw it }.getOrDefault(false)
          if (mlKitSupported) return@withContext true
        }
        isPlatformSpeechRecognitionAvailable(context, candidates)
      }
    }

    AsyncFunction("prepare") {
        id: Int,
        preferredLocales: List<String>?,
        allowedSwitchLocales: List<String>?,
        multilingual: Boolean?,
        promise: Promise
      ->
      runOperation(id, promise, "preparation-failed") {
        prepareEngine(preferredLocales, allowedSwitchLocales, multilingual == true)
      }
    }

    AsyncFunction("transcribe") {
        id: Int,
        uri: String,
        language: String,
        mode: Int,
        promise: Promise
      ->
      runOperation(id, promise, "transcription-failed") {
        val context = requireNotNull(appContext.reactContext)
        MlKitSpeechClient(context, Locale.forLanguageTag(language), mode).use { client ->
          client.transcribe(uri) { text ->
            sendEvent("partialTranscript", mapOf("id" to id, "text" to text))
          }
        }
      }
    }

    AsyncFunction("startLive") {
        id: Int,
        uri: String,
        language: String,
        mode: Int,
        promise: Promise
      ->
      runOperation(id, promise, "transcription-failed") {
        val recorder = recorders.values.firstOrNull { it.uri == uri }
          ?: error("The voice recording is no longer available.")
        val context = requireNotNull(appContext.reactContext)
        MlKitSpeechClient(context, Locale.forLanguageTag(language), mode).use { client ->
          recorder.transcribe(uri, client) { text ->
            sendEvent("partialTranscript", mapOf("id" to id, "text" to text))
          }
        }
      }
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      defineLiveRecorder()
    }
    definePlatformRecorder()

    AsyncFunction("cancel") { id: Int, promise: Promise ->
      scope.launch {
        val job = synchronized(lock) { operation?.takeIf { it.first == id }?.second }
        job?.cancelAndJoin()
        promise.resolve(null)
      }
    }

    OnDestroy {
      recorders.values.toList().forEach { it.sharedObjectDidRelease() }
      platformRecorders.values.toList().forEach { it.sharedObjectDidRelease() }
      scope.cancel()
    }
  }

  private suspend fun prepareEngine(
    preferredLocales: List<String>?,
    allowedSwitchLocales: List<String>?,
    isMultilingual: Boolean
  ): Map<String, Any> {
    val context = requireNotNull(appContext.reactContext)
    val candidates = resolveCandidateLocales(preferredLocales)
    val switchLocales = allowedSwitchLocales.orEmpty().filter { it.isNotBlank() }

    var mlKitFailure: Throwable? = null
    if (!isMultilingual && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      for (tag in candidates) {
        val locale = speechLocale(Locale.forLanguageTag(tag))
        val mode = try {
          prepareGoogleVoiceTranscription { MlKitSpeechClient(context, locale, it) }
        } catch (error: CancellationException) {
          throw error
        } catch (error: VoiceTranscriptionException) {
          if (error.code != "unavailable" && mlKitFailure == null) mlKitFailure = error
          null
        } catch (error: Throwable) {
          if (mlKitFailure == null) mlKitFailure = error
          null
        }
        if (mode != null) {
          return mapOf(
            "engine" to ENGINE_MLKIT,
            "locale" to locale.toLanguageTag(),
            "mode" to mode,
            "allowedSwitchLocales" to emptyList<String>()
          )
        }
      }
    }

    val onDeviceLocale = findOnDeviceSpeechLocale(
      context = context,
      candidates = candidates,
      allowedSwitchLocales = switchLocales,
      multilingual = isMultilingual
    )
    if (onDeviceLocale != null) {
      return mapOf(
        "engine" to ENGINE_ANDROID_ON_DEVICE,
        "locale" to onDeviceLocale,
        "mode" to 0,
        "allowedSwitchLocales" to switchLocales
      )
    }

    if (isOnlineSpeechRecognitionAvailable(context)) {
      return mapOf(
        "engine" to ENGINE_ANDROID_PLATFORM,
        "locale" to candidates.first(),
        "mode" to 0,
        "allowedSwitchLocales" to switchLocales
      )
    }

    if (mlKitFailure != null) throw mlKitFailure
    throw VoiceTranscriptionException(
      "unavailable",
      "Voice transcription is not available on this device."
    )
  }

  private fun resolveCandidateLocales(preferredLocales: List<String>?): List<String> {
    val explicit = preferredLocales.orEmpty().map { it.trim() }.filter { it.isNotEmpty() }
    if (explicit.isNotEmpty()) return explicit
    val systemLocales = Resources.getSystem().configuration.locales
    val result = ArrayList<String>(systemLocales.size().coerceAtLeast(1))
    for (i in 0 until systemLocales.size()) {
      result.add(speechLocale(systemLocales[i]).toLanguageTag())
    }
    if (result.isEmpty()) result.add("en-US")
    return result
  }

  private fun ModuleDefinitionBuilder.defineDecodeRecording() {
    AsyncFunction("decodeRecording").Coroutine { uri: String ->
      val context = requireNotNull(appContext.reactContext)
      withContext(Dispatchers.IO) {
        require(android.net.Uri.parse(uri).scheme == "file") { "Expected a local recording." }
        withRecordedPcm(context, uri) { pcm ->
          requireCompleteAudio(pcm.length() <= 16000L * 2 * 301) {
            "Recording exceeds five minutes."
          }
          pcm.readBytes()
        }
      }
    }
  }

  private fun ModuleDefinitionBuilder.defineLiveRecorder() {
    Class(LiveVoiceRecorder::class) {
      Constructor {
        check(Build.VERSION.SDK_INT >= Build.VERSION_CODES.S)
        LiveVoiceRecorder(requireNotNull(appContext.reactContext), appContext, scope) {
          recorders.remove(it)
        }.also { recorders[it.id] = it }
      }
      Property("uri") { recorder -> recorder.uri }
      AsyncFunction("prepareToRecordAsync") Coroutine { recorder: LiveVoiceRecorder ->
        withContext(Dispatchers.IO) { recorder.prepare() }
      }
      Function("record") { recorder: LiveVoiceRecorder, options: Map<String, Double> ->
        recorder.record(options["forDuration"] ?: 300.0)
      }
      AsyncFunction("stop") Coroutine { recorder: LiveVoiceRecorder -> recorder.stop() }
      Function("getStatus") { recorder: LiveVoiceRecorder -> recorder.status() }
      Function("getAvailableInputs") { recorder: LiveVoiceRecorder -> recorder.inputs() }
      AsyncFunction("setInput") Coroutine { recorder: LiveVoiceRecorder, uid: String ->
        recorder.setInput(uid)
      }
      Function("cancelInputSelection") { recorder: LiveVoiceRecorder ->
        recorder.cancelInputSelection()
      }
    }
  }

  private fun ModuleDefinitionBuilder.definePlatformRecorder() {
    Class(PlatformVoiceRecorder::class) {
      Constructor {
        PlatformVoiceRecorder(
          context = requireNotNull(appContext.reactContext),
          appContext = appContext,
          onPartialTranscript = { text ->
            sendEvent("partialTranscript", mapOf("text" to text))
          },
          onRelease = { platformRecorders.remove(it) }
        ).also { platformRecorders[it.id] = it }
      }
      Property("uri") { recorder -> recorder.uri }
      Function("configure") {
          recorder: PlatformVoiceRecorder,
          locale: String,
          allowedSwitchLocales: List<String>,
          onDevice: Boolean
        ->
        recorder.configure(locale, allowedSwitchLocales, onDevice)
      }
      AsyncFunction("prepareToRecordAsync") Coroutine { recorder: PlatformVoiceRecorder ->
        recorder.prepare()
      }
      Function("record") { recorder: PlatformVoiceRecorder, options: Map<String, Double> ->
        recorder.record(options["forDuration"] ?: 300.0)
      }
      AsyncFunction("stop") Coroutine { recorder: PlatformVoiceRecorder -> recorder.stop() }
      AsyncFunction("finishTranscription") Coroutine { recorder: PlatformVoiceRecorder ->
        recorder.finishTranscription()
      }
      Function("cancel") { recorder: PlatformVoiceRecorder -> recorder.cancel() }
      Function("getStatus") { recorder: PlatformVoiceRecorder -> recorder.status() }
      Function("getAvailableInputs") { recorder: PlatformVoiceRecorder -> recorder.inputs() }
      AsyncFunction("setInput") Coroutine { _: PlatformVoiceRecorder, _: String -> Unit }
      Function("cancelInputSelection") { _: PlatformVoiceRecorder -> Unit }
    }
  }

  private fun runOperation(
    id: Int,
    promise: Promise,
    errorCode: String,
    block: suspend () -> Any?
  ) {
    var result: Result<Any?>? = null
    val job = scope.launch(start = CoroutineStart.LAZY) {
      result = runCatching { block() }
    }
    synchronized(lock) {
      if (operation != null) {
        job.cancel()
        promise.reject("busy", "Another voice transcription is already active.", null)
        return
      }
      operation = id to job
    }
    job.invokeOnCompletion { cause ->
      synchronized(lock) { if (operation?.first == id) operation = null }
      val outcome = cause?.let { Result.failure<Any?>(it) } ?: result
        ?: Result.failure(CancellationException("Voice transcription was cancelled."))
      outcome.fold(
        onSuccess = { promise.resolve(it) },
        onFailure = { error ->
          val code = voiceTranscriptionErrorCode(error, errorCode)
          promise.reject(code, error.message, error)
        }
      )
    }
    job.start()
  }
}
