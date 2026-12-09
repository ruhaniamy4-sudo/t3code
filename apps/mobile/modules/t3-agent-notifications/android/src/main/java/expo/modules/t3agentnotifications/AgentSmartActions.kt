package expo.modules.t3agentnotifications

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

class AgentDirectReplyReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    AgentSmartActions.handleDirectReply(context, intent)
  }
}

class AgentQuickActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    AgentSmartActions.handleQuickAction(context, intent)
  }
}

/**
 * Local/WebSocket-driven smart notifications with Android RemoteInput inline direct reply
 * and Approve/Decline quick actions. Works without T3 Connect or FCM and durably queues
 * actions in SharedPreferences so replies tapped while JS is backgrounded are never lost.
 */
object AgentSmartActions {
  private const val STORE = "t3-agent-smart-actions"
  private const val KEY_QUEUE = "pending_actions_json"
  private const val KEY_SEEN_ALERTS = "seen_smart_alerts"
  private const val ALERT_CHANNEL = "agent-alerts"
  private const val SMART_TAG_PREFIX = "t3-smart-alert:"
  private const val MAX_QUEUED_ACTIONS = 32
  private const val MAX_SEEN_ALERTS = 128

  const val KEY_DIRECT_REPLY_TEXT = "t3_direct_reply_text"
  const val EXTRA_ENVIRONMENT_ID = "environment_id"
  const val EXTRA_THREAD_ID = "thread_id"
  const val EXTRA_MANAGER_THREAD_ID = "manager_thread_id"
  const val EXTRA_TASK_ID = "task_id"
  const val EXTRA_REQUEST_ID = "request_id"
  const val EXTRA_DECISION = "decision"
  const val EXTRA_NOTIFICATION_TAG = "notification_tag"
  const val EXTRA_NOTIFICATION_ID = "notification_id"
  const val EXTRA_TITLE = "title"

  @Volatile
  var liveActionListener: ((Map<String, Any?>) -> Unit)? = null

  fun areNotificationsEnabled(context: Context): Boolean =
    NotificationManagerCompat.from(context).areNotificationsEnabled()

  @Synchronized
  fun postLocalSmartNotification(
    context: Context,
    scheme: String,
    payload: Map<String, Any?>,
  ): Boolean {
    if (!areNotificationsEnabled(context)) return false
    ensureAlertChannel(context)

    val alertId = payload["alertId"] as? String ?: return false
    val title = (payload["title"] as? String).orEmpty().take(120)
    val body = (payload["body"] as? String).orEmpty().take(600)
    val environmentId = payload["environmentId"] as? String ?: return false
    val threadId = payload["threadId"] as? String ?: return false
    val managerThreadId = payload["managerThreadId"] as? String
    val taskId = payload["taskId"] as? String
    val approvalRequestId = payload["approvalRequestId"] as? String
    val threadPath = (payload["threadPath"] as? String)
      ?.takeIf { it.startsWith("/threads/") && !it.contains('?') && !it.contains('#') }
    val canReply = (payload["canReply"] as? Boolean) ?: true
    val canApprove = (payload["canApprove"] as? Boolean) ?: false
    val replyLabel = (payload["replyLabel"] as? String)?.takeIf { it.isNotBlank() } ?: "Reply"
    val replyPlaceholder = (payload["replyPlaceholder"] as? String)
      ?.takeIf { it.isNotBlank() } ?: "Reply to agent..."
    val approveLabel = (payload["approveLabel"] as? String)
      ?.takeIf { it.isNotBlank() } ?: "Approve"
    val declineLabel = (payload["declineLabel"] as? String)
      ?.takeIf { it.isNotBlank() } ?: "Decline"

    val prefs = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
    val seen = prefs.getString(KEY_SEEN_ALERTS, null)?.split('\n').orEmpty().filter { it.isNotEmpty() }
    if (alertId in seen) return false

    val resumed = ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(
      Lifecycle.State.RESUMED,
    )
    val onScreen = resumed && threadPath != null && AgentNotifications.currentThreadOnScreen() == threadPath
    prefs.edit().putString(
      KEY_SEEN_ALERTS,
      (seen.takeLast(MAX_SEEN_ALERTS - 1) + alertId).joinToString("\n"),
    ).apply()
    if (onScreen) return false

    val tag = "$SMART_TAG_PREFIX$environmentId:$threadId"
    val notificationId = tag.hashCode()
    val builder = NotificationCompat.Builder(context, ALERT_CHANNEL)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setDefaults(Notification.DEFAULT_ALL)
      .setSmallIcon(R.drawable.agent_activity_mark)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setAutoCancel(true)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setGroup("$SMART_TAG_PREFIX$environmentId")

    buildOpenIntent(context, scheme, threadPath, notificationId)?.let {
      builder.setContentIntent(it)
    }

    if (canApprove && !approvalRequestId.isNullOrBlank()) {
      builder.addAction(
        buildQuickDecisionAction(
          context = context,
          label = approveLabel,
          decision = "accept",
          environmentId = environmentId,
          threadId = threadId,
          managerThreadId = managerThreadId,
          taskId = taskId,
          requestId = approvalRequestId,
          tag = tag,
          notificationId = notificationId,
          requestCodeOffset = 1,
        ),
      )
      builder.addAction(
        buildQuickDecisionAction(
          context = context,
          label = declineLabel,
          decision = "decline",
          environmentId = environmentId,
          threadId = threadId,
          managerThreadId = managerThreadId,
          taskId = taskId,
          requestId = approvalRequestId,
          tag = tag,
          notificationId = notificationId,
          requestCodeOffset = 2,
        ),
      )
    }

    if (canReply) {
      builder.addAction(
        buildDirectReplyAction(
          context = context,
          label = replyLabel,
          placeholder = replyPlaceholder,
          title = title,
          environmentId = environmentId,
          threadId = threadId,
          managerThreadId = managerThreadId,
          taskId = taskId,
          tag = tag,
          notificationId = notificationId,
        ),
      )
    }

    manager(context).notify(tag, notificationId, builder.build())
    return true
  }

