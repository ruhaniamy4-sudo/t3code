package expo.modules.t3voicetranscription

import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognitionSupport
import android.speech.RecognitionSupportCallback
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import expo.modules.audio.getMapFromDeviceInfo
import expo.modules.audio.recordingInputs
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.sharedobjects.SharedObject
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import kotlin.coroutines.resume
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull

internal const val ENGINE_MLKIT = "mlkit"
internal const val ENGINE_ANDROID_ON_DEVICE = "android-on-device"
internal const val ENGINE_ANDROID_PLATFORM = "android-platform"

private const val PROBE_TIMEOUT_MS = 3_000L
private const val FINALIZE_TIMEOUT_MS = 1_800L
private const val RESTART_DELAY_MS = 150L
private const val MAX_CONSECUTIVE_EMPTY_RESTARTS = 20

internal fun rmsToDecibels(rmsdB: Float): Double {
  if (!rmsdB.isFinite()) return -160.0
  val normalized = ((rmsdB.coerceIn(-2f, 10f) + 2f) / 12f).toDouble()
  return if (normalized <= 0.0) -60.0 else (-60.0 + normalized * 60.0).coerceIn(-60.0, 0.0)
}

internal fun mergeTranscriptSegments(segments: List<String>, partial: String): String {
  val parts = ArrayList<String>(segments.size + 1)
  for (segment in segments) {
    val trimmed = segment.trim()
    if (trimmed.isNotEmpty()) parts.add(trimmed)
  }
  val trimmedPartial = partial.trim()
  if (trimmedPartial.isNotEmpty()) parts.add(trimmedPartial)
  return parts.joinToString(" ")
}

internal fun matchSupportedLocaleTag(requested: String, candidates: List<String>): String? {
  if (candidates.isEmpty()) return null
  val normalized = requested.trim().replace('_', '-').lowercase(Locale.ROOT)
  candidates.firstOrNull {
    it.trim().replace('_', '-').lowercase(Locale.ROOT) == normalized
  }?.let { return it }
  val primary = normalized.substringBefore('-')
  return candidates.firstOrNull {
    it.trim().replace('_', '-').lowercase(Locale.ROOT).substringBefore('-') == primary
  }
}

internal fun mapSpeechRecognizerError(errorCode: Int): Pair<String, String> = when (errorCode) {
  SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ->
    "permission-denied" to "Microphone permission is required for voice input."
  SpeechRecognizer.ERROR_NO_MATCH,
  SpeechRecognizer.ERROR_SPEECH_TIMEOUT ->
    "no-speech" to "No speech was detected. Speak again and retry dictation."
  SpeechRecognizer.ERROR_NETWORK,
  SpeechRecognizer.ERROR_NETWORK_TIMEOUT,
  SpeechRecognizer.ERROR_SERVER ->
    "network" to
      "Speech recognition needs an internet connection or an installed offline language pack."
  SpeechRecognizer.ERROR_RECOGNIZER_BUSY ->
    "busy" to "Speech recognition is busy. Wait a moment and retry dictation."
  SpeechRecognizer.ERROR_AUDIO ->
    "audio" to "Could not capture audio from the microphone. Retry dictation."
  10 -> // ERROR_TOO_MANY_REQUESTS (API 33+)
    "quota" to "Speech recognition rate limit reached. Try again shortly."
  11 -> // ERROR_SERVER_DISCONNECTED (API 33+)
    "network" to "Speech recognition disconnected. Check your connection and retry."
  12, 13 -> // ERROR_LANGUAGE_NOT_SUPPORTED / ERROR_LANGUAGE_UNAVAILABLE (API 33+)
    "unsupported-locale" to "This speech language is not available on this device."
  else ->
    "transcription-failed" to "Voice transcription failed."
}

