package expo.modules.t3floatingbubble

import android.animation.ValueAnimator
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Outline
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.text.Editable
import android.text.InputType
import android.text.TextUtils
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewOutlineProvider
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.view.animation.PathInterpolator
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import kotlin.math.abs

private data class ChatPreviewMessage(
  val role: String,
  val text: String,
)

/**
 * Main-looper WindowManager overlay controller (`SYSTEM_ALERT_WINDOW`).
 * Messenger Chat Head-style overlay with:
 * - Direct main-looper WindowManager management (immune to Android 12-16 background `startService` bans)
 * - Last 2-3 recent messages preview inside the expanded card
 * - Compact dark inline Reply / New-Task `EditText` + Send button
 * - Dynamic `FLAG_NOT_FOCUSABLE` clearing while expanded/typing and restoration on collapse/hide
 */
object FloatingBubbleOverlayController {
  private val mainHandler = Handler(Looper.getMainLooper())

  private var appContext: Context? = null
  private var windowManager: WindowManager? = null
  private var bubbleContainer: FrameLayout? = null
  private var bubbleParams: WindowManager.LayoutParams? = null
  private var badgeText: TextView? = null
  private var bubbleCore: View? = null
  private var snapAnimator: ValueAnimator? = null

  private var cardContainer: LinearLayout? = null
  private var cardParams: WindowManager.LayoutParams? = null
  private var cardTitleText: TextView? = null
  private var cardSubtitleText: TextView? = null
  private var cardMessagesScroll: ScrollView? = null
  private var cardMessagesList: LinearLayout? = null
  private var cardReplyInput: EditText? = null
  private var cardSendButton: TextView? = null

  private var currentScheme: String = "t3code"
  private var currentTitle: String = "T3 Code"
  private var currentSubtitle: String = "Agents active"
  private var currentBadgeCount: Int = 0
  private var currentNeedsInput: Boolean = false
  private var currentDeepLinkPath: String? = null
  private var currentEnvironmentId: String? = null
  private var currentThreadId: String? = null
  private var currentManagerThreadId: String? = null
  private var currentTaskId: String? = null
  private var currentMessages: List<ChatPreviewMessage> = emptyList()
  private var optimisticUserMessage: ChatPreviewMessage? = null
  private var cardExpanded: Boolean = false
  private var isDocked: Boolean = false
  private var isDragging: Boolean = false
  private var lastWakeFingerprint: String? = null
  private var idleDockRunnable: Runnable? = null

  @Volatile
  var isShowing: Boolean = false
    private set

  @Volatile
  var liveReplyListener: ((Map<String, Any?>) -> Unit)? = null

  private const val PREFS_NAME = "t3-floating-bubble"
  private const val KEY_SNAPPED_RIGHT = "snapped_right"
  private const val KEY_Y_RATIO = "y_ratio"
  private const val KEY_PENDING_REPLIES = "pending_replies_json"
  private const val MAX_PENDING_REPLIES = 32
  private const val MAX_PREVIEW_MESSAGES = 3
  private const val IDLE_DOCK_DELAY_MS = 3500L
  private const val DOCKED_ALPHA = 0.45f
  private const val DOCKED_SCALE = 0.75f
  private const val DOCK_ANIM_MS = 320L
  private const val WAKE_ANIM_MS = 200L
  private const val EXPAND_ANIM_MS = 240L
  private const val COLLAPSE_ANIM_MS = 150L
  // Material 3 emphasized easing: quick start, long gentle settle, zero overshoot.
  private val EASE_EMPHASIZED = PathInterpolator(0.2f, 0f, 0f, 1f)
  private val EASE_ACCELERATE = PathInterpolator(0.3f, 0f, 1f, 1f)

  private const val COLOR_T3_BLUE = 0xFF2563EB.toInt()
  private const val COLOR_T3_BLUE_LIGHT = 0xFF3B82F6.toInt()
  private const val COLOR_T3_BLUE_DISABLED = 0xFF1E3A5F.toInt()
  private const val COLOR_T3_RING = 0xFF3B82F6.toInt()
  private const val COLOR_BUBBLE_DARK_BG = 0xFF0F172A.toInt()
  private const val COLOR_AMBER = 0xFFD97706.toInt()
  private const val COLOR_AMBER_DARK = 0xFFB45309.toInt()
  private const val COLOR_AMBER_RING = 0xFFF59E0B.toInt()
  // Fully opaque surfaces to prevent underlying app text bleed-through.
  private const val COLOR_CARD_BG = 0xFF0F172A.toInt()
  private const val COLOR_CARD_BORDER = 0xFF2563EB.toInt()
  private const val COLOR_CARD_EDGE = 0xFF1E293B.toInt()
  private const val COLOR_FEED_BG = 0xFF090F1C.toInt()
  private const val COLOR_FEED_BORDER = 0xFF1E293B.toInt()
  private const val COLOR_ASSISTANT_BUBBLE = 0xFF1E293B.toInt()
  private const val COLOR_ASSISTANT_TEXT = 0xFFF1F5F9.toInt()
  private const val COLOR_INPUT_BG = 0xFF1E293B.toInt()
  private const val COLOR_INPUT_BORDER = 0xFF334155.toInt()
  private const val COLOR_HINT_TEXT = 0xFF94A3B8.toInt()
  private const val COLOR_TEXT_MUTED = 0xFFCBD5E1.toInt()
  private const val COLOR_TEXT_SUCCESS = 0xFF34D399.toInt()
  private const val COLOR_MUTED_BTN = 0xFF334155.toInt()

