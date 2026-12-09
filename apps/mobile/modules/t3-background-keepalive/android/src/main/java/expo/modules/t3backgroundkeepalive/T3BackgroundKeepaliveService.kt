package expo.modules.t3backgroundkeepalive

import android.app.ForegroundServiceStartNotAllowedException
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

/**
 * Low-overhead Android dataSync foreground service that keeps T3 Code's WebSocket
 * and live event subscriptions responsive while the user briefly switches apps.
 */
class T3BackgroundKeepaliveService : Service() {
  private var wakeLock: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    ensureChannel(this)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val action = intent?.action ?: ACTION_START
    if (action == ACTION_STOP) {
      runningFlag.set(false)
      activeCountState.set(0)
      releaseWakeLock()
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
      stopSelf()
      return START_NOT_STICKY
    }

    val count = intent?.getIntExtra(EXTRA_ACTIVE_COUNT, 1)?.coerceAtLeast(0) ?: 1
    val title = intent?.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() } ?: DEFAULT_TITLE
    val body = intent?.getStringExtra(EXTRA_BODY)?.takeIf { it.isNotBlank() } ?: defaultBodyFor(count)

    val now = System.currentTimeMillis()
    val wasRunning = runningFlag.getAndSet(true)
    if (!wasRunning) {
      startedAtMsState.set(now)
    }
    lastHeartbeatAtMsState.set(now)
    activeCountState.set(count)

    val notification = buildNotification(this, title, body)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        ServiceCompat.startForeground(
          this,
          NOTIFICATION_ID,
          notification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
        )
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
      renewWakeLock()
    } catch (_: Throwable) {
      runningFlag.set(false)
      releaseWakeLock()
      stopSelf()
      return START_NOT_STICKY
    }

    return START_STICKY
  }

  override fun onTimeout(startId: Int, fgsType: Int) {
    // Android 15 (API 35+) enforces a 6-hour dataSync foreground service budget.
    // Stop cleanly before the OS raises RemoteServiceException.
    runningFlag.set(false)
    releaseWakeLock()
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf(startId)
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    runningFlag.set(false)
    activeCountState.set(0)
    releaseWakeLock()
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf()
    super.onTaskRemoved(rootIntent)
  }

  override fun onDestroy() {
    runningFlag.set(false)
    releaseWakeLock()
    super.onDestroy()
  }

  private fun renewWakeLock() {
    val powerManager = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
    val lock = wakeLock ?: powerManager.newWakeLock(
      PowerManager.PARTIAL_WAKE_LOCK,
      WAKE_LOCK_TAG,
    ).apply {
      setReferenceCounted(false)
      wakeLock = this
    }
    try {
      lock.acquire(WAKE_LOCK_TIMEOUT_MS)
    } catch (_: SecurityException) {
      // Ignore if WAKE_LOCK is denied on customized ROMs; foreground service still runs.
    }
  }

  private fun releaseWakeLock() {
    val lock = wakeLock ?: return
    wakeLock = null
    try {
      if (lock.isHeld) {
        lock.release()
      }
    } catch (_: Throwable) {
      // Ignore already-released locks.
    }
  }

  companion object {
    const val CHANNEL_ID = "t3-background-keepalive"
    const val NOTIFICATION_ID = 73101
    const val ACTION_START = "expo.modules.t3backgroundkeepalive.ACTION_START"
    const val ACTION_UPDATE = "expo.modules.t3backgroundkeepalive.ACTION_UPDATE"
    const val ACTION_STOP = "expo.modules.t3backgroundkeepalive.ACTION_STOP"
    const val EXTRA_TITLE = "title"
    const val EXTRA_BODY = "body"
    const val EXTRA_ACTIVE_COUNT = "activeCount"

    private const val DEFAULT_TITLE = "T3 Code connected"
    private const val WAKE_LOCK_TAG = "T3Code:BackgroundKeepalive"
    private const val WAKE_LOCK_TIMEOUT_MS = 10 * 60 * 1000L

    private fun defaultBodyFor(activeCount: Int): String = when {
      activeCount <= 0 -> "Keeping live sessions synced for instant resume"
      activeCount == 1 -> "1 environment active · instant resume enabled"
      else -> "$activeCount environments active · instant resume enabled"
    }

    private val runningFlag = AtomicBoolean(false)
    private val activeCountState = AtomicInteger(0)
    private val startedAtMsState = AtomicLong(0L)
    private val lastHeartbeatAtMsState = AtomicLong(0L)

    fun startOrUpdate(
      context: Context,
      activeCount: Int,
      title: String? = null,
      body: String? = null,
      updateOnly: Boolean = false,
    ): Boolean {
      if (updateOnly && !runningFlag.get()) {
        return false
      }
      val normalizedCount = activeCount.coerceAtLeast(0)
      val resolvedTitle = title?.takeIf { it.isNotBlank() } ?: DEFAULT_TITLE
      val resolvedBody = body?.takeIf { it.isNotBlank() } ?: defaultBodyFor(normalizedCount)
      ensureChannel(context)
      val intent = Intent(context, T3BackgroundKeepaliveService::class.java).apply {
        action = if (updateOnly) ACTION_UPDATE else ACTION_START
        putExtra(EXTRA_TITLE, resolvedTitle)
        putExtra(EXTRA_BODY, resolvedBody)
        putExtra(EXTRA_ACTIVE_COUNT, normalizedCount)
      }
      return try {
        if (runningFlag.get()) {
          // Service is already foregrounded: update notification & heartbeat directly without re-triggering FGS start restrictions.
          val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
          manager?.notify(NOTIFICATION_ID, buildNotification(context, resolvedTitle, resolvedBody))
          activeCountState.set(normalizedCount)
          lastHeartbeatAtMsState.set(System.currentTimeMillis())
          true
        } else {
          ContextCompat.startForegroundService(context, intent)
          true
        }
      } catch (error: Throwable) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
          error is ForegroundServiceStartNotAllowedException
        ) {
          runningFlag.set(false)
          false
        } else {
          runningFlag.set(false)
          false
        }
      }
    }

    fun heartbeat(): Long {
      if (!runningFlag.get()) {
        return 0L
      }
      val now = System.currentTimeMillis()
      lastHeartbeatAtMsState.set(now)
      return now
    }

    fun stop(context: Context): Boolean {
      runningFlag.set(false)
      activeCountState.set(0)
      return try {
        val intent = Intent(context, T3BackgroundKeepaliveService::class.java).apply {
          action = ACTION_STOP
        }
        context.stopService(intent)
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        manager?.cancel(NOTIFICATION_ID)
        true
      } catch (_: Throwable) {
        false
      }
    }

    fun statusSnapshot(): Map<String, Any> = mapOf(
      "running" to runningFlag.get(),
      "activeCount" to activeCountState.get(),
      "startedAtMs" to startedAtMsState.get().toDouble(),
      "lastHeartbeatAtMs" to lastHeartbeatAtMsState.get().toDouble(),
    )

    private fun ensureChannel(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      if (manager.getNotificationChannel(CHANNEL_ID) != null) return
      val channel = NotificationChannel(
        CHANNEL_ID,
        "Background Connection",
        NotificationManager.IMPORTANCE_LOW,
      ).apply {
        description = "Maintains live T3 Code sessions in the background for instant resume"
        setShowBadge(false)
        enableLights(false)
        enableVibration(false)
        setSound(null, null)
      }
      manager.createNotificationChannel(channel)
    }

    private fun buildNotification(context: Context, title: String, body: String): Notification {
      val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)?.apply {
        addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      }
      val pendingIntent = if (launchIntent != null) {
        PendingIntent.getActivity(
          context,
          NOTIFICATION_ID,
          launchIntent,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
      } else {
        null
      }

      val iconRes = context.applicationInfo.icon.takeIf { it != 0 }
        ?: android.R.drawable.stat_notify_sync_noanim

      return NotificationCompat.Builder(context, CHANNEL_ID)
        .setSmallIcon(iconRes)
        .setContentTitle(title)
        .setContentText(body)
        .setOngoing(true)
        .setSilent(true)
        .setOnlyAlertOnce(true)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setCategory(NotificationCompat.CATEGORY_SERVICE)
        .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_DEFERRED)
        .apply {
          if (pendingIntent != null) {
            setContentIntent(pendingIntent)
          }
        }
        .build()
    }
  }
}
