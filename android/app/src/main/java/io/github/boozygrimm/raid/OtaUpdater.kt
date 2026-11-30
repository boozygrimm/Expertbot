package io.github.boozygrimm.raid

import android.content.Context
import android.util.Log
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Incremental SHA-256 Web-OTA updater backed by raid-manifest.json on GitHub Pages.
 *
 * - Activates any previously downloaded & verified pending build on cold launch.
 * - In the background, fetches raid-manifest.json, reuses unchanged files from the
 *   current active build or bundled APK assets, downloads only changed files into
 *   a staging directory, verifies every SHA-256 digest, and marks the build ready.
 */
class OtaUpdater(private val context: Context) {

    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val otaRoot = File(appContext.filesDir, "ota")
    private val buildsDir = File(otaRoot, "builds")
    private val stagingDir = File(otaRoot, "staging")

    @Volatile
    var pendingReadyBuildId: String? = prefs.getString(KEY_PENDING_BUILD, null)
        private set

    fun activatePendingIfPresent(): String? {
        val bundledBuild = readBundledBuildId()
        val lastBundled = prefs.getString(KEY_BUNDLED_BUILD, null)
        if (bundledBuild != null && lastBundled != null && bundledBuild != lastBundled) {
            // APK itself was upgraded with a newer bundled web build — drop older OTA overrides.
            clearAllOtaState(bundledBuild)
            return bundledBuild
        }
        if (bundledBuild != null && lastBundled == null) {
            prefs.edit().putString(KEY_BUNDLED_BUILD, bundledBuild).apply()
        }

        val pending = prefs.getString(KEY_PENDING_BUILD, null)
        if (!pending.isNullOrBlank()) {
            val targetDir = File(buildsDir, pending)
            if (isBuildDirValid(targetDir)) {
                prefs.edit()
                    .putString(KEY_ACTIVE_BUILD, pending)
                    .remove(KEY_PENDING_BUILD)
                    .apply()
                pendingReadyBuildId = null
                pruneOldBuilds(keepBuildId = pending)
                return pending
            } else {
                prefs.edit().remove(KEY_PENDING_BUILD).apply()
                pendingReadyBuildId = null
            }
        }
        return currentActiveBuildId()
    }

    fun currentActiveBuildId(): String? {
        val active = prefs.getString(KEY_ACTIVE_BUILD, null)
        if (!active.isNullOrBlank() && isBuildDirValid(File(buildsDir, active))) {
            return active
        }
        return readBundledBuildId()
    }

    fun resolveActiveFile(relativePath: String): File? {
        val clean = sanitizeRelativePath(relativePath) ?: return null
        val active = prefs.getString(KEY_ACTIVE_BUILD, null) ?: return null
        val candidate = File(File(buildsDir, active), clean)
        return if (candidate.isFile) candidate else null
    }

    fun promotePendingNow(): Boolean {
        val pending = pendingReadyBuildId ?: prefs.getString(KEY_PENDING_BUILD, null) ?: return false
        val targetDir = File(buildsDir, pending)
        if (!isBuildDirValid(targetDir)) return false
        prefs.edit()
            .putString(KEY_ACTIVE_BUILD, pending)
            .remove(KEY_PENDING_BUILD)
            .apply()
        pendingReadyBuildId = null
        pruneOldBuilds(keepBuildId = pending)
        return true
    }

