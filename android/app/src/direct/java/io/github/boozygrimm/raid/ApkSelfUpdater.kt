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
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Self-updater for the `direct` flavor (4PDA / direct APK distribution).
 * Checks GitHub Releases API for newer `apk-vX.Y.Z` tags, downloads the
 * `-direct-release.apk` asset, verifies SHA-256 against `SHA256SUMS.txt`,
 * and launches the standard Android package installer via FileProvider.
 * Fails closed: the APK is refused unless a matching checksum is available.
 */
class ApkSelfUpdater(private val context: Context) {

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

    /**
     * Install a specific release the game asked for (the API already told the
     * player a newer build exists). Still refuses anything not newer than the
     * running version, so a stale or hostile response cannot downgrade the app.
     */
    fun prepareRelease(versionName: String, apkUrl: String, apkFileName: String, sumsUrl: String?): PendingRelease? {
        val cleanVersion = versionName.trim()
        val cleanUrl = apkUrl.trim()
        if (cleanVersion.isEmpty() || !cleanUrl.startsWith("https://")) return null
        if (!isNewerSemver(cleanVersion, BuildConfig.VERSION_NAME)) return null
        return PendingRelease(cleanVersion, cleanUrl, apkFileName, sumsUrl).also { pendingRelease = it }
    }

    suspend fun checkLatestRelease(): PendingRelease? = withContext(Dispatchers.IO) {
        try {
            val body = httpGetString(BuildConfig.GITHUB_RELEASES_API) ?: return@withContext pendingRelease
            val release = JSONObject(body)
            val tag = release.optString("tag_name", "").trim()
            val remoteVer = tag.removePrefix("apk-v").removePrefix("v")
            if (remoteVer.isEmpty() || !isNewerSemver(remoteVer, BuildConfig.VERSION_NAME)) {
                return@withContext null
            }
            val assets = release.optJSONArray("assets") ?: return@withContext null
            var apkUrl: String? = null
            var apkName = ""
            var sumsUrl: String? = null
            for (i in 0 until assets.length()) {
                val item = assets.optJSONObject(i) ?: continue
                val name = item.optString("name", "")
                val dl = item.optString("browser_download_url", "")
                if (name.endsWith("-direct-release.apk") && dl.startsWith("https://")) {
                    apkUrl = dl
                    apkName = name
                } else if (name.equals("SHA256SUMS.txt", ignoreCase = true) && dl.startsWith("https://")) {
                    sumsUrl = dl
                }
            }
            if (apkUrl == null) return@withContext null
            PendingRelease(remoteVer, apkUrl, apkName, sumsUrl).also { pendingRelease = it }
        } catch (exc: Exception) {
            // A draft window or the anonymous API rate limit must not erase a
            // release the game already discovered through our own API.
            Log.w(TAG, "APK release check failed: ${exc.message}")
            pendingRelease
        }
    }

    fun downloadAndInstallPending(activity: MainActivity) {
        val rel = pendingRelease ?: return
        if (downloading) return
        downloading = true
        Toast.makeText(activity, "Downloading APK ${rel.versionName}…", Toast.LENGTH_SHORT).show()

        CoroutineScope(Dispatchers.IO).launch {
            try {
                val expectedSha = rel.sumsUrl?.let { fetchExpectedSha(it, rel.apkFileName) }
                if (expectedSha == null) {
                    throw SecurityException("APK integrity cannot be verified (no SHA-256 match) — refusing to install")
                }
                val outDir = File(context.cacheDir, "apk_updates").apply { mkdirs() }
                val outFile = File(outDir, rel.apkFileName)
                val bytes = httpGetBytes(rel.apkUrl)
                    ?: throw IllegalStateException("Download failed")
                val actual = OtaUpdater.sha256Hex(bytes)
                if (!actual.equals(expectedSha, ignoreCase = true)) {
                    throw SecurityException("APK SHA-256 mismatch")
                }
                outFile.writeBytes(bytes)
                val uri: Uri = FileProvider.getUriForFile(
                    context,
                    "${context.packageName}.apkprovider",
                    outFile,
                )
                withContext(Dispatchers.Main) {
                    val intent = Intent(Intent.ACTION_VIEW).apply {
                        setDataAndType(uri, "application/vnd.android.package-archive")
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    activity.startActivity(intent)
                }
            } catch (exc: Exception) {
                Log.w(TAG, "APK download/install failed: ${exc.message}")
                withContext(Dispatchers.Main) {
                    Toast.makeText(activity, "APK update failed: ${exc.message}", Toast.LENGTH_LONG).show()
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
            if (parts.size >= 2) {
                val name = parts[1].removePrefix("*")
                if (name == fileName) {
                    return parts[0]
                }
            }
        }
        return null
    }

    private fun httpGetString(urlStr: String): String? = httpGetBytes(urlStr)?.toString(Charsets.UTF_8)

    private fun httpGetBytes(urlStr: String): ByteArray? {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 10_000
            readTimeout = 30_000
            instanceFollowRedirects = true
            setRequestProperty("Accept", "application/vnd.github+json")
            setRequestProperty("User-Agent", "RaidAndroid/${BuildConfig.VERSION_NAME}")
        }
        return try {
            if (conn.responseCode != HttpURLConnection.HTTP_OK) return null
            conn.inputStream.use { it.readBytes() }
        } finally {
            conn.disconnect()
        }
    }

    companion object {
        private const val TAG = "RaidApkSelfUpdater"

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
