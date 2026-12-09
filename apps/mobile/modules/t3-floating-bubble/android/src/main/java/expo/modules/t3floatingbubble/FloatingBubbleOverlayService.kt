package expo.modules.t3floatingbubble

import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.abs

/**
 * Lightweight Android WindowManager system overlay bubble (`SYSTEM_ALERT_WINDOW`).
 * Displays a draggable edge-snapping T3 circular launcher with active/needs-input badge
 * and a compact expandable quick-status card that deep-links directly into T3 Code.
 */
class FloatingBubbleOverlayService : Service() {
  private var windowManager: WindowManager? = null
  private var bubbleContainer: FrameLayout? = null
  private var bubbleParams: WindowManager.LayoutParams? = null
  private var badgeText: TextView? = null
  private var bubbleCore: View? = null

  private var cardContainer: LinearLayout? = null
  private var cardParams: WindowManager.LayoutParams? = null
  private var cardTitleText: TextView? = null
  private var cardSubtitleText: TextView? = null

  private var currentScheme: String = "t3code"
  private var currentTitle: String = "T3 Code"
  private var currentSubtitle: String = "Agents active"
  private var currentBadgeCount: Int = 0
  private var currentNeedsInput: Boolean = false
  private var currentDeepLinkPath: String? = null
  private var cardExpanded: Boolean = false

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    windowManager = getSystemService(Context.WINDOW_SERVICE) as? WindowManager
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_HIDE) {
      teardownOverlay()
      stopSelf()
      return START_NOT_STICKY
    }

    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !Settings.canDrawOverlays(this)) {
      teardownOverlay()
      stopSelf()
      return START_NOT_STICKY
    }

    currentScheme = intent?.getStringExtra(EXTRA_SCHEME)?.takeIf { it.isNotBlank() } ?: "t3code"
    currentTitle = intent?.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() } ?: "T3 Code"
    currentSubtitle = intent?.getStringExtra(EXTRA_SUBTITLE).orEmpty()
    currentBadgeCount = (intent?.getIntExtra(EXTRA_BADGE_COUNT, 0) ?: 0).coerceAtLeast(0)
    currentNeedsInput = intent?.getBooleanExtra(EXTRA_NEEDS_INPUT, false) ?: false
    currentDeepLinkPath = intent?.getStringExtra(EXTRA_DEEP_LINK_PATH)?.takeIf { it.isNotBlank() }

    ensureBubbleView()
    refreshBubbleVisuals()
    if (cardExpanded) {
      refreshCardVisuals()
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    teardownOverlay()
    super.onDestroy()
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      resources.displayMetrics,
    ).toInt()

  private fun screenWidthPx(): Int = resources.displayMetrics.widthPixels

  private fun screenHeightPx(): Int = resources.displayMetrics.heightPixels

  private fun overlayWindowType(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    } else {
      @Suppress("DEPRECATION")
      WindowManager.LayoutParams.TYPE_PHONE
    }

  private fun ensureBubbleView() {
    if (bubbleContainer != null) return
    val wm = windowManager ?: return

    val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val bubbleSize = dp(56)
    val marginPx = dp(10)
    val savedRight = prefs.getBoolean(KEY_SNAPPED_RIGHT, true)
    val savedYRatio = prefs.getFloat(KEY_Y_RATIO, 0.28f).coerceIn(0.12f, 0.78f)
    val startX = if (savedRight) screenWidthPx() - bubbleSize - marginPx else marginPx
    val startY = (screenHeightPx() * savedYRatio).toInt()

    val root = FrameLayout(this)
    val core = FrameLayout(this)
    val coreSize = dp(48)
    val coreBg = GradientDrawable().apply {
      shape = GradientDrawable.OVAL
      setColor(COLOR_T3_BLUE)
      setStroke(dp(2), COLOR_T3_RING)
    }
    core.background = coreBg
    core.elevation = dp(6).toFloat()

    val glyph = TextView(this).apply {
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

    val coreParams = FrameLayout.LayoutParams(coreSize, coreSize, Gravity.CENTER)
    root.addView(core, coreParams)

    val badge = TextView(this).apply {
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 10f)
      typeface = Typeface.DEFAULT_BOLD
      gravity = Gravity.CENTER
      setPadding(dp(5), dp(1), dp(5), dp(1))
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

    attachDragAndTapHandler(root, params, bubbleSize, marginPx)

    try {
      wm.addView(root, params)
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
    val touchSlopPx = dp(8)

    view.setOnTouchListener { _, event ->
      val wm = windowManager ?: return@setOnTouchListener false
      when (event.action) {
        MotionEvent.ACTION_DOWN -> {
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
            val minY = dp(48)
            val maxY = (screenHeightPx() - bubbleSize - dp(48)).coerceAtLeast(minY)
            params.x = (startX + dx).coerceIn(0, (screenWidthPx() - bubbleSize).coerceAtLeast(0))
            params.y = (startY + dy).coerceIn(minY, maxY)
            runCatching { wm.updateViewLayout(view, params) }
          }
          true
        }
        MotionEvent.ACTION_UP -> {
          if (!moved) {
            toggleCard()
          } else {
            val snapRight = params.x + bubbleSize / 2 >= screenWidthPx() / 2
            params.x = if (snapRight) {
              (screenWidthPx() - bubbleSize - marginPx).coerceAtLeast(marginPx)
            } else {
              marginPx
            }
            runCatching { wm.updateViewLayout(view, params) }
            val ratio = params.y.toFloat() / screenHeightPx().coerceAtLeast(1).toFloat()
            getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
              .putBoolean(KEY_SNAPPED_RIGHT, snapRight)
              .putFloat(KEY_Y_RATIO, ratio.coerceIn(0.12f, 0.78f))
              .apply()
          }
          true
        }
        else -> false
      }
    }
  }

  private fun refreshBubbleVisuals() {
    val coreBg = GradientDrawable().apply {
      shape = GradientDrawable.OVAL
      setColor(if (currentNeedsInput) COLOR_AMBER else COLOR_T3_BLUE)
      setStroke(dp(2), if (currentNeedsInput) COLOR_AMBER_RING else COLOR_T3_RING)
    }
    bubbleCore?.background = coreBg

    val badge = badgeText ?: return
    if (currentBadgeCount > 0) {
      badge.text = if (currentBadgeCount > 99) "99+" else currentBadgeCount.toString()
      badge.background = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(9).toFloat()
        setColor(if (currentNeedsInput) COLOR_AMBER_DARK else COLOR_T3_BLUE_LIGHT)
        setStroke(dp(1), Color.WHITE)
      }
      badge.visibility = View.VISIBLE
    } else {
      badge.visibility = View.GONE
    }
  }

  private fun toggleCard() {
    if (cardExpanded) {
      collapseCard()
    } else {
      expandCard()
    }
  }

  private fun expandCard() {
    val wm = windowManager ?: return
    if (cardContainer != null) {
      refreshCardVisuals()
      return
    }

    val cardWidth = dp(248).coerceAtMost((screenWidthPx() - dp(32)).coerceAtLeast(dp(180)))
    val card = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(14), dp(12), dp(14), dp(12))
      background = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(16).toFloat()
        setColor(COLOR_CARD_BG)
        setStroke(dp(1), COLOR_CARD_BORDER)
      }
      elevation = dp(10).toFloat()
    }

    val title = TextView(this).apply {
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      typeface = Typeface.DEFAULT_BOLD
      maxLines = 1
      ellipsize = TextUtils.TruncateAt.END
    }
    val subtitle = TextView(this).apply {
      setTextColor(COLOR_TEXT_MUTED)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      maxLines = 2
      ellipsize = TextUtils.TruncateAt.END
      setPadding(0, dp(3), 0, dp(10))
    }

    val actionsRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.END
    }

    val hideButton = createPillButton("Hide", COLOR_MUTED_BTN, Color.WHITE) {
      teardownOverlay()
      stopSelf()
    }
    val openButton = createPillButton("Open T3", COLOR_T3_BLUE, Color.WHITE) {
      collapseCard()
      openAppDeepLink()
    }
    actionsRow.addView(
      hideButton,
      LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      ).apply { marginEnd = dp(8) },
    )
    actionsRow.addView(
      openButton,
      LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      ),
    )

    card.addView(title)
    card.addView(subtitle)
    card.addView(actionsRow)

    val bParams = bubbleParams
    val cardX = ((screenWidthPx() - cardWidth) / 2).coerceAtLeast(dp(12))
    val baseY = (bParams?.y ?: dp(120)) + dp(64)
    val clampedY = baseY.coerceIn(dp(56), (screenHeightPx() - dp(180)).coerceAtLeast(dp(56)))

    val params = WindowManager.LayoutParams(
      cardWidth,
      WindowManager.LayoutParams.WRAP_CONTENT,
      overlayWindowType(),
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.START
      x = cardX
      y = clampedY
    }

    try {
      wm.addView(card, params)
      cardContainer = card
      cardParams = params
      cardTitleText = title
      cardSubtitleText = subtitle
      cardExpanded = true
      refreshCardVisuals()
    } catch (_: Exception) {
      cardExpanded = false
    }
  }

  private fun createPillButton(
    label: String,
    fillColor: Int,
    textColor: Int,
    onClick: () -> Unit,
  ): TextView =
    TextView(this).apply {
      text = label
      setTextColor(textColor)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      typeface = Typeface.DEFAULT_BOLD
      setPadding(dp(12), dp(6), dp(12), dp(6))
      background = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(12).toFloat()
        setColor(fillColor)
      }
      setOnClickListener { onClick() }
    }

  private fun refreshCardVisuals() {
    cardTitleText?.text = currentTitle
    cardSubtitleText?.text = currentSubtitle.ifBlank {
      if (currentBadgeCount > 0) "$currentBadgeCount active tasks" else "Tap Open T3 to return"
    }
  }

  private fun collapseCard() {
    val wm = windowManager
    val card = cardContainer
    if (wm != null && card != null) {
      runCatching { wm.removeView(card) }
    }
    cardContainer = null
    cardParams = null
    cardTitleText = null
    cardSubtitleText = null
    cardExpanded = false
  }

  private fun openAppDeepLink() {
    val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return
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
    runCatching { startActivity(launch) }
  }

  private fun teardownOverlay() {
    collapseCard()
    val wm = windowManager
    val bubble = bubbleContainer
    if (wm != null && bubble != null) {
      runCatching { wm.removeView(bubble) }
    }
    bubbleContainer = null
    bubbleParams = null
    bubbleCore = null
    badgeText = null
    isShowing = false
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

    private const val PREFS_NAME = "t3-floating-bubble"
    private const val KEY_SNAPPED_RIGHT = "snapped_right"
    private const val KEY_Y_RATIO = "y_ratio"

    private const val COLOR_T3_BLUE = 0xFF2563EB.toInt()
    private const val COLOR_T3_BLUE_LIGHT = 0xFF3B82F6.toInt()
    private const val COLOR_T3_RING = 0x9993C5FD.toInt()
    private const val COLOR_AMBER = 0xFFD97706.toInt()
    private const val COLOR_AMBER_DARK = 0xFFB45309.toInt()
    private const val COLOR_AMBER_RING = 0xBBFDE68A.toInt()
    private const val COLOR_CARD_BG = 0xF20D1321.toInt()
    private const val COLOR_CARD_BORDER = 0x553B82F6.toInt()
    private const val COLOR_TEXT_MUTED = 0xFFCBD5E1.toInt()
    private const val COLOR_MUTED_BTN = 0xFF334155.toInt()

    @Volatile
    var isShowing: Boolean = false
      private set
  }
}