  fun showOrUpdate(
    context: Context,
    scheme: String,
    title: String,
    subtitle: String,
    badgeCount: Int,
    needsInput: Boolean,
    deepLinkPath: String?,
    environmentId: String? = null,
    threadId: String? = null,
    managerThreadId: String? = null,
    taskId: String? = null,
    recentMessagesJson: String? = null,
  ): Boolean {
    val safeContext = context.applicationContext ?: context
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !Settings.canDrawOverlays(safeContext)) {
      hide()
      return false
    }
    mainHandler.post {
      guarded("showOrUpdate") {
        applyShowOrUpdate(
          context = safeContext,
          scheme = scheme,
          title = title,
          subtitle = subtitle,
          badgeCount = badgeCount,
          needsInput = needsInput,
          deepLinkPath = deepLinkPath,
          environmentId = environmentId,
          threadId = threadId,
          managerThreadId = managerThreadId,
          taskId = taskId,
          recentMessagesJson = recentMessagesJson,
        )
      }
    }
    return true
  }

  fun hide() {
    mainHandler.post {
      guarded("hide") { teardownOverlay() }
    }
  }

  /** Overlay work must never take the app down: a failed frame is dropped, not fatal. */
  private inline fun guarded(label: String, block: () -> Unit) {
    try {
      block()
    } catch (t: Throwable) {
      android.util.Log.w("T3FloatingBubble", "overlay $label failed", t)
    }
  }

  /** Updates only views that are still attached; a detached view throws in WindowManager. */
  private fun safeUpdateLayout(view: View?, params: WindowManager.LayoutParams?) {
    val wm = windowManager ?: return
    if (view == null || params == null || !view.isAttachedToWindow) return
    try {
      wm.updateViewLayout(view, params)
    } catch (_: Throwable) {
      // The window was removed between the check and the update.
    }
  }

  private fun safeRemoveView(view: View?) {
    val wm = windowManager ?: return
    if (view == null) return
    view.animate().cancel()
    if (!view.isAttachedToWindow && view.parent == null) return
    try {
      wm.removeViewImmediate(view)
    } catch (_: Throwable) {
      // Already removed.
    }
  }

  /** Strips inline markdown so the chat head preview reads as plain sentences. */
  internal fun stripMarkdown(raw: String): String {
    var text = raw
    text = text.replace(Regex("```[a-zA-Z0-9_-]*"), " ")
    text = text.replace(Regex("!\\[([^\\]]*)]\\([^)]*\\)"), "$1")
    text = text.replace(Regex("\\[([^\\]]+)]\\([^)]*\\)"), "$1")
    text = text.replace(Regex("(?m)^\\s{0,3}#{1,6}\\s+"), "")
    text = text.replace(Regex("(?m)^\\s{0,3}>\\s?"), "")
    text = text.replace(Regex("(?m)^\\s*[-*+]\\s+"), "• ")
    text = text.replace("**", "").replace("__", "").replace("~~", "").replace("`", "")
    text = text.replace(Regex("(?<![\\w*])\\*(?!\\s)([^*\\n]+?)\\*(?![\\w*])"), "$1")
    text = text.replace(Regex("\\s+"), " ")
    return text.trim()
  }

  @Synchronized
  fun consumePendingReplies(context: Context): List<Map<String, Any?>> {
    val safeContext = context.applicationContext ?: context
    val prefs = safeContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val raw = prefs.getString(KEY_PENDING_REPLIES, null) ?: return emptyList()
    prefs.edit().remove(KEY_PENDING_REPLIES).apply()
    val result = mutableListOf<Map<String, Any?>>()
    runCatching {
      val array = JSONArray(raw)
      for (i in 0 until array.length()) {
        val obj = array.optJSONObject(i) ?: continue
        val map = mutableMapOf<String, Any?>()
        val keys = obj.keys()
        while (keys.hasNext()) {
          val k = keys.next()
          map[k] = if (obj.isNull(k)) null else obj.get(k)
        }
        result.add(map)
      }
    }
    return result
  }

  @Synchronized
  private fun enqueuePendingReply(context: Context, payload: Map<String, Any?>) {
    val safeContext = context.applicationContext ?: context
    val prefs = safeContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val existing = runCatching {
      JSONArray(prefs.getString(KEY_PENDING_REPLIES, null) ?: "[]")
    }.getOrDefault(JSONArray())
    val obj = JSONObject()
    for ((k, v) in payload) {
      obj.put(k, v ?: JSONObject.NULL)
    }
    existing.put(obj)
    val trimmed = JSONArray()
    val start = (existing.length() - MAX_PENDING_REPLIES).coerceAtLeast(0)
    for (i in start until existing.length()) {
      trimmed.put(existing.get(i))
    }
    prefs.edit().putString(KEY_PENDING_REPLIES, trimmed.toString()).apply()
  }

  private fun parseRecentMessages(rawJson: String?): List<ChatPreviewMessage> {
    if (rawJson.isNullOrBlank()) return emptyList()
    val parsed = mutableListOf<ChatPreviewMessage>()
    runCatching {
      val array = JSONArray(rawJson)
      for (i in 0 until array.length()) {
        val obj = array.optJSONObject(i) ?: continue
        val role = obj.optString("role", "assistant").trim().lowercase()
        val text = stripMarkdown(obj.optString("text", ""))
        if (text.isNotEmpty()) {
          parsed.add(
            ChatPreviewMessage(
              role = if (role == "user") "user" else "assistant",
              text = text.take(240),
            ),
          )
        }
      }
    }
    return parsed.takeLast(MAX_PREVIEW_MESSAGES)
  }

  private fun parseDeepLinkThreadRef(path: String?): Pair<String, String>? {
    if (path.isNullOrBlank()) return null
    val clean = path.trim().removePrefix("/")
    val parts = clean.split("/")
    if (parts.size < 3 || parts[0] != "threads") return null
    val env = Uri.decode(parts[1]).trim()
    val thread = Uri.decode(parts[2]).trim()
    if (env.isEmpty() || thread.isEmpty()) return null
    return env to thread
  }

  private fun resolveReplyTarget(): Pair<String, String>? {
    val env = currentEnvironmentId?.takeIf { it.isNotBlank() }
    val thread = currentThreadId?.takeIf { it.isNotBlank() }
    if (env != null && thread != null) return env to thread
    return parseDeepLinkThreadRef(currentDeepLinkPath)
  }

  private fun applyShowOrUpdate(
    context: Context,
    scheme: String,
    title: String,
    subtitle: String,
    badgeCount: Int,
    needsInput: Boolean,
    deepLinkPath: String?,
    environmentId: String?,
    threadId: String?,
    managerThreadId: String?,
    taskId: String?,
    recentMessagesJson: String?,
  ) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !Settings.canDrawOverlays(context)) {
      teardownOverlay()
      return
    }
    appContext = context
    if (windowManager == null) {
      windowManager = context.getSystemService(Context.WINDOW_SERVICE) as? WindowManager
    }

    currentScheme = scheme.takeIf { it.isNotBlank() } ?: "t3code"
    currentTitle = title.takeIf { it.isNotBlank() } ?: "T3 Code"
    currentSubtitle = subtitle
    currentBadgeCount = badgeCount.coerceAtLeast(0)
    currentNeedsInput = needsInput
    currentDeepLinkPath = deepLinkPath?.takeIf { it.isNotBlank() }
    val parsedFromPath = parseDeepLinkThreadRef(currentDeepLinkPath)
    val nextEnvId = environmentId?.takeIf { it.isNotBlank() } ?: parsedFromPath?.first
    val nextThreadId = threadId?.takeIf { it.isNotBlank() } ?: parsedFromPath?.second
    if (nextThreadId != currentThreadId) {
      optimisticUserMessage = null
    }
    currentEnvironmentId = nextEnvId
    currentThreadId = nextThreadId
    currentManagerThreadId = managerThreadId?.takeIf { it.isNotBlank() }
    currentTaskId = taskId?.takeIf { it.isNotBlank() }

    val wasShowing = isShowing
    val incomingMessages = parseRecentMessages(recentMessagesJson)
    if (incomingMessages.isNotEmpty() || recentMessagesJson != null) {
      currentMessages = incomingMessages
      val pendingOpt = optimisticUserMessage
      if (pendingOpt != null && incomingMessages.any { it.role == "user" && it.text == pendingOpt.text }) {
        optimisticUserMessage = null
      }
    }

    val lastMsg = currentMessages.lastOrNull()
    val wakeFingerprint =
      "$currentTitle|$currentSubtitle|$currentBadgeCount|$currentNeedsInput|${lastMsg?.role}|${lastMsg?.text}"
    val shouldWake = !wasShowing || wakeFingerprint != lastWakeFingerprint
    lastWakeFingerprint = wakeFingerprint

    ensureBubbleView(context)
    refreshBubbleVisuals(context)
    if (cardExpanded) {
      refreshCardVisuals(context)
    }
    if (shouldWake) {
      wakeBubble(context, rescheduleIdle = !cardExpanded)
    }
  }

  private fun dp(context: Context, value: Int): Int =
    TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      context.resources.displayMetrics,
    ).toInt()

  private fun screenWidthPx(context: Context): Int = context.resources.displayMetrics.widthPixels

  private fun screenHeightPx(context: Context): Int = context.resources.displayMetrics.heightPixels

  private fun overlayWindowType(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    } else {
      @Suppress("DEPRECATION")
      WindowManager.LayoutParams.TYPE_PHONE
    }

  private fun ensureBubbleView(context: Context) {
    if (bubbleContainer != null) return
    val wm = windowManager ?: return

    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val bubbleSize = dp(context, 56)
    val marginPx = dp(context, 10)
    val savedRight = prefs.getBoolean(KEY_SNAPPED_RIGHT, true)
    val savedYRatio = prefs.getFloat(KEY_Y_RATIO, 0.22f).coerceIn(0.10f, 0.78f)
    val startX = if (savedRight) screenWidthPx(context) - bubbleSize - marginPx else marginPx
    val startY = (screenHeightPx(context) * savedYRatio).toInt()

    val root = FrameLayout(context)
    val core = FrameLayout(context)
    val coreSize = dp(context, 48)
    val coreBg = GradientDrawable().apply {
      shape = GradientDrawable.OVAL
      setColor(COLOR_BUBBLE_DARK_BG)
      setStroke(dp(context, 2), COLOR_T3_RING)
    }
    core.background = coreBg
    core.elevation = dp(context, 6).toFloat()
    core.outlineProvider = object : ViewOutlineProvider() {
      override fun getOutline(view: View, outline: Outline) {
        outline.setOval(0, 0, view.width, view.height)
      }
    }
    core.clipToOutline = true

    val foregroundIconRes = context.resources.getIdentifier(
      "ic_launcher_foreground",
      "mipmap",
      context.packageName,
    )
    val roundIconRes = context.resources.getIdentifier(
      "ic_launcher_round",
      "mipmap",
      context.packageName,
    )
    val logoDrawable = when {
      foregroundIconRes != 0 -> runCatching { context.getDrawable(foregroundIconRes) }.getOrNull()
      roundIconRes != 0 -> runCatching { context.getDrawable(roundIconRes) }.getOrNull()
      else -> runCatching { context.packageManager.getApplicationIcon(context.packageName) }.getOrNull()
    }
    if (logoDrawable != null) {
      val logoImage = ImageView(context).apply {
        setImageDrawable(logoDrawable)
        scaleType = ImageView.ScaleType.FIT_CENTER
        // Adaptive icon foreground has a 108dp canvas with the T3 emblem centered in ~48% width.
        val logoScale = if (foregroundIconRes != 0) 1.38f else 0.92f
        scaleX = logoScale
        scaleY = logoScale
      }
      core.addView(
        logoImage,
        FrameLayout.LayoutParams(
          FrameLayout.LayoutParams.MATCH_PARENT,
          FrameLayout.LayoutParams.MATCH_PARENT,
          Gravity.CENTER,
        ),
      )
    } else {
      val glyph = TextView(context).apply {
        text = "T3"
        setTextColor(Color.WHITE)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        typeface = Typeface.DEFAULT_BOLD
        gravity = Gravity.CENTER
      }
      core.addView(
        glyph,
        FrameLayout.LayoutParams(
          FrameLayout.LayoutParams.MATCH_PARENT,
          FrameLayout.LayoutParams.MATCH_PARENT,
        ),
      )
    }

    val coreParams = FrameLayout.LayoutParams(coreSize, coreSize, Gravity.CENTER)
    root.addView(core, coreParams)

    val badge = TextView(context).apply {
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      setPadding(dp(context, 5), dp(context, 1), dp(context, 5), dp(context, 1))
      visibility = View.GONE
    }
    val badgeParams = FrameLayout.LayoutParams(
      FrameLayout.LayoutParams.WRAP_CONTENT,
      FrameLayout.LayoutParams.WRAP_CONTENT,
      Gravity.TOP or Gravity.END,
    )
    root.addView(badge, badgeParams)

    val params = WindowManager.LayoutParams(
      bubbleSize,
      bubbleSize,
      overlayWindowType(),
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.START
      x = startX
      y = startY
    }

    attachDragAndTapHandler(context, root, params, bubbleSize, marginPx)

    try {
      root.alpha = 0f
      root.scaleX = 0.85f
      root.scaleY = 0.85f
      wm.addView(root, params)
      root.animate()
        .alpha(1f)
        .scaleX(1f)
        .scaleY(1f)
        .setDuration(180L)
        .setInterpolator(DecelerateInterpolator())
        .start()
      bubbleContainer = root
      bubbleParams = params
      bubbleCore = core
      badgeText = badge
      isShowing = true
    } catch (_: Exception) {
      isShowing = false
    }
  }

  private fun attachDragAndTapHandler(
    context: Context,
    view: View,
    params: WindowManager.LayoutParams,
    bubbleSize: Int,
    marginPx: Int,
  ) {
    var downRawX = 0f
    var downRawY = 0f
    var startX = 0
    var startY = 0
    var moved = false
    val touchSlopPx = dp(context, 8)

    view.setOnTouchListener { _, event ->
      val wm = windowManager ?: return@setOnTouchListener false
      if (!view.isAttachedToWindow) return@setOnTouchListener false
      try {
      when (event.action) {
        MotionEvent.ACTION_DOWN -> {
          isDragging = true
          snapAnimator?.cancel()
          wakeBubble(context, rescheduleIdle = false)
          downRawX = event.rawX
          downRawY = event.rawY
          startX = params.x
          startY = params.y
          moved = false
          true
        }
        MotionEvent.ACTION_MOVE -> {
          val dx = (event.rawX - downRawX).toInt()
          val dy = (event.rawY - downRawY).toInt()
          if (!moved && (abs(dx) > touchSlopPx || abs(dy) > touchSlopPx)) {
            moved = true
            collapseCard()
          }
          if (moved) {
            val minY = dp(context, 48)
            val maxY = (screenHeightPx(context) - bubbleSize - dp(context, 48)).coerceAtLeast(minY)
            params.x =
              (startX + dx).coerceIn(0, (screenWidthPx(context) - bubbleSize).coerceAtLeast(0))
            params.y = (startY + dy).coerceIn(minY, maxY)
            safeUpdateLayout(view, params)
          }
          true
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          isDragging = false
          if (event.action == MotionEvent.ACTION_UP && !moved) {
            toggleCard(context)
          } else {
            val snapRight = params.x + bubbleSize / 2 >= screenWidthPx(context) / 2
            val targetX = if (snapRight) {
              (screenWidthPx(context) - bubbleSize - marginPx).coerceAtLeast(marginPx)
            } else {
              marginPx
            }
            animateSnapX(wm, view, params, targetX)
            val ratio = params.y.toFloat() / screenHeightPx(context).coerceAtLeast(1).toFloat()
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
              .putBoolean(KEY_SNAPPED_RIGHT, snapRight)
              .putFloat(KEY_Y_RATIO, ratio.coerceIn(0.10f, 0.78f))
              .apply()
            scheduleIdleDock(context)
          }
          true
        }
        else -> false
      }
      } catch (t: Throwable) {
        android.util.Log.w("T3FloatingBubble", "touch handling failed", t)
        isDragging = false
        true
      }
    }
  }

  private fun cancelIdleDock() {
    idleDockRunnable?.let { mainHandler.removeCallbacks(it) }
    idleDockRunnable = null
  }

  private fun scheduleIdleDock(context: Context) {
    cancelIdleDock()
    if (!isShowing || cardExpanded || isDragging) return
    val runnable = Runnable {
      guarded("dock") { dockBubble(context) }
    }
    idleDockRunnable = runnable
    mainHandler.postDelayed(runnable, IDLE_DOCK_DELAY_MS)
  }

  private fun dockBubble(context: Context) {
    if (!isShowing || cardExpanded || isDragging) return
    val wm = windowManager ?: return
    val bubble = bubbleContainer ?: return
    val params = bubbleParams ?: return
    if (!bubble.isAttachedToWindow) return

    isDocked = true
    val bubbleSize = dp(context, 56)
    val screenW = screenWidthPx(context)
    val snappedRight =
      context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getBoolean(KEY_SNAPPED_RIGHT, true)
    // Tuck smoothly to the screen edge while keeping the scaled bubble easy to tap.
    val edgeTuckPx = dp(context, 8)
    val dockedX = if (snappedRight) {
      (screenW - bubbleSize + edgeTuckPx).coerceAtLeast(0)
    } else {
      -edgeTuckPx
    }

    bubble.animate().cancel()
    bubble.animate()
      .alpha(DOCKED_ALPHA)
      .scaleX(DOCKED_SCALE)
      .scaleY(DOCKED_SCALE)
      .setDuration(DOCK_ANIM_MS)
      .setInterpolator(EASE_EMPHASIZED)
      .start()
    animateSnapX(wm, bubble, params, dockedX, durationMs = DOCK_ANIM_MS)
  }

  private fun wakeBubble(context: Context, rescheduleIdle: Boolean) {
    cancelIdleDock()
    val wm = windowManager
    val bubble = bubbleContainer
    val params = bubbleParams
    if (bubble != null) {
      bubble.animate().cancel()
      bubble.animate()
        .alpha(1f)
        .scaleX(1f)
        .scaleY(1f)
        .setDuration(WAKE_ANIM_MS)
        .setInterpolator(EASE_EMPHASIZED)
        .start()
    }
    if (isDocked && wm != null && bubble != null && params != null) {
      isDocked = false
      val bubbleSize = dp(context, 56)
      val marginPx = dp(context, 10)
      val snappedRight =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getBoolean(KEY_SNAPPED_RIGHT, true)
      val activeX = if (snappedRight) {
        (screenWidthPx(context) - bubbleSize - marginPx).coerceAtLeast(marginPx)
      } else {
        marginPx
      }
      animateSnapX(wm, bubble, params, activeX, durationMs = WAKE_ANIM_MS)
    } else {
      isDocked = false
    }
    if (rescheduleIdle && !cardExpanded && !isDragging) {
      scheduleIdleDock(context)
    }
  }

  private fun animateSnapX(
    wm: WindowManager,
    view: View,
    params: WindowManager.LayoutParams,
    targetX: Int,
    durationMs: Long = 180L,
  ) {
    snapAnimator?.cancel()
    val fromX = params.x
    if (fromX == targetX) return
    snapAnimator = ValueAnimator.ofInt(fromX, targetX).apply {
      duration = durationMs
      interpolator = EASE_EMPHASIZED
      addUpdateListener { anim ->
        if (bubbleContainer !== view || !view.isAttachedToWindow) {
          anim.cancel()
          return@addUpdateListener
        }
        params.x = anim.animatedValue as Int
        safeUpdateLayout(view, params)
      }
      start()
    }
  }

  private fun refreshBubbleVisuals(context: Context) {
    val coreBg = GradientDrawable().apply {
      shape = GradientDrawable.OVAL
      setColor(COLOR_BUBBLE_DARK_BG)
      setStroke(dp(context, 2), if (currentNeedsInput) COLOR_AMBER_RING else COLOR_T3_RING)
    }
    bubbleCore?.background = coreBg

    val badge = badgeText ?: return
    if (currentBadgeCount > 0) {
      badge.text = if (currentBadgeCount > 99) "99+" else currentBadgeCount.toString()
      badge.background = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(context, 9).toFloat()
        setColor(if (currentNeedsInput) COLOR_AMBER_DARK else COLOR_T3_BLUE_LIGHT)
        setStroke(dp(context, 1), Color.WHITE)
      }
      badge.visibility = View.VISIBLE
    } else {
      badge.visibility = View.GONE
    }
  }

  private fun toggleCard(context: Context) {
    if (cardExpanded) {
      collapseCard()
    } else {
      wakeBubble(context, rescheduleIdle = false)
      expandCard(context)
    }
  }

  private fun setCardFocusable(focusable: Boolean) {
    val card = cardContainer ?: return
    val params = cardParams ?: return
    if (!card.isAttachedToWindow) return
    val nextFlags = if (focusable) {
      (params.flags and WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE.inv()) or
        WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
    } else {
      params.flags or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
    }
    if (params.flags != nextFlags) {
      params.flags = nextFlags
      safeUpdateLayout(card, params)
    }
  }

  private fun focusReplyInput(context: Context, input: EditText) {
    if (!input.isAttachedToWindow) return
    setCardFocusable(true)
    input.isFocusable = true
    input.isFocusableInTouchMode = true
    input.requestFocus()
    mainHandler.post {
      guarded("showIme") {
        if (input.isAttachedToWindow) {
          val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
          imm?.showSoftInput(input, InputMethodManager.SHOW_IMPLICIT)
        }
      }
    }
  }

  private fun hideSoftKeyboard(context: Context?, view: View?) {
    if (context == null || view == null) return
    val token = view.windowToken ?: return
    val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
    runCatching { imm?.hideSoftInputFromWindow(token, 0) }
  }

  private fun updateSendButtonState(context: Context) {
    val button = cardSendButton ?: return
    val text = cardReplyInput?.text?.toString()?.trim().orEmpty()
    val canSend = text.isNotEmpty() && resolveReplyTarget() != null
    button.isEnabled = canSend
    button.alpha = if (canSend) 1f else 0.5f
    button.background = GradientDrawable().apply {
      shape = GradientDrawable.RECTANGLE
      cornerRadius = dp(context, 20).toFloat()
      setColor(if (canSend) COLOR_T3_BLUE else COLOR_T3_BLUE_DISABLED)
    }
  }

  private fun renderMessagesPreview(context: Context) {
    val list = cardMessagesList ?: return
    list.removeAllViews()

    val displayed = buildList {
      addAll(currentMessages)
      val opt = optimisticUserMessage
      if (opt != null && none { it.role == "user" && it.text == opt.text }) {
        add(opt)
      }
    }.takeLast(MAX_PREVIEW_MESSAGES)

    if (displayed.isEmpty()) {
      val emptyHint = TextView(context).apply {
        text = "No recent messages yet. Send a reply or new task below."
        setTextColor(COLOR_HINT_TEXT)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
        setPadding(dp(context, 4), dp(context, 6), dp(context, 4), dp(context, 6))
      }
      list.addView(emptyHint)
      return
    }

    for ((index, msg) in displayed.withIndex()) {
      val isUser = msg.role == "user"
      val row = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = if (isUser) Gravity.END else Gravity.START
      }
      val bubble = TextView(context).apply {
        text = msg.text
        setTextColor(if (isUser) Color.WHITE else COLOR_ASSISTANT_TEXT)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
        setLineSpacing(dp(context, 2).toFloat(), 1f)
        maxLines = 4
        ellipsize = TextUtils.TruncateAt.END
        setPadding(dp(context, 12), dp(context, 8), dp(context, 12), dp(context, 8))
        background = GradientDrawable().apply {
          shape = GradientDrawable.RECTANGLE
          val r = dp(context, 16).toFloat()
          val tail = dp(context, 6).toFloat()
          // Messenger-style: the corner nearest the sender is tighter.
          cornerRadii = if (isUser) {
            floatArrayOf(r, r, r, r, tail, tail, r, r)
          } else {
            floatArrayOf(r, r, r, r, r, r, tail, tail)
          }
          setColor(if (isUser) COLOR_T3_BLUE else COLOR_ASSISTANT_BUBBLE)
        }
      }
      val maxBubbleWidth = dp(context, 236)
      bubble.maxWidth = maxBubbleWidth
      row.addView(
        bubble,
        LinearLayout.LayoutParams(
          LinearLayout.LayoutParams.WRAP_CONTENT,
          LinearLayout.LayoutParams.WRAP_CONTENT,
        ),
      )
      list.addView(
        row,
        LinearLayout.LayoutParams(
          LinearLayout.LayoutParams.MATCH_PARENT,
          LinearLayout.LayoutParams.WRAP_CONTENT,
        ).apply {
          if (index > 0) topMargin = dp(context, 8)
        },
      )
    }

    cardMessagesScroll?.post {
      cardMessagesScroll?.fullScroll(View.FOCUS_DOWN)
    }
  }

  private fun submitInlineReply(context: Context) {
    val input = cardReplyInput ?: return
    val text = input.text?.toString()?.trim().orEmpty()
    if (text.isEmpty()) return
    val target = resolveReplyTarget() ?: return

    val payload = linkedMapOf<String, Any?>(
      "id" to "bubble-reply-${UUID.randomUUID()}",
      "kind" to "reply",
      "environmentId" to target.first,
      "threadId" to target.second,
      "managerThreadId" to currentManagerThreadId,
      "taskId" to currentTaskId,
      "text" to text,
    )

    val listener = liveReplyListener
    if (listener != null) {
      runCatching { listener.invoke(payload) }.onFailure {
        enqueuePendingReply(context, payload)
      }
    } else {
      enqueuePendingReply(context, payload)
    }

    optimisticUserMessage = ChatPreviewMessage(role = "user", text = stripMarkdown(text).take(240))
    input.setText("")
    hideSoftKeyboard(context, input)
    cardSubtitleText?.setTextColor(COLOR_TEXT_SUCCESS)
    cardSubtitleText?.text = "Sent · waiting for reply…"
    renderMessagesPreview(context)
    updateSendButtonState(context)
  }

  private fun expandCard(context: Context) {
    val wm = windowManager ?: return
    if (cardContainer != null) {
      refreshCardVisuals(context)
      return
    }

    val cardWidth =
      dp(context, 312).coerceAtMost((screenWidthPx(context) - dp(context, 20)).coerceAtLeast(dp(context, 220)))
    val card = object : LinearLayout(context) {
      override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_UP) {
          collapseCard()
          return true
        }
        return super.dispatchKeyEvent(event)
      }
    }.apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(context, 16), dp(context, 14), dp(context, 16), dp(context, 14))
      background = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(context, 24).toFloat()
        setColor(COLOR_CARD_BG)
        setStroke(dp(context, 1), COLOR_CARD_EDGE)
      }
      elevation = dp(context, 16).toFloat()
      clipToOutline = true
    }

    val headerRow = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }
    val title = TextView(context).apply {
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f)
      typeface = Typeface.DEFAULT_BOLD
      maxLines = 1
      ellipsize = TextUtils.TruncateAt.END
    }
    val closeButton = TextView(context).apply {
      text = "✕"
      setTextColor(COLOR_HINT_TEXT)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      gravity = Gravity.CENTER
      background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(COLOR_INPUT_BG)
      }
      setOnClickListener { guarded("close") { collapseCard() } }
    }
    headerRow.addView(
      title,
      LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f),
    )
    headerRow.addView(
      closeButton,
      LinearLayout.LayoutParams(dp(context, 26), dp(context, 26)).apply {
        marginStart = dp(context, 8)
      },
    )

    val subtitle = TextView(context).apply {
      setTextColor(COLOR_TEXT_MUTED)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
      maxLines = 1
      ellipsize = TextUtils.TruncateAt.END
      setPadding(0, dp(context, 2), 0, dp(context, 10))
    }

    // Messenger Chat Head recent messages preview container (last 2-3 messages)
    val messagesFrame = FrameLayout(context).apply {
      background = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(context, 18).toFloat()
        setColor(COLOR_FEED_BG)
      }
      setPadding(dp(context, 10), dp(context, 10), dp(context, 10), dp(context, 10))
    }
    val messagesScroll = object : ScrollView(context) {
      override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val maxHeight = dp(context, 152)
        val clampedSpec = MeasureSpec.makeMeasureSpec(maxHeight, MeasureSpec.AT_MOST)
        super.onMeasure(widthMeasureSpec, clampedSpec)
      }
    }.apply {
      isVerticalScrollBarEnabled = true
      overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
    }
    val messagesList = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
    }
    messagesScroll.addView(
      messagesList,
      FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.WRAP_CONTENT,
      ),
    )
    messagesFrame.addView(
      messagesScroll,
      FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT,
        FrameLayout.LayoutParams.WRAP_CONTENT,
      ),
    )

    // Compact dark inline Reply / New-Task row
    val replyRow = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
      setPadding(0, dp(context, 12), 0, dp(context, 10))
    }
    val replyInput = EditText(context).apply {
      hint = "Reply / New task..."
      setHintTextColor(COLOR_HINT_TEXT)
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      isSingleLine = false
      maxLines = 3
      minHeight = dp(context, 40)
      setPadding(dp(context, 14), dp(context, 8), dp(context, 14), dp(context, 8))
      inputType =
        InputType.TYPE_CLASS_TEXT or
          InputType.TYPE_TEXT_FLAG_CAP_SENTENCES or
          InputType.TYPE_TEXT_FLAG_AUTO_CORRECT
      setHorizontallyScrolling(false)
      imeOptions = EditorInfo.IME_ACTION_SEND or EditorInfo.IME_FLAG_NO_EXTRACT_UI
      background = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(context, 20).toFloat()
        setColor(COLOR_INPUT_BG)
        setStroke(dp(context, 1), COLOR_INPUT_BORDER)
      }
      setOnClickListener { guarded("focus") { focusReplyInput(context, this) } }
      setOnFocusChangeListener { _, hasFocus ->
        if (hasFocus) {
          guarded("focus") { focusReplyInput(context, this) }
        }
      }
      setOnEditorActionListener { _, actionId, event ->
        val isSendAction =
          actionId == EditorInfo.IME_ACTION_SEND ||
            (event != null &&
              event.keyCode == KeyEvent.KEYCODE_ENTER &&
              event.action == KeyEvent.ACTION_DOWN)
        if (isSendAction) {
          guarded("send") { submitInlineReply(context) }
          true
        } else {
          false
        }
      }
      addTextChangedListener(
        object : TextWatcher {
          override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
          override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
          override fun afterTextChanged(s: Editable?) {
            updateSendButtonState(context)
          }
        },
      )
    }
    val sendButton = createPillButton(context, "Send", COLOR_T3_BLUE_DISABLED, Color.WHITE) {
      submitInlineReply(context)
    }.apply {
      gravity = Gravity.CENTER
      minHeight = dp(context, 40)
      setPadding(dp(context, 16), dp(context, 8), dp(context, 16), dp(context, 8))
    }

    replyRow.addView(
      replyInput,
      LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
        marginEnd = dp(context, 8)
      },
    )
    replyRow.addView(
      sendButton,
      LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      ),
    )

    val actionsRow = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.END
    }

    val hideButton = createPillButton(context, "Hide", Color.TRANSPARENT, COLOR_TEXT_MUTED, COLOR_INPUT_BORDER) {
      teardownOverlay()
    }
    val openButton = createPillButton(context, "Open T3", COLOR_T3_BLUE, Color.WHITE) {
      collapseCard()
      openAppDeepLink(context)
    }
    actionsRow.addView(
      hideButton,
      LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      ).apply { marginEnd = dp(context, 6) },
    )
    actionsRow.addView(
      openButton,
      LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      ),
    )

    card.addView(headerRow)
    card.addView(subtitle)
    card.addView(
      messagesFrame,
      LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      ),
    )
    card.addView(replyRow)
    card.addView(actionsRow)

    val bParams = bubbleParams
    val cardX = ((screenWidthPx(context) - cardWidth) / 2).coerceAtLeast(dp(context, 10))
    // Keep expanded Chat Head in upper portion of screen so the IME keyboard never covers it.
    val baseY = (bParams?.y ?: dp(context, 80)) + dp(context, 62)
    val maxUpperY = (screenHeightPx(context) * 0.24f).toInt().coerceAtLeast(dp(context, 56))
    val clampedY = baseY.coerceIn(dp(context, 48), maxUpperY)

    // Clear FLAG_NOT_FOCUSABLE while expanded so the inline EditText opens the IME keyboard cleanly.
    val params = WindowManager.LayoutParams(
      cardWidth,
      WindowManager.LayoutParams.WRAP_CONTENT,
      overlayWindowType(),
      WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.START
      x = cardX
      y = clampedY
      softInputMode =
        WindowManager.LayoutParams.SOFT_INPUT_STATE_UNCHANGED or
          WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
    }

    try {
      card.alpha = 0f
      card.scaleX = 0.92f
      card.scaleY = 0.92f
      card.translationY = -dp(context, 8).toFloat()
      card.pivotX = cardWidth / 2f
      card.pivotY = 0f
      wm.addView(card, params)
      card.animate()
        .alpha(1f)
        .scaleX(1f)
        .scaleY(1f)
        .translationY(0f)
        .setDuration(EXPAND_ANIM_MS)
        .setInterpolator(EASE_EMPHASIZED)
        .start()
      cardContainer = card
      cardParams = params
      cardTitleText = title
      cardSubtitleText = subtitle
      cardMessagesScroll = messagesScroll
      cardMessagesList = messagesList
      cardReplyInput = replyInput
      cardSendButton = sendButton
      cardExpanded = true
      refreshCardVisuals(context)
    } catch (_: Exception) {
      cardExpanded = false
      safeRemoveView(card)
    }
  }

  private fun createPillButton(
    context: Context,
    label: String,
    fillColor: Int,
    textColor: Int,
    strokeColor: Int? = null,
    onClick: () -> Unit,
  ): TextView =
    TextView(context).apply {
      text = label
      setTextColor(textColor)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      minHeight = dp(context, 30)
      setPadding(dp(context, 14), dp(context, 5), dp(context, 14), dp(context, 5))
      background = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(context, 16).toFloat()
        setColor(fillColor)
        if (strokeColor != null) setStroke(dp(context, 1), strokeColor)
      }
      setOnClickListener { guarded("pill:$label") { onClick() } }
    }

  private fun refreshCardVisuals(context: Context) {
    cardTitleText?.text = currentTitle
    cardSubtitleText?.setTextColor(COLOR_TEXT_MUTED)
    cardSubtitleText?.text = currentSubtitle.ifBlank {
      if (currentBadgeCount > 0) "$currentBadgeCount active tasks" else "Tap Open T3 to return"
    }
    renderMessagesPreview(context)
    updateSendButtonState(context)
  }

  private fun collapseCard() {
    val card = cardContainer
    val params = cardParams
    if (card != null) {
      hideSoftKeyboard(appContext, cardReplyInput ?: card)
      // Restore FLAG_NOT_FOCUSABLE first so focus immediately returns to the underlying app.
      setCardFocusable(false)
      if (params != null) {
        params.flags = params.flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        safeUpdateLayout(card, params)
      }
      if (card.isAttachedToWindow) {
        card.animate().cancel()
        card.animate()
          .alpha(0f)
          .scaleX(0.94f)
          .scaleY(0.94f)
          .translationY(-appContextDp(6f))
          .setDuration(COLLAPSE_ANIM_MS)
          .setInterpolator(EASE_ACCELERATE)
          .withEndAction { safeRemoveView(card) }
          .start()
      } else {
        safeRemoveView(card)
      }
    }
    cardContainer = null
    cardParams = null
    cardTitleText = null
    cardSubtitleText = null
    cardMessagesScroll = null
    cardMessagesList = null
    cardReplyInput = null
    cardSendButton = null
    cardExpanded = false
    appContext?.let { ctx ->
      if (isShowing && !isDragging) {
        scheduleIdleDock(ctx)
      }
    }
  }

  private fun appContextDp(value: Float): Float {
    val ctx = appContext ?: return value
    return value * ctx.resources.displayMetrics.density
  }

  private fun openAppDeepLink(context: Context) {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    val path = currentDeepLinkPath?.takeIf {
      it.startsWith("/threads/") && !it.contains('?') && !it.contains('#')
    } ?: "/"
    launch.action = Intent.ACTION_VIEW
    launch.data = Uri.parse("$currentScheme:/$path")
    launch.addFlags(
      Intent.FLAG_ACTIVITY_NEW_TASK or
        Intent.FLAG_ACTIVITY_CLEAR_TOP or
        Intent.FLAG_ACTIVITY_SINGLE_TOP,
    )
    runCatching { context.startActivity(launch) }
  }

  private fun teardownOverlay() {
    cancelIdleDock()
    snapAnimator?.cancel()
    snapAnimator = null
    val card = cardContainer
    collapseCard()
    // Tearing down the whole overlay removes the card at once rather than after its fade.
    safeRemoveView(card)
    cancelIdleDock()
    safeRemoveView(bubbleContainer)
    bubbleContainer = null
    bubbleParams = null
    bubbleCore = null
    badgeText = null
    optimisticUserMessage = null
    isDocked = false
    isDragging = false
    lastWakeFingerprint = null
    isShowing = false
  }
}

