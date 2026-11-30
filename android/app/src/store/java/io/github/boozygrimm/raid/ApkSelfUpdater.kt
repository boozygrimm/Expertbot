package io.github.boozygrimm.raid

import android.content.Context

/**
 * No-op updater for the `store` flavor (RuStore-compatible build without
 * REQUEST_INSTALL_PACKAGES permission or self-updating APK binary).
 */
class ApkSelfUpdater(@Suppress("UNUSED_PARAMETER") context: Context) {

    data class PendingRelease(val versionName: String)

    val pendingRelease: PendingRelease? = null

    suspend fun checkLatestRelease(): PendingRelease? = null

    fun downloadAndInstallPending(@Suppress("UNUSED_PARAMETER") activity: MainActivity) {
        // Store flavor updates via RuStore only; game content still updates via Web-OTA.
    }
}
