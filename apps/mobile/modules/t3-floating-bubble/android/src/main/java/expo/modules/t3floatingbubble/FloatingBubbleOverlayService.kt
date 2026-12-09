package expo.modules.t3floatingbubble

import android.animation.ValueAnimator
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.abs

/**
 * Main-looper WindowManager overlay controller (`SYSTEM_ALERT_WINDOW`).
 * Managing the overlay directly with `applicationContext` avoids Android 12-16
 * background `startService()` restrictions when the app transitions to background.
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

  private var currentScheme: String = "t3code"
  private var currentTitle: String = "T3 Code"
  private var currentSubtitle: String = "Agents active"
  private var currentBadgeCount: Int = 0
  private var currentNeedsInput: Boolean = false
  private var currentDeepLinkPath: String? = null
  private var cardExpanded: Boolean = false

  @Volatile
  var isShowing: Boolean = false
    private set

  private const val PREFS_NAME = "t3-floating-bubble"
  private const val KEY_SNAPPED_RIGHT = "snapped_right"
  private const val KEY_Y_RATIO = "y_ratio"

  private const val COLOR_T3_BLUE = 0xFF2563EB.toInt()
  private const val COLOR_T3_BLUE_LIGHT = 0xFF3B82F6.toInt()
  private const val COLOR_T3_RING = 0xFF93C5FD.toInt()
  private const val COLOR_AMBER = 0xFFD97706.toInt()
  private const val COLOR_AMBER_DARK = 0xFFB45309.toInt()
  private const val COLOR_AMBER_RING = 0xFFFDE68A.toInt()
  // Fully opaque card surface to prevent underlying app text bleed-through.
  private const val COLOR_CARD_BG = 0xFF0F172A.toInt()
  private const val COLOR_CARD_BORDER = 0xFF2563EB.toInt()
  private const val COLOR_TEXT_MUTED = 0xFFCBD5E1.toInt()
  private const val COLOR_MUTED_BTN = 0xFF334155.toInt()

  fun showOrUpdate(
    context: Context,
    scheme: String,
    title: String,
    subtitle: String,
    badgeCount: Int,
    needsInput: Boolean,
    deepLinkPath: String?,
  ): Boolean {
    val safeContext = context.applicationContext ?: context
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !Settings.canDrawOverlays(safeContext)) {
      hide()
      return false
    }
    mainHandler.post {
      applyShowOrUpdate(
        context = safeContext,
        scheme = scheme,
        title = title,
        subtitle = subtitle,
        badgeCount = badgeCount,
        needsInput = needsInput,
        deepLinkPath = deepLinkPath,
      )
    }
    return true
  }

  fun hide() {
    mainHandler.post {
      teardownOverlay()
    }
  }

  private fun applyShowOrUpdate(
    context: Context,
    scheme: String,
    title: String,
    subtitle: String,
    badgeCount: Int,
    needsInput: Boolean,
    deepLinkPath: String?,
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

    ensureBubbleView(context)
    refreshBubbleVisuals(context)
    if (cardExpanded) {
      refreshCardVisuals()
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
    val savedYRatio = prefs.getFloat(KEY_Y_RATIO, 0.28f).coerceIn(0.12f, 0.78f)
    val startX = if (savedRight) screenWidthPx(context) - bubbleSize - marginPx else marginPx
    val startY = (screenHeightPx(context) * savedYRatio).toInt()

    val root = FrameLayout(context)
    val core = FrameLayout(context)
    val coreSize = dp(context, 48)
    val coreBg = GradientDrawable().apply {
      shape = GradientDrawable.OVAL
      setColor(COLOR_T3_BLUE)
      setStroke(dp(context, 2), COLOR_T3_RING)
    }
    core.background = coreBg
    core.elevation = dp(context, 6).toFloat()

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
      when (event.action) {
        MotionEvent.ACTION_DOWN -> {
          snapAnimator?.cancel()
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
            runCatching { wm.updateViewLayout(view, params) }
          }
          true
        }
        MotionEvent.ACTION_UP -> {
          if (!moved) {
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
              .putFloat(KEY_Y_RATIO, ratio.coerceIn(0.12f, 0.78f))
              .apply()
          }
          true
        }
        else -> false
      }
    }
  }

  private fun animateSnapX(
    wm: WindowManager,
    view: View,
    params: WindowManager.LayoutParams,
    targetX: Int,
  ) {
    snapAnimator?.cancel()
    val fromX = params.x
    if (fromX == targetX) return
    snapAnimator = ValueAnimator.ofInt(fromX, targetX).apply {
      duration = 180L
      interpolator = DecelerateInterpolator()
      addUpdateListener { anim ->
        if (bubbleContainer !== view) {
          anim.cancel()
          return@addUpdateListener
        }
        params.x = anim.animatedValue as Int
        runCatching { wm.updateViewLayout(view, params) }
      }
      start()
    }
  }

  private fun refreshBubbleVisuals(context: Context) {
    val coreBg = GradientDrawable().apply {
      shape = GradientDrawable.OVAL
      setColor(if (currentNeedsInput) COLOR_AMBER else COLOR_T3_BLUE)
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
      expandCard(context)
    }
  }

  private fun expandCard(context: Context) {
    val wm = windowManager ?: return
    if (cardContainer != null) {
      refreshCardVisuals()
      return
    }

    val cardWidth =
      dp(context, 256).coerceAtMost((screenWidthPx(context) - dp(context, 32)).coerceAtLeast(dp(context, 180)))
    val card = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(context, 14), dp(context, 12), dp(context, 14), dp(context, 12))
      background = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(context, 16).toFloat()
        setColor(COLOR_CARD_BG)
        setStroke(dp(context, 1), COLOR_CARD_BORDER)
      }
      elevation = dp(context, 14).toFloat()
    }

    val title = TextView(context).apply {
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
      typeface = Typeface.DEFAULT_BOLD
      maxLines = 1
      ellipsize = TextUtils.TruncateAt.END
    }
    val subtitle = TextView(context).apply {
      setTextColor(COLOR_TEXT_MUTED)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      maxLines = 2
      ellipsize = TextUtils.TruncateAt.END
      setPadding(0, dp(context, 3), 0, dp(context, 10))
    }

    val actionsRow = LinearLayout(context).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.END
    }

    val hideButton = createPillButton(context, "Hide", COLOR_MUTED_BTN, Color.WHITE) {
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
      ).apply { marginEnd = dp(context, 8) },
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
    val cardX = ((screenWidthPx(context) - cardWidth) / 2).coerceAtLeast(dp(context, 12))
    val baseY = (bParams?.y ?: dp(context, 120)) + dp(context, 64)
    val clampedY =
      baseY.coerceIn(dp(context, 56), (screenHeightPx(context) - dp(context, 180)).coerceAtLeast(dp(context, 56)))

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
      card.alpha = 0f
      card.scaleX = 0.94f
      card.scaleY = 0.94f
      wm.addView(card, params)
      card.animate()
        .alpha(1f)
        .scaleX(1f)
        .scaleY(1f)
        .setDuration(170L)
        .setInterpolator(DecelerateInterpolator())
        .start()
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
    context: Context,
    label: String,
    fillColor: Int,
    textColor: Int,
    onClick: () -> Unit,
  ): TextView =
    TextView(context).apply {
      text = label
      setTextColor(textColor)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
      typeface = Typeface.DEFAULT_BOLD
      setPadding(dp(context, 12), dp(context, 6), dp(context, 12), dp(context, 6))
      background = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(context, 12).toFloat()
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
    snapAnimator?.cancel()
    snapAnimator = null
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

    val isShowing: Boolean
      get() = FloatingBubbleOverlayController.isShowing
  }
}
