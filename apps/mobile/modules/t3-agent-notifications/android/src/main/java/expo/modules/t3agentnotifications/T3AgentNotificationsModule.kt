package expo.modules.t3agentnotifications

import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class T3AgentNotificationsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("T3AgentNotifications")

    Events("onSmartNotificationAction")

    OnCreate {
      AgentSmartActions.liveActionListener = { payload ->
        sendEvent("onSmartNotificationAction", payload)
      }
    }

    OnDestroy {
      AgentSmartActions.liveActionListener = null
    }

    Function("configure") {
        deviceId: String,
        userId: String,
        scheme: String,
        ongoingEnabled: Boolean
      ->
      appContext.reactContext?.let {
        AgentNotifications.configure(it, deviceId, userId, scheme, ongoingEnabled)
      }
    }

    Function("clear") {
      appContext.reactContext?.let { AgentNotifications.clear(it) }
    }

    Function("showShowcaseActivity") { scheme: String, data: Map<String, String> ->
      appContext.reactContext?.let { AgentNotifications.showcase(it, scheme, data) }
    }

    Function("setThreadOnScreen") { path: String? ->
      AgentNotifications.setThreadOnScreen(path)
    }

    Function("areNotificationsEnabled") {
      appContext.reactContext?.let { AgentSmartActions.areNotificationsEnabled(it) } ?: false
    }

    Function("postLocalSmartNotification") { scheme: String, payload: Map<String, Any?> ->
      appContext.reactContext?.let {
        AgentSmartActions.postLocalSmartNotification(it, scheme, payload)
      } ?: false
    }

    Function("cancelLocalSmartNotification") { threadGroup: String ->
      appContext.reactContext?.let {
        AgentSmartActions.cancelLocalSmartNotification(it, threadGroup)
      }
    }

    Function("consumePendingSmartActions") {
      appContext.reactContext?.let {
        AgentSmartActions.consumePendingActions(it)
      } ?: emptyList<Map<String, Any?>>()
    }

    Function("openLiveUpdateSettings") {
      val context = appContext.reactContext
      if (context == null || Build.VERSION.SDK_INT < 36) {
        false
      } else {
        try {
          context.startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_PROMOTION_SETTINGS)
              .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
              .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          )
          true
        } catch (_: ActivityNotFoundException) {
          false
        }
      }
    }
  }
}