    suspend fun checkAndDownloadUpdate(): String? = withContext(Dispatchers.IO) {
        try {
            val manifestUrl = BuildConfig.OTA_BASE_URL + "raid-manifest.json?t=" + System.currentTimeMillis()
            val manifestBytes = httpGetBytes(manifestUrl) ?: return@withContext null
            val manifest = JSONObject(manifestBytes.toString(Charsets.UTF_8))
            if (manifest.optInt("schema", 0) != 1) return@withContext null

            val minApkCode = manifest.optInt("min_apk_version_code", 1)
            if (minApkCode > BuildConfig.VERSION_CODE) {
                Log.i(TAG, "Skipping Web-OTA: requires APK versionCode >= $minApkCode")
                return@withContext null
            }

            val remoteBuild = manifest.optString("build_id", "").trim()
            if (!BUILD_ID_RE.matches(remoteBuild)) return@withContext null

            val currentBuild = currentActiveBuildId()
            if (remoteBuild == currentBuild) return@withContext null
            if (remoteBuild == pendingReadyBuildId && isBuildDirValid(File(buildsDir, remoteBuild))) {
                return@withContext remoteBuild
            }

            val bundledHashes = readBundledManifestHashes()
            val activeBuildDir = prefs.getString(KEY_ACTIVE_BUILD, null)?.let { File(buildsDir, it) }
            val activeHashes = activeBuildDir?.let { readDirManifestHashes(it) } ?: emptyMap()

            val stageDir = File(stagingDir, remoteBuild)
            if (stageDir.exists()) stageDir.deleteRecursively()
            stageDir.mkdirs()

            val entries = mutableListOf<Pair<String, String>>()
            val entryObj = manifest.getJSONObject("entry")
            entries += entryObj.getString("path") to entryObj.getString("sha256")
            val filesArr = manifest.getJSONArray("files")
            for (i in 0 until filesArr.length()) {
                val item = filesArr.getJSONObject(i)
                entries += item.getString("path") to item.getString("sha256")
            }

            for ((rawPath, expectedSha) in entries) {
                val rel = sanitizeRelativePath(rawPath) ?: return@withContext null
                val dest = File(stageDir, rel)
                dest.parentFile?.mkdirs()

                val reused = tryReuseExistingFile(
                    rel = rel,
                    expectedSha = expectedSha,
                    dest = dest,
                    activeBuildDir = activeBuildDir,
                    activeHashes = activeHashes,
                    bundledHashes = bundledHashes,
                )
                if (!reused) {
                    val fileUrl = BuildConfig.OTA_BASE_URL + rel + "?v=" + remoteBuild
                    val bytes = httpGetBytes(fileUrl) ?: return@withContext null
                    val actualSha = sha256Hex(bytes)
                    if (!actualSha.equals(expectedSha, ignoreCase = true)) {
                        Log.w(TAG, "SHA-256 mismatch for $rel: expected $expectedSha got $actualSha")
                        stageDir.deleteRecursively()
                        return@withContext null
                    }
                    dest.writeBytes(bytes)
                }
            }

            File(stageDir, "raid-manifest.json").writeBytes(manifestBytes)

            buildsDir.mkdirs()
            val finalDir = File(buildsDir, remoteBuild)
            if (finalDir.exists()) finalDir.deleteRecursively()
            if (!stageDir.renameTo(finalDir)) {
                stageDir.copyRecursively(finalDir, overwrite = true)
                stageDir.deleteRecursively()
            }

            prefs.edit().putString(KEY_PENDING_BUILD, remoteBuild).apply()
            pendingReadyBuildId = remoteBuild
            Log.i(TAG, "Web-OTA build $remoteBuild downloaded and verified")
            remoteBuild
        } catch (exc: Exception) {
            Log.w(TAG, "Web-OTA check failed: ${exc.message}")
            null
        }
    }

    private fun tryReuseExistingFile(
        rel: String,
        expectedSha: String,
        dest: File,
        activeBuildDir: File?,
        activeHashes: Map<String, String>,
        bundledHashes: Map<String, String>,
    ): Boolean {
        if (activeBuildDir != null && activeHashes[rel].equals(expectedSha, ignoreCase = true)) {
            val src = File(activeBuildDir, rel)
            if (src.isFile && sha256File(src).equals(expectedSha, ignoreCase = true)) {
                src.copyTo(dest, overwrite = true)
                return true
            }
        }
        if (bundledHashes[rel].equals(expectedSha, ignoreCase = true)) {
            return try {
                appContext.assets.open("web/$rel").use { input ->
                    val bytes = input.readBytes()
                    if (sha256Hex(bytes).equals(expectedSha, ignoreCase = true)) {
                        dest.writeBytes(bytes)
                        true
                    } else {
                        false
                    }
                }
            } catch (_: Exception) {
                false
            }
        }
        return false
    }