  @Synchronized
  fun cancelLocalSmartNotification(context: Context, threadGroup: String) {
    val tag = "$SMART_TAG_PREFIX$threadGroup"
    manager(context).cancel(tag, tag.hashCode())
  }

  @Synchronized
  fun handleDirectReply(context: Context, intent: Intent) {
    val results = RemoteInput.getResultsFromIntent(intent) ?: return
    val text = results.getCharSequence(KEY_DIRECT_REPLY_TEXT)?.toString()?.trim().orEmpty()
    if (text.isEmpty()) return

    val environmentId = intent.getStringExtra(EXTRA_ENVIRONMENT_ID) ?: return
    val threadId = intent.getStringExtra(EXTRA_THREAD_ID) ?: return
    val managerThreadId = intent.getStringExtra(EXTRA_MANAGER_THREAD_ID)
    val taskId = intent.getStringExtra(EXTRA_TASK_ID)
    val tag = intent.getStringExtra(EXTRA_NOTIFICATION_TAG)
    val notificationId = intent.getIntExtra(EXTRA_NOTIFICATION_ID, 0)
    val title = intent.getStringExtra(EXTRA_TITLE) ?: "T3 Code"

    val record = mapOf(
      "id" to UUID.randomUUID().toString(),
      "kind" to "reply",
      "environmentId" to environmentId,
      "threadId" to threadId,
      "managerThreadId" to managerThreadId,
      "taskId" to taskId,
      "text" to text,
      "createdAt" to System.currentTimeMillis(),
    )
    enqueueAndNotify(context, record)

    if (!tag.isNullOrBlank()) {
      ensureAlertChannel(context)
      val replied = NotificationCompat.Builder(context, ALERT_CHANNEL)
        .setSmallIcon(R.drawable.agent_activity_mark)
        .setContentTitle(title)
        .setContentText("Reply queued: ${text.take(80)}")
        .setSilent(true)
        .setAutoCancel(true)
        .setTimeoutAfter(4_000L)
        .build()
      manager(context).notify(tag, notificationId, replied)
    }
  }

  @Synchronized
  fun handleQuickAction(context: Context, intent: Intent) {
    val environmentId = intent.getStringExtra(EXTRA_ENVIRONMENT_ID) ?: return
    val threadId = intent.getStringExtra(EXTRA_THREAD_ID) ?: return
    val requestId = intent.getStringExtra(EXTRA_REQUEST_ID) ?: return
    val decision = intent.getStringExtra(EXTRA_DECISION) ?: return
    if (decision != "accept" && decision != "decline") return

    val managerThreadId = intent.getStringExtra(EXTRA_MANAGER_THREAD_ID)
    val taskId = intent.getStringExtra(EXTRA_TASK_ID)
    val tag = intent.getStringExtra(EXTRA_NOTIFICATION_TAG)
    val notificationId = intent.getIntExtra(EXTRA_NOTIFICATION_ID, 0)

    val record = mapOf(
      "id" to UUID.randomUUID().toString(),
      "kind" to "approval",
      "environmentId" to environmentId,
      "threadId" to threadId,
      "managerThreadId" to managerThreadId,
      "taskId" to taskId,
      "requestId" to requestId,
      "decision" to decision,
      "createdAt" to System.currentTimeMillis(),
    )
    enqueueAndNotify(context, record)

    if (!tag.isNullOrBlank()) {
      manager(context).cancel(tag, notificationId)
    }
  }

  @Synchronized
  fun consumePendingActions(context: Context): List<Map<String, Any?>> {
    val prefs = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
    val raw = prefs.getString(KEY_QUEUE, null) ?: return emptyList()
    prefs.edit().remove(KEY_QUEUE).apply()
    return decodeActionList(raw)
  }

