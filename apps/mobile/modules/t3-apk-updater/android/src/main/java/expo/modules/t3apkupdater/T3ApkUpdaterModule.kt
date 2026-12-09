package expo.modules.t3apkupdater

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.FileProvider
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class T3ApkUpdaterModule : Module() {
  private val activeCancellations = ConcurrentHashMap<String, AtomicBoolean>()

  override fun definition() = ModuleDefinition {
    Name("T3ApkUpdater")

    Events("onDownloadProgress")

    Function("getApkCacheDir") {
      val context = appContext.reactContext ?: return@Function null
      ensureApkCacheDir(context).canonicalPath
    }

    Function("canRequestPackageInstalls") {
      val context = appContext.reactContext ?: return@Function false
      canInstallPackages(context)
    }

    Function("openUnknownAppSourcesSettings") {
      val context = appContext.reactContext ?: return@Function false
      openUnknownSourcesSettings(context)
    }

    Function("cancelDownload") { downloadId: String ->
      val flag = activeCancellations[downloadId]
      if (flag != null) {
        flag.set(true)
        true
      } else {
        false
      }
    }

    Function("cleanupStaleApks") { keepFilePath: String? ->
      val context = appContext.reactContext ?: return@Function 0
      cleanupCacheDir(context, keepFilePath)
    }

    AsyncFunction("downloadApk").Coroutine {
        downloadId: String,
        url: String,
        fileName: String,
        expectedSha256: String?
      ->
      val context = appContext.reactContext ?: error("The Android context is not available.")
      val cancelFlag = AtomicBoolean(false)
      activeCancellations[downloadId] = cancelFlag
      try {
        withContext(Dispatchers.IO) {
          streamDownloadApk(
            context = context,
            downloadId = downloadId,
            rawUrl = url,
            rawFileName = fileName,
            expectedSha256 = expectedSha256,
            cancelFlag = cancelFlag,
          )
        }
      } finally {
        activeCancellations.remove(downloadId, cancelFlag)
      }
    }

    Function("installApk") { filePath: String ->
      val context = appContext.reactContext
        ?: return@Function mapOf(
          "status" to "error",
          "message" to "Android context is not available.",
        )
      launchApkInstaller(context, filePath)
    }
  }

  private fun ensureApkCacheDir(context: Context): File {
    val dir = File(context.cacheDir, APK_CACHE_SUBDIR)
    if (!dir.exists() && !dir.mkdirs()) {
      throw IOException("Failed to create APK update cache directory.")
    }
    return dir
  }

  private fun canInstallPackages(context: Context): Boolean {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      context.packageManager.canRequestPackageInstalls()
    } else {
      true
    }
  }

  private fun openUnknownSourcesSettings(context: Context): Boolean {
    val packageUri = Uri.parse("package:${context.packageName}")
    val primaryIntent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, packageUri)
    } else {
      Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri)
    }.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    return try {
      context.startActivity(primaryIntent)
      true
    } catch (_: ActivityNotFoundException) {
      try {
        context.startActivity(
          Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        )
        true
      } catch (_: ActivityNotFoundException) {
        false
      }
    }
  }

  private fun sanitizeApkFileName(rawFileName: String): String {
    val base = rawFileName.substringAfterLast('/').substringAfterLast('\\').trim()
    val cleaned = base.replace(Regex("[^A-Za-z0-9._-]"), "_")
    val withExt = if (cleaned.lowercase(Locale.US).endsWith(".apk")) cleaned else "$cleaned.apk"
    require(withExt.length > 4 && !withExt.startsWith(".")) {
      "Invalid APK filename."
    }
    return withExt
  }

  private fun validateHttpsDownloadUrl(rawUrl: String): URL {
    val parsed = URL(rawUrl)
    require(parsed.protocol.equals("https", ignoreCase = true)) {
      "APK downloads require HTTPS."
    }
    val host = parsed.host.lowercase(Locale.US)
    val allowed = ALLOWED_DOWNLOAD_HOSTS.any { allowedHost ->
      host == allowedHost || host.endsWith(".$allowedHost")
    }
    require(allowed) {
      "Refusing APK download from untrusted host: $host"
    }
    return parsed
  }

  private fun openFollowingHttpsRedirects(initialUrl: String): HttpURLConnection {
    var currentUrl = validateHttpsDownloadUrl(initialUrl)
    repeat(MAX_REDIRECTS + 1) { hop ->
      val connection = (currentUrl.openConnection() as HttpURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = CONNECT_TIMEOUT_MS
        readTimeout = READ_TIMEOUT_MS
        requestMethod = "GET"
        setRequestProperty("Accept", "application/octet-stream")
        setRequestProperty("User-Agent", "T3Code-Android-Updater")
      }
      val status = connection.responseCode
      if (status in REDIRECT_CODES) {
        val location = connection.getHeaderField("Location")
        connection.disconnect()
        if (location.isNullOrBlank()) {
          throw IOException("APK download redirect did not include a Location header.")
        }
        if (hop >= MAX_REDIRECTS) {
          throw IOException("Too many redirects while downloading APK.")
        }
        val resolved = URL(currentUrl, location).toString()
        currentUrl = validateHttpsDownloadUrl(resolved)
      } else if (status in 200..299) {
        return connection
      } else {
        connection.disconnect()
        throw IOException("APK download failed with HTTP $status.")
      }
    }
    throw IOException("Too many redirects while downloading APK.")
  }

  private fun streamDownloadApk(
    context: Context,
    downloadId: String,
    rawUrl: String,
    rawFileName: String,
    expectedSha256: String?,
    cancelFlag: AtomicBoolean,
  ): Map<String, Any> {
    val safeName = sanitizeApkFileName(rawFileName)
    val cacheDir = ensureApkCacheDir(context)
    val finalFile = File(cacheDir, safeName)
    val partFile = File(cacheDir, "$safeName.part")
    if (partFile.exists()) {
      partFile.delete()
    }

    val normalizedExpected = expectedSha256?.trim()?.lowercase(Locale.US)?.takeIf { it.isNotEmpty() }
    val connection = openFollowingHttpsRedirects(rawUrl)
    try {
      val contentLength = connection.contentLengthLong
      val digest = MessageDigest.getInstance("SHA-256")
      val buffer = ByteArray(BUFFER_SIZE)
      var bytesWritten = 0L
      var lastEmitMs = 0L

      connection.inputStream.use { input ->
        FileOutputStream(partFile).use { output ->
          while (true) {
            if (cancelFlag.get()) {
              throw DownloadCancelledException()
            }
            val read = input.read(buffer)
            if (read == -1) break
            if (read == 0) continue
            output.write(buffer, 0, read)
            digest.update(buffer, 0, read)
            bytesWritten += read

            val now = SystemClock.elapsedRealtime()
            if (now - lastEmitMs >= PROGRESS_INTERVAL_MS) {
              lastEmitMs = now
              emitProgress(downloadId, bytesWritten, contentLength)
            }
          }
          output.fd.sync()
        }
      }

      if (bytesWritten <= 0L) {
        throw IOException("Downloaded APK file is empty.")
      }
      if (contentLength > 0L && bytesWritten != contentLength) {
        throw IOException(
          "Downloaded APK is incomplete ($bytesWritten of $contentLength bytes)."
        )
      }

      val actualSha256 = digest.digest().joinToString("") { byte -> "%02x".format(byte) }
      if (normalizedExpected != null && actualSha256 != normalizedExpected) {
        throw IOException("Downloaded APK SHA-256 checksum mismatch.")
      }

      if (finalFile.exists() && !finalFile.delete()) {
        throw IOException("Failed to replace previously cached APK.")
      }
      if (!partFile.renameTo(finalFile)) {
        partFile.copyTo(finalFile, overwrite = true)
        partFile.delete()
      }

      emitProgress(downloadId, bytesWritten, if (contentLength > 0L) contentLength else bytesWritten)
      cleanupCacheDir(context, finalFile.canonicalPath)

      return mapOf(
        "filePath" to finalFile.canonicalPath,
        "sizeBytes" to bytesWritten.toDouble(),
        "sha256" to actualSha256,
      )
    } catch (error: Throwable) {
      if (partFile.exists()) {
        partFile.delete()
      }
      throw error
    } finally {
      connection.disconnect()
    }
  }

  private fun emitProgress(downloadId: String, bytesWritten: Long, totalBytes: Long) {
    val progress = if (totalBytes > 0L) {
      (bytesWritten.toDouble() / totalBytes.toDouble()).coerceIn(0.0, 1.0)
    } else {
      -1.0
    }
    sendEvent(
      "onDownloadProgress",
      mapOf(
        "downloadId" to downloadId,
        "bytesWritten" to bytesWritten.toDouble(),
        "totalBytes" to totalBytes.toDouble(),
        "progress" to progress,
      ),
    )
  }

  private fun cleanupCacheDir(context: Context, keepFilePath: String?): Int {
    val cacheDir = File(context.cacheDir, APK_CACHE_SUBDIR)
    if (!cacheDir.exists() || !cacheDir.isDirectory) return 0
    val keepCanonical = keepFilePath?.let { runCatching { File(it).canonicalPath }.getOrNull() }
    var removed = 0
    cacheDir.listFiles()?.forEach { child ->
      val childCanonical = runCatching { child.canonicalPath }.getOrNull()
      if (child.isFile && childCanonical != keepCanonical) {
        if (child.delete()) removed += 1
      }
    }
    return removed
  }

  private fun launchApkInstaller(context: Context, filePath: String): Map<String, Any> {
    val cacheDirCanonical = ensureApkCacheDir(context).canonicalFile
    val targetFile = runCatching { File(filePath).canonicalFile }.getOrNull()
      ?: return mapOf("status" to "error", "message" to "Invalid APK path.")

    val cachePrefix = cacheDirCanonical.path + File.separator
    if (!targetFile.path.startsWith(cachePrefix)) {
      return mapOf(
        "status" to "error",
        "message" to "APK file must be inside the updater cache directory.",
      )
    }
    if (!targetFile.isFile || !targetFile.name.lowercase(Locale.US).endsWith(".apk")) {
      return mapOf("status" to "error", "message" to "Downloaded APK file was not found.")
    }
    if (targetFile.length() <= 0L) {
      return mapOf("status" to "error", "message" to "Downloaded APK file is empty.")
    }
    if (!canInstallPackages(context)) {
      return mapOf(
        "status" to "needs-permission",
        "message" to "Allow installing apps from this source to apply the update.",
      )
    }

    val authority = "${context.packageName}$FILE_PROVIDER_SUFFIX"
    val contentUri = FileProvider.getUriForFile(context, authority, targetFile)
    val intent = Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(contentUri, APK_MIME_TYPE)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    return try {
      context.startActivity(intent)
      mapOf("status" to "launched")
    } catch (error: ActivityNotFoundException) {
      mapOf(
        "status" to "error",
        "message" to (error.message ?: "Android package installer is unavailable."),
      )
    }
  }

  private class DownloadCancelledException : IOException("APK download was cancelled.")

  companion object {
    private const val APK_CACHE_SUBDIR = "t3-apk-updates"
    private const val APK_MIME_TYPE = "application/vnd.android.package-archive"
    private const val FILE_PROVIDER_SUFFIX = ".t3apkupdater.fileprovider"
    private const val MAX_REDIRECTS = 5
    private const val CONNECT_TIMEOUT_MS = 15_000
    private const val READ_TIMEOUT_MS = 60_000
    private const val BUFFER_SIZE = 64 * 1024
    private const val PROGRESS_INTERVAL_MS = 120L

    private val REDIRECT_CODES = setOf(301, 302, 303, 307, 308)
    private val ALLOWED_DOWNLOAD_HOSTS = setOf(
      "github.com",
      "api.github.com",
      "githubusercontent.com",
    )
  }
}