internal fun buildPlatformRecognitionIntent(
  locale: String,
  allowedSwitchLocales: List<String>,
  preferOffline: Boolean
): Intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
  putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
  putExtra(RecognizerIntent.EXTRA_LANGUAGE, locale)
  putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, locale)
  putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
  putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
  if (preferOffline) {
    putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
  }
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
    putExtra(
      RecognizerIntent.EXTRA_ENABLE_FORMATTING,
      RecognizerIntent.FORMATTING_OPTIMIZE_QUALITY
    )
  }
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
    allowedSwitchLocales.size > 1
  ) {
    putExtra(
      RecognizerIntent.EXTRA_ENABLE_LANGUAGE_SWITCH,
      RecognizerIntent.LANGUAGE_SWITCH_HIGH_PRECISION
    )
    putStringArrayListExtra(
      RecognizerIntent.EXTRA_LANGUAGE_SWITCH_ALLOWED_LANGUAGES,
      ArrayList(allowedSwitchLocales)
    )
  }
}

private val probeExecutor: Executor = Executors.newSingleThreadExecutor { runnable ->
  Thread(runnable, "t3-voice-probe").apply { isDaemon = true }
}

internal fun isOnlineSpeechRecognitionAvailable(context: Context): Boolean = runCatching {
  SpeechRecognizer.isRecognitionAvailable(context.applicationContext)
}.getOrDefault(false)

internal suspend fun isPlatformSpeechRecognitionAvailable(
  context: Context,
  candidates: List<String> = emptyList()
): Boolean {
  val appContext = context.applicationContext
  if (isOnlineSpeechRecognitionAvailable(appContext)) return true
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
    val onDevice = runCatching {
      SpeechRecognizer.isOnDeviceRecognitionAvailable(appContext)
    }.getOrDefault(false)
    if (onDevice) {
      if (candidates.isEmpty()) return true
      return findOnDeviceSpeechLocale(appContext, candidates, emptyList(), false) != null
    }
  }
  return false
}

internal suspend fun findOnDeviceSpeechLocale(
  context: Context,
  candidates: List<String>,
  allowedSwitchLocales: List<String>,
  multilingual: Boolean
): String? {
  if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return null
  val appContext = context.applicationContext
  val available = runCatching {
    SpeechRecognizer.isOnDeviceRecognitionAvailable(appContext)
  }.getOrDefault(false)
  if (!available) return null
  val mainHandler = Handler(Looper.getMainLooper())
  val probeIntent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
    putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
  }
  val support = withTimeoutOrNull(PROBE_TIMEOUT_MS) {
    suspendCancellableCoroutine<RecognitionSupport?> { cont ->
      mainHandler.post {
        val recognizer = runCatching {
          SpeechRecognizer.createOnDeviceSpeechRecognizer(appContext)
        }.getOrNull()
        if (recognizer == null) {
          if (cont.isActive) cont.resume(null)
          return@post
        }
        cont.invokeOnCancellation { mainHandler.post { runCatching { recognizer.destroy() } } }
        fun finish(result: RecognitionSupport?) {
          mainHandler.post { runCatching { recognizer.destroy() } }
          if (cont.isActive) cont.resume(result)
        }
        @Suppress("TooGenericExceptionCaught")
        try {
          recognizer.checkRecognitionSupport(
            probeIntent,
            probeExecutor,
            object : RecognitionSupportCallback {
              override fun onSupportResult(result: RecognitionSupport) = finish(result)
              override fun onError(error: Int) = finish(null)
            }
          )
        } catch (_: Throwable) {
          finish(null)
        }
      }
    }
  } ?: return null

  val installed = support.installedOnDeviceLanguages
  if (multilingual) {
    // On-device code-switching requires API 34+ and both Bengali & English installed on-device.
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return null
    val hasPrimary = allowedSwitchLocales.firstOrNull()?.let {
      matchSupportedLocaleTag(it, installed)
    } != null
    val hasEnglish = matchSupportedLocaleTag("en-US", installed) != null
    if (!hasPrimary || !hasEnglish) return null
  }
  for (candidate in candidates) {
    val matched = matchSupportedLocaleTag(candidate, installed)
    if (matched != null) return matched
  }
  return null
}

/**
 * Streams audio directly through Android's built-in SpeechRecognizer (on-device when installed,
 * otherwise free platform Google Speech Services) with continuous multi-utterance accumulation
 * and live partial transcripts.
 */
