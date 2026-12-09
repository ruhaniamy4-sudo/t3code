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

    Events("onFloatingBubbleReply")

    OnCreate {
      FloatingBubbleOverlayController.liveReplyListener = { payload ->
        sendEvent("onFloatingBubbleReply", payload)
      }
    }

    OnDestroy {
      FloatingBubbleOverlayController.liveReplyListener = null
    }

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

    Function("showOrUpdate") { scheme: String, payload: Map<String, Any?> ->
      val context = appContext.reactContext?.applicationContext ?: return@Function false
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !Settings.canDrawOverlays(context)) {
        return@Function false
      }
      val title = (payload["title"] as? String).orEmpty()
      val subtitle = (payload["subtitle"] as? String).orEmpty()
      val badgeCount = (payload["badgeCount"] as? Number)?.toInt() ?: 0
      val needsInput = payload["needsInput"] as? Boolean ?: false
      val deepLinkPath = payload["deepLinkPath"] as? String
      val environmentId = payload["environmentId"] as? String
      val threadId = payload["threadId"] as? String
      val managerThreadId = payload["managerThreadId"] as? String
      val taskId = payload["taskId"] as? String
      val recentMessagesJson = payload["recentMessagesJson"] as? String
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
        environmentId = environmentId,
        threadId = threadId,
        managerThreadId = managerThreadId,
        taskId = taskId,
        recentMessagesJson = recentMessagesJson,
      )
    }

    Function("consumePendingReplies") {
      val context = appContext.reactContext?.applicationContext
      if (context != null) {
        FloatingBubbleOverlayController.consumePendingReplies(context)
      } else {
        emptyList<Map<String, Any?>>()
      }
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