  private fun enqueueAndNotify(context: Context, record: Map<String, Any?>) {
    val listener = liveActionListener
    if (listener != null) {
      runCatching { listener.invoke(record) }
      return
    }
    val prefs = context.getSharedPreferences(STORE, Context.MODE_PRIVATE)
    val existing = prefs.getString(KEY_QUEUE, null)?.let { decodeActionList(it) }.orEmpty()
    val updated = (existing + record).takeLast(MAX_QUEUED_ACTIONS)
    prefs.edit().putString(KEY_QUEUE, encodeActionList(updated)).apply()
  }

  private fun buildDirectReplyAction(
    context: Context,
    label: String,
    placeholder: String,
    title: String,
    environmentId: String,
    threadId: String,
    managerThreadId: String?,
    taskId: String?,
    tag: String,
    notificationId: Int,
  ): NotificationCompat.Action {
    val remoteInput = RemoteInput.Builder(KEY_DIRECT_REPLY_TEXT)
      .setLabel(placeholder)
      .build()
    val replyIntent = Intent(context, AgentDirectReplyReceiver::class.java).apply {
      putExtra(EXTRA_ENVIRONMENT_ID, environmentId)
      putExtra(EXTRA_THREAD_ID, threadId)
      if (managerThreadId != null) putExtra(EXTRA_MANAGER_THREAD_ID, managerThreadId)
      if (taskId != null) putExtra(EXTRA_TASK_ID, taskId)
      putExtra(EXTRA_NOTIFICATION_TAG, tag)
      putExtra(EXTRA_NOTIFICATION_ID, notificationId)
      putExtra(EXTRA_TITLE, title)
    }
    val mutabilityFlag = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      PendingIntent.FLAG_MUTABLE
    } else {
      0
    }
    val pendingIntent = PendingIntent.getBroadcast(
      context,
      notificationId * 31 + 3,
      replyIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or mutabilityFlag,
    )
    return NotificationCompat.Action.Builder(0, label, pendingIntent)
      .addRemoteInput(remoteInput)
      .setAllowGeneratedReplies(false)
      .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
      .build()
  }

  private fun buildQuickDecisionAction(
    context: Context,
    label: String,
    decision: String,
    environmentId: String,
    threadId: String,
    managerThreadId: String?,
    taskId: String?,
    requestId: String,
    tag: String,
    notificationId: Int,
    requestCodeOffset: Int,
  ): NotificationCompat.Action {
    val actionIntent = Intent(context, AgentQuickActionReceiver::class.java).apply {
      putExtra(EXTRA_ENVIRONMENT_ID, environmentId)
      putExtra(EXTRA_THREAD_ID, threadId)
      if (managerThreadId != null) putExtra(EXTRA_MANAGER_THREAD_ID, managerThreadId)
      if (taskId != null) putExtra(EXTRA_TASK_ID, taskId)
      putExtra(EXTRA_REQUEST_ID, requestId)
      putExtra(EXTRA_DECISION, decision)
      putExtra(EXTRA_NOTIFICATION_TAG, tag)
      putExtra(EXTRA_NOTIFICATION_ID, notificationId)
    }
    val pendingIntent = PendingIntent.getBroadcast(
      context,
      notificationId * 31 + requestCodeOffset,
      actionIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    return NotificationCompat.Action.Builder(0, label, pendingIntent).build()
  }

  private fun buildOpenIntent(
    context: Context,
    scheme: String,
    path: String?,
    requestCode: Int,
  ): PendingIntent? {
    val route = path ?: "/"
    val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    intent.action = Intent.ACTION_VIEW
    intent.data = Uri.parse("$scheme:/$route")
    intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(
      context,
      requestCode,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }

  private fun ensureAlertChannel(context: Context) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager(context).createNotificationChannel(
        NotificationChannel(ALERT_CHANNEL, "Agent alerts", NotificationManager.IMPORTANCE_HIGH),
      )
    }
  }

  private fun manager(context: Context): NotificationManager =
    context.getSystemService(NotificationManager::class.java)

  private fun encodeActionList(actions: List<Map<String, Any?>>): String {
    val array = JSONArray()
    for (action in actions) {
      val obj = JSONObject()
      for ((key, value) in action) {
        if (value != null) obj.put(key, value)
      }
      array.put(obj)
    }
    return array.toString()
  }

  private fun decodeActionList(raw: String): List<Map<String, Any?>> =
    runCatching {
      val array = JSONArray(raw)
      buildList {
        for (index in 0 until array.length()) {
          val obj = array.optJSONObject(index) ?: continue
          val map = mutableMapOf<String, Any?>()
          val keys = obj.keys()
          while (keys.hasNext()) {
            val key = keys.next()
            map[key] = obj.opt(key)
          }
          add(map)
        }
      }
    }.getOrDefault(emptyList())
}