internal class PlatformVoiceRecorder(
  private val context: Context,
  appContext: AppContext,
  private val onPartialTranscript: (String) -> Unit,
  private val onRelease: (String) -> Unit
) : SharedObject(appContext) {
  val id = UUID.randomUUID().toString()
  private val mainHandler = Handler(Looper.getMainLooper())
  private val manager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
  private val lock = Any()

  @Volatile private var preparedLocale = "en-US"
  @Volatile private var preparedSwitchLocales: List<String> = emptyList()
  @Volatile private var useOnDevice = false
  @Volatile private var downgradedToOnlineSingleLocale = false
  @Volatile private var prepared = false
  @Volatile private var recording = false
  @Volatile private var stopping = false
  @Volatile private var cancelled = false
  @Volatile private var startElapsedMs = 0L
  @Volatile private var metering = -160.0
  @Volatile private var lastError: Throwable? = null

  private val segments = mutableListOf<String>()
  private var latestPartial = ""
  private var consecutiveEmptyErrors = 0
  private var consecutiveBusyErrors = 0
  private var recognizer: SpeechRecognizer? = null
  private var maxDurationRunnable: Runnable? = null
  private var restartRunnable: Runnable? = null
  private var resultDeferred: CompletableDeferred<String>? = null

  val uri: String? get() = null

  fun configure(locale: String, allowedSwitchLocales: List<String>, onDevice: Boolean) {
    preparedLocale = locale.ifBlank { Locale.getDefault().toLanguageTag() }
    preparedSwitchLocales = allowedSwitchLocales
    useOnDevice = onDevice
  }

  fun prepare() {
    synchronized(lock) {
      check(!recording) { "Another voice recording is active." }
      segments.clear()
      latestPartial = ""
      consecutiveEmptyErrors = 0
      consecutiveBusyErrors = 0
      downgradedToOnlineSingleLocale = false
      lastError = null
      stopping = false
      cancelled = false
      metering = -160.0
      startElapsedMs = 0L
      resultDeferred = CompletableDeferred()
      prepared = true
    }
  }

  fun record(maxSeconds: Double) {
    val deferred = synchronized(lock) {
      check(prepared) { "The microphone is not prepared." }
      recording = true
      stopping = false
      cancelled = false
      startElapsedMs = SystemClock.elapsedRealtime()
      resultDeferred ?: CompletableDeferred<String>().also { resultDeferred = it }
    }
    val durationMs = (maxSeconds.coerceIn(1.0, 300.0) * 1000.0).toLong()
    mainHandler.post {
      if (cancelled || stopping) return@post
      val stopAtLimit = Runnable {
        if (!recording || stopping || cancelled) return@Runnable
        initiateStop(emitFinishedStatus = true)
      }
      maxDurationRunnable = stopAtLimit
      mainHandler.postDelayed(stopAtLimit, durationMs)
      startRecognizerOnMain(deferred)
    }
  }

  suspend fun stop() {
    val deferred = synchronized(lock) {
      if (!recording && !prepared) return
      resultDeferred
    }
    mainHandler.post { initiateStop(emitFinishedStatus = false) }
    if (deferred != null) {
      val settled = withTimeoutOrNull(FINALIZE_TIMEOUT_MS) {
        runCatching { deferred.await() }
      }
      if (settled == null) {
        val fallback = synchronized(lock) { mergeTranscriptSegments(segments, latestPartial) }
        mainHandler.post { destroyRecognizerOnMain() }
        deferred.complete(fallback)
      }
    }
  }

  suspend fun finishTranscription(): String {
    val deferred = synchronized(lock) { resultDeferred }
      ?: throw VoiceTranscriptionException(
        "transcription-failed",
        "Voice transcription was not started."
      )
    return deferred.await()
  }

  fun cancel() {
    val deferred = synchronized(lock) {
      cancelled = true
      stopping = true
      recording = false
      prepared = false
      segments.clear()
      latestPartial = ""
      metering = -160.0
      resultDeferred
    }
    mainHandler.post { destroyRecognizerOnMain() }
    deferred?.completeExceptionally(CancellationException("Voice transcription was cancelled."))
  }

  fun status(): Map<String, Any?> {
    val isActive = recording && !stopping && !cancelled
    val elapsed = if (startElapsedMs > 0L) {
      (SystemClock.elapsedRealtime() - startElapsedMs).coerceAtLeast(0L)
    } else {
      0L
    }
    return mapOf(
      "canRecord" to prepared,
      "isRecording" to isActive,
      "durationMillis" to elapsed,
      "fileSize" to 0,
      "metering" to if (isActive) metering else -160.0,
      "mediaServicesDidReset" to false,
      "url" to null
    )
  }

  fun inputs() = recordingInputs(manager).let { inputs ->
    inputs.map { getMapFromDeviceInfo(it, inputs) }
  }

  private fun startRecognizerOnMain(deferred: CompletableDeferred<String>) {
    destroyRecognizerOnMain(keepTimers = true)
    if (cancelled || stopping) return

    val created = createPlatformSpeechRecognizer()
    if (created == null) {
      failSessionOnMain(
        deferred,
        VoiceTranscriptionException(
          "unavailable",
          "Voice transcription is not available on this device."
        )
      )
      return
    }

    recognizer = created
    created.setRecognitionListener(buildListener(deferred))
    val intent = buildPlatformRecognitionIntent(
      locale = preparedLocale,
      allowedSwitchLocales = preparedSwitchLocales,
      preferOffline = useOnDevice
    )
    @Suppress("TooGenericExceptionCaught")
    try {
      created.startListening(intent)
    } catch (error: Throwable) {
      failSessionOnMain(
        deferred,
        VoiceTranscriptionException(
          "transcription-failed",
          error.message ?: "Could not start speech recognition.",
          error
        )
      )
    }
  }

  private fun createPlatformSpeechRecognizer(): SpeechRecognizer? {
    val appContext = context.applicationContext
    return runCatching {
      if (useOnDevice && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        SpeechRecognizer.createOnDeviceSpeechRecognizer(appContext)
      } else {
        SpeechRecognizer.createSpeechRecognizer(appContext)
      }
    }.getOrNull()
  }

  private fun buildListener(deferred: CompletableDeferred<String>): RecognitionListener =
    object : RecognitionListener {
      override fun onReadyForSpeech(params: Bundle?) {
        consecutiveEmptyErrors = 0
        consecutiveBusyErrors = 0
      }

      override fun onBeginningOfSpeech() {
        consecutiveEmptyErrors = 0
        consecutiveBusyErrors = 0
      }

      override fun onRmsChanged(rmsdB: Float) {
        if (recording && !stopping && !cancelled) {
          metering = rmsToDecibels(rmsdB)
        }
      }

      override fun onBufferReceived(buffer: ByteArray?) = Unit
      override fun onEndOfSpeech() = Unit
      override fun onEvent(eventType: Int, params: Bundle?) = Unit

      override fun onPartialResults(partialResults: Bundle?) {
        handlePartialResults(partialResults)
      }

      override fun onResults(results: Bundle?) {
        handleFinalResults(results, deferred)
      }

      override fun onError(error: Int) {
        handleRecognitionError(error, deferred)
      }
    }

  private fun handlePartialResults(partialResults: Bundle?) {
    if (cancelled) return
    val text = partialResults
      ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
      ?.firstOrNull()
      ?.trim()
      .orEmpty()
    if (text.isEmpty()) return
    val combined = synchronized(lock) {
      latestPartial = text
      mergeTranscriptSegments(segments, latestPartial)
    }
    if (combined.isNotEmpty()) onPartialTranscript(combined)
  }

  private fun handleFinalResults(results: Bundle?, deferred: CompletableDeferred<String>) {
    if (cancelled) return
    val best = results
      ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
      ?.firstOrNull()
      ?.trim()
      .orEmpty()
    val combined = synchronized(lock) {
      if (best.isNotEmpty()) segments.add(best)
      latestPartial = ""
      mergeTranscriptSegments(segments, "")
    }
    if (combined.isNotEmpty()) onPartialTranscript(combined)
    if (stopping) {
      destroyRecognizerOnMain()
      recording = false
      deferred.complete(combined)
    } else if (recording) {
      scheduleRestartOnMain(deferred)
    }
  }

  private fun handleRecognitionError(error: Int, deferred: CompletableDeferred<String>) {
    if (cancelled) return
    val isEmptySilence = error == SpeechRecognizer.ERROR_NO_MATCH ||
      error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT
    if (stopping) {
      val accumulated = synchronized(lock) { mergeTranscriptSegments(segments, latestPartial) }
      destroyRecognizerOnMain()
      recording = false
      if (accumulated.isNotEmpty() || isEmptySilence) {
        deferred.complete(accumulated)
      } else {
        val (code, message) = mapSpeechRecognizerError(error)
        deferred.completeExceptionally(VoiceTranscriptionException(code, message))
      }
      return
    }
    if (isEmptySilence && recording) {
      val hasSavedSegments = synchronized(lock) {
        if (latestPartial.isNotBlank()) {
          segments.add(latestPartial)
          latestPartial = ""
        }
        segments.isNotEmpty()
      }
      consecutiveEmptyErrors += 1
      if (hasSavedSegments || consecutiveEmptyErrors <= MAX_CONSECUTIVE_EMPTY_RESTARTS) {
        scheduleRestartOnMain(deferred)
        return
      }
    }
    if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY && recording) {
      if (consecutiveBusyErrors < 3) {
        consecutiveBusyErrors += 1
        scheduleRestartOnMain(deferred, delayMs = 350L)
        return
      }
    }
    if (
      recording &&
      (error == 12 || error == 13 || (useOnDevice && error == SpeechRecognizer.ERROR_CLIENT))
    ) {
      if (
        !downgradedToOnlineSingleLocale &&
        (useOnDevice || preparedSwitchLocales.size > 1) &&
        isOnlineSpeechRecognitionAvailable(context)
      ) {
        downgradedToOnlineSingleLocale = true
        useOnDevice = false
        preparedSwitchLocales = emptyList()
        scheduleRestartOnMain(deferred, delayMs = 200L)
        return
      }
    }
    val (code, message) = mapSpeechRecognizerError(error)
    failSessionOnMain(deferred, VoiceTranscriptionException(code, message))
  }

  private fun scheduleRestartOnMain(
    deferred: CompletableDeferred<String>,
    delayMs: Long = RESTART_DELAY_MS
  ) {
    restartRunnable?.let { mainHandler.removeCallbacks(it) }
    val next = Runnable {
      if (!recording || stopping || cancelled) return@Runnable
      startRecognizerOnMain(deferred)
    }
    restartRunnable = next
    mainHandler.postDelayed(next, delayMs)
  }

  private fun initiateStop(emitFinishedStatus: Boolean) {
    stopping = true
    recording = false
    metering = -160.0
    maxDurationRunnable?.let { mainHandler.removeCallbacks(it) }
    maxDurationRunnable = null
    restartRunnable?.let { mainHandler.removeCallbacks(it) }
    restartRunnable = null

    val active = recognizer
    if (active != null) {
      runCatching { active.stopListening() }.onFailure {
        val fallback = synchronized(lock) { mergeTranscriptSegments(segments, latestPartial) }
        destroyRecognizerOnMain()
        resultDeferred?.complete(fallback)
      }
    } else {
      val fallback = synchronized(lock) { mergeTranscriptSegments(segments, latestPartial) }
      resultDeferred?.complete(fallback)
    }
    if (emitFinishedStatus) {
      emit(
        "recordingStatusUpdate",
        mapOf(
          "id" to id,
          "isFinished" to true,
          "hasError" to false,
          "error" to null,
          "url" to null
        )
      )
    }
  }

  private fun failSessionOnMain(deferred: CompletableDeferred<String>, error: Throwable) {
    lastError = error
    recording = false
    stopping = true
    metering = -160.0
    destroyRecognizerOnMain()
    deferred.completeExceptionally(error)
    emit(
      "recordingStatusUpdate",
      mapOf(
        "id" to id,
        "isFinished" to true,
        "hasError" to true,
        "error" to error.message,
        "url" to null
      )
    )
  }

  private fun destroyRecognizerOnMain(keepTimers: Boolean = false) {
    if (!keepTimers) {
      maxDurationRunnable?.let { mainHandler.removeCallbacks(it) }
      maxDurationRunnable = null
      restartRunnable?.let { mainHandler.removeCallbacks(it) }
      restartRunnable = null
    }
    val current = recognizer
    recognizer = null
    if (current != null) {
      runCatching { current.cancel() }
      runCatching { current.destroy() }
    }
  }

  override fun sharedObjectDidRelease() {
    super.sharedObjectDidRelease()
    cancel()
    onRelease(id)
  }
}