/**
 * Compatibility service wrapper that delegates to [FloatingBubbleOverlayController].
 */
class FloatingBubbleOverlayService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_HIDE) {
      FloatingBubbleOverlayController.hide()
      stopSelf()
      return START_NOT_STICKY
    }

    val shown = FloatingBubbleOverlayController.showOrUpdate(
      context = applicationContext,
      scheme = intent?.getStringExtra(EXTRA_SCHEME).orEmpty(),
      title = intent?.getStringExtra(EXTRA_TITLE).orEmpty(),
      subtitle = intent?.getStringExtra(EXTRA_SUBTITLE).orEmpty(),
      badgeCount = intent?.getIntExtra(EXTRA_BADGE_COUNT, 0) ?: 0,
      needsInput = intent?.getBooleanExtra(EXTRA_NEEDS_INPUT, false) ?: false,
      deepLinkPath = intent?.getStringExtra(EXTRA_DEEP_LINK_PATH),
      environmentId = intent?.getStringExtra(EXTRA_ENVIRONMENT_ID),
      threadId = intent?.getStringExtra(EXTRA_THREAD_ID),
      managerThreadId = intent?.getStringExtra(EXTRA_MANAGER_THREAD_ID),
      taskId = intent?.getStringExtra(EXTRA_TASK_ID),
      recentMessagesJson = intent?.getStringExtra(EXTRA_RECENT_MESSAGES_JSON),
    )
    if (!shown) {
      stopSelf()
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    FloatingBubbleOverlayController.hide()
    super.onDestroy()
  }

  companion object {
    const val ACTION_SHOW_OR_UPDATE = "expo.modules.t3floatingbubble.SHOW_OR_UPDATE"
    const val ACTION_HIDE = "expo.modules.t3floatingbubble.HIDE"

    const val EXTRA_SCHEME = "scheme"
    const val EXTRA_TITLE = "title"
    const val EXTRA_SUBTITLE = "subtitle"
    const val EXTRA_BADGE_COUNT = "badge_count"
    const val EXTRA_NEEDS_INPUT = "needs_input"
    const val EXTRA_DEEP_LINK_PATH = "deep_link_path"
    const val EXTRA_ENVIRONMENT_ID = "environment_id"
    const val EXTRA_THREAD_ID = "thread_id"
    const val EXTRA_MANAGER_THREAD_ID = "manager_thread_id"
    const val EXTRA_TASK_ID = "task_id"
    const val EXTRA_RECENT_MESSAGES_JSON = "recent_messages_json"

    val isShowing: Boolean
      get() = FloatingBubbleOverlayController.isShowing
  }
}
