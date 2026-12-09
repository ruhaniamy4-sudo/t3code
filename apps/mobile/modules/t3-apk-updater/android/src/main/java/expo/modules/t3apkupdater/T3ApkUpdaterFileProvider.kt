package expo.modules.t3apkupdater

import androidx.core.content.FileProvider

/** Dedicated FileProvider subclass so Gradle manifest merging never collides with expo-file-system. */
class T3ApkUpdaterFileProvider : FileProvider()
