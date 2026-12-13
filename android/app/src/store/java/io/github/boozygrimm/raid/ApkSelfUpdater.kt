package io.github.boozygrimm.raid

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log
import android.widget.Toast
import androidx.core.content.FileProvider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * One-time handoff for the `store` flavor.
 *
 * A store build has no REQUEST_INSTALL_PACKAGES, so it can never install an APK
 * silently — that is deliberate and stays that way for RuStore review. But it
 * CAN hand a downloaded file to Android's own package installer, which asks the
 * user "Update app?" and does the work. That is exactly the one-time move from
 * the store build to the direct build; afterwards the direct flavor updates
 * itself through the normal path.
 *
 * Same integrity rule as the direct flavor: a file without a matching SHA-256
 * from SHA256SUMS.txt is refused, never installed.
 */
class ApkSelfUpdater(@Suppress("UNUSED_PARAMETER") context: Context) {

    // The provider below is declared in the store manifest. It exists ONLY to
    // hand one file to the system installer, not to install anything by itself.
    private val appContext: Context = context

    data class PendingRelease(
        val versionName: String,
        val apkUrl: String,
        val apkFileName: String,
        val sumsUrl: String?,
    )

    @Volatile
    var pendingRelease: PendingRelease? = null
        private set

    @Volatile
    private var downloading = false

    /** Store builds have no background self-update; the game drives the handoff. */
    suspend fun checkLatestRelease(): PendingRelease? = null

    /** Accept a target the game found through our API, after re-checking it is newer. */
    fun prepareRelease(versionName: String, apkUrl: String, apkFileName: String, sumsUrl: String?): PendingRelease? {
        val cleanVersion = versionName.trim()
        val cleanUrl = apkUrl.trim()
        if (cleanVersion.isEmpty() || !cleanUrl.startsWith("https://")) return null
        if (!ApkSelfUpdater.isNewerSemver(cleanVersion, BuildConfig.VERSION_NAME)) return null
        val pending = PendingRelease(cleanVersion, cleanUrl, apkFileName.ifBlank { "raid-android.apk" }, sumsUrl)
        pendingRelease = pending
        return pending
    }

    fun downloadAndInstallPending(activity: MainActivity) {
        val rel = pendingRelease ?: return
        if (downloading) return
        downloading = true
        Toast.makeText(activity, "Скачивание APK ${rel.versionName}…", Toast.LENGTH_SHORT).show()

        CoroutineScope(Dispatchers.IO).launch {
            try {
                val expectedSha = rel.sumsUrl?.let { fetchExpectedSha(it, rel.apkFileName) }
                    ?: throw SecurityException("Нет SHA-256 для файла — установка отменена")
                val outDir = File(appContext.cacheDir, "apk_updates").apply { mkdirs() }
                val outFile = File(outDir, rel.apkFileName)
                val bytes = httpGetBytes(rel.apkUrl) ?: throw IllegalStateException("Скачивание не удалось")
                val actual = OtaUpdater.sha256Hex(bytes)
                if (!actual.equals(expectedSha, ignoreCase = true)) {
                    throw SecurityException("SHA-256 не совпал")
                }
                outFile.writeBytes(bytes)
                val uri: Uri = FileProvider.getUriForFile(
                    appContext,
                    "${appContext.packageName}.apkprovider",
                    outFile,
                )
                withContext(Dispatchers.Main) {
                    // The system installer shows its own confirmation. It is
                    // allowed to install a package the user picked here even
                    // though this app never requested the install permission.
                    val intent = Intent(Intent.ACTION_VIEW).apply {
                        setDataAndType(uri, "application/vnd.android.package-archive")
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        // Some shells need the explicit installer component.
                        putExtra("android.intent.extra.NOT_UNKNOWN_SOURCE", false)
                    }
                    activity.startActivity(intent)
                }
            } catch (exc: Exception) {
                Log.w(TAG, "APK handoff failed: ${exc.message}")
                withContext(Dispatchers.Main) {
                    Toast.makeText(activity, "Не удалось: ${exc.message}", Toast.LENGTH_LONG).show()
                }
            } finally {
                downloading = false
            }
        }
    }

    private fun fetchExpectedSha(sumsUrl: String, fileName: String): String? {
        val text = httpGetString(sumsUrl) ?: return null
        for (line in text.lineSequence()) {
            val parts = line.trim().split(Regex("\\s+"))
            if (parts.size >= 2 && parts[1].removePrefix("*") == fileName) return parts[0]
        }
        return null
    }

    private fun httpGetString(urlStr: String): String? = httpGetBytes(urlStr)?.toString(Charsets.UTF_8)

    private fun httpGetBytes(urlStr: String): ByteArray? {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 15_000
            readTimeout = 60_000
            instanceFollowRedirects = true
            setRequestProperty("User-Agent", "RaidAndroid/${BuildConfig.VERSION_NAME}")
        }
        return try {
            if (conn.responseCode !in 200..299) return null
            conn.inputStream.use { it.readBytes() }
        } finally {
            conn.disconnect()
        }
    }

    companion object {
        private const val TAG = "RaidApkHandoff"

        fun isNewerSemver(remote: String, local: String): Boolean {
            val r = remote.substringBefore('-').split('.').map { it.toIntOrNull() ?: 0 }
            val l = local.substringBefore('-').split('.').map { it.toIntOrNull() ?: 0 }
            val len = maxOf(r.size, l.size)
            for (i in 0 until len) {
                val rv = r.getOrElse(i) { 0 }
                val lv = l.getOrElse(i) { 0 }
                if (rv != lv) return rv > lv
            }
            return false
        }
    }
}