    private fun isBuildDirValid(dir: File): Boolean {
        return dir.isDirectory
            && File(dir, "lunapark-raid-magitech.html").isFile
            && File(dir, "raid-manifest.json").isFile
    }

    private fun pruneOldBuilds(keepBuildId: String) {
        buildsDir.listFiles()?.forEach { child ->
            if (child.name != keepBuildId) child.deleteRecursively()
        }
        stagingDir.deleteRecursively()
    }

    private fun clearAllOtaState(newBundledBuild: String) {
        otaRoot.deleteRecursively()
        prefs.edit()
            .remove(KEY_ACTIVE_BUILD)
            .remove(KEY_PENDING_BUILD)
            .putString(KEY_BUNDLED_BUILD, newBundledBuild)
            .apply()
        pendingReadyBuildId = null
    }

    private fun readBundledBuildId(): String? {
        return try {
            appContext.assets.open("web/raid-manifest.json").use { input ->
                val obj = JSONObject(input.readBytes().toString(Charsets.UTF_8))
                obj.optString("build_id", "").takeIf { BUILD_ID_RE.matches(it) }
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun readBundledManifestHashes(): Map<String, String> {
        return try {
            appContext.assets.open("web/raid-manifest.json").use { parseManifestHashes(it) }
        } catch (_: Exception) {
            emptyMap()
        }
    }

    private fun readDirManifestHashes(dir: File): Map<String, String> {
        val file = File(dir, "raid-manifest.json")
        if (!file.isFile) return emptyMap()
        return try {
            FileInputStream(file).use { parseManifestHashes(it) }
        } catch (_: Exception) {
            emptyMap()
        }
    }

    private fun parseManifestHashes(stream: InputStream): Map<String, String> {
        val obj = JSONObject(stream.readBytes().toString(Charsets.UTF_8))
        val map = HashMap<String, String>()
        obj.optJSONObject("entry")?.let {
            map[it.optString("path")] = it.optString("sha256")
        }
        val files = obj.optJSONArray("files")
        if (files != null) {
            for (i in 0 until files.length()) {
                val item = files.optJSONObject(i) ?: continue
                map[item.optString("path")] = item.optString("sha256")
            }
        }
        return map
    }

    private fun httpGetBytes(urlStr: String): ByteArray? {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 10_000
            readTimeout = 20_000
            useCaches = false
            setRequestProperty("Cache-Control", "no-cache")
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
        private const val TAG = "RaidOtaUpdater"
        private const val PREFS_NAME = "raid_ota_state"
        private const val KEY_ACTIVE_BUILD = "active_build_id"
        private const val KEY_PENDING_BUILD = "pending_build_id"
        private const val KEY_BUNDLED_BUILD = "bundled_build_id"
        private val BUILD_ID_RE = Regex("^[0-9a-f]{8,16}$")

        fun sanitizeRelativePath(raw: String): String? {
            val cleaned = raw.trim().trimStart('/')
            if (cleaned.isEmpty() || cleaned.contains("..") || cleaned.contains('\\')) return null
            return cleaned
        }

        fun sha256Hex(bytes: ByteArray): String {
            val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
            return digest.joinToString("") { "%02x".format(it) }
        }

        fun sha256File(file: File): String {
            val md = MessageDigest.getInstance("SHA-256")
            FileInputStream(file).use { input ->
                val buf = ByteArray(16 * 1024)
                while (true) {
                    val read = input.read(buf)
                    if (read <= 0) break
                    md.update(buf, 0, read)
                }
            }
            return md.digest().joinToString("") { "%02x".format(it) }
        }
    }
}
