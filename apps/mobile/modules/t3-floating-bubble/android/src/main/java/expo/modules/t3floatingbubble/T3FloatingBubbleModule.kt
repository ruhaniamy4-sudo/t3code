package expo.modules.t3floatingbubble

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class T3FloatingBubbleModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("T3FloatingBubble")

    Function("isSupported") {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
    }

    Function("canDrawOverlays") {
      val context = appContext.reactContext ?: return@Function false
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
        true
      } else {
        Settings.canDrawOverlays(context)
      }
    }

    Function("requestOverlayPermission") {
      val context = appContext.reactContext ?: return@Function false
      val packageUri = Uri.parse("package:${context.packageName}")
      val overlayIntent = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, packageUri)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      try {
        context.startActivity(overlayIntent)
        true
      } catch (_: ActivityNotFoundException) {
        val fallback = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching {
          context.startActivity(fallback)
          true
        }.getOrDefault(false)
      }
    }

    Function("showOrUpdate") {
        scheme: String,
        title: String,
        subtitle: String,
        badgeCount: Int,
        needsInput: Boolean,
        deepLinkPath: String?
      ->
      val context = appContext.reactContext?.applicationContext ?: return@Function false
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !Settings.canDrawOverlays(context)) {
        return@Function false
      }
      // Render directly via WindowManager on the main looper so Android 12-16 background
      // startService restrictions can never block showing the bubble when the app backgrounds.
      FloatingBubbleOverlayController.showOrUpdate(
        context = context,
        scheme = scheme,
        title = title,
        subtitle = subtitle,
        badgeCount = badgeCount,
        needsInput = needsInput,
        deepLinkPath = deepLinkPath,
      )
    }

    Function("hide") {
      val context = appContext.reactContext?.applicationContext
      FloatingBubbleOverlayController.hide()
      if (context != null) {
        val intent = Intent(context, FloatingBubbleOverlayService::class.java).apply {
          action = FloatingBubbleOverlayService.ACTION_HIDE
        }
        runCatching { context.stopService(intent) }
      }
      Unit
    }

    Function("isShowing") {
      FloatingBubbleOverlayController.isShowing
    }
  }
}
