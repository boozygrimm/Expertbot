package io.github.boozygrimm.raid

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.webkit.JavascriptInterface
import org.json.JSONObject

/**
 * JavaScript bridge exposed to the RAID web app as `window.RaidAndroid`.
 * All methods are defensive and never throw uncaught exceptions across the bridge.
 */
class RaidJsBridge(
    private val activity: MainActivity,
    private val sessionStore: SessionStore,
    private val otaUpdater: OtaUpdater,
    private val apkUpdater: ApkSelfUpdater,
) {

    @JavascriptInterface
    fun getAuthToken(): String = sessionStore.authToken

    @JavascriptInterface
    fun getUserJson(): String = sessionStore.userJson

    @JavascriptInterface
    fun getDeviceLabel(): String {
        val manufacturer = Build.MANUFACTURER?.trim().orEmpty()
        val model = Build.MODEL?.trim().orEmpty()
        val name = if (model.startsWith(manufacturer, ignoreCase = true)) model else "$manufacturer $model".trim()
        return "${name.ifEmpty { "Android" }} · Android ${Build.VERSION.RELEASE}".take(64)
    }

    @JavascriptInterface
    fun getAppVersion(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun getFlavor(): String = BuildConfig.FLAVOR_NAME

    @JavascriptInterface
    fun setAuthSession(token: String?, userJson: String?) {
        if (!token.isNullOrBlank() && !userJson.isNullOrBlank()) {
            sessionStore.saveSession(token, userJson)
        }
    }

    @JavascriptInterface
    fun clearAuthSession() {
        sessionStore.clearSession()
    }

    @JavascriptInterface
    fun openExternalUrl(url: String?) {
        val raw = url?.trim().orEmpty()
        if (!raw.startsWith("https://") && !raw.startsWith("tg://")) return
        activity.runOnUiThread {
            try {
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(raw)).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                activity.startActivity(intent)
            } catch (_: Exception) {
                // No handler installed
            }
        }
    }

    @JavascriptInterface
    fun haptic(kind: String?) {
        try {
            val vibrator = getVibrator(activity) ?: return
            if (!vibrator.hasVibrator()) return
            val effect = when (kind) {
                "selection" -> VibrationEffect.createOneShot(12, 70)
                "impact_light" -> VibrationEffect.createOneShot(18, 110)
                "impact_medium" -> VibrationEffect.createOneShot(28, 175)
                "impact_heavy" -> VibrationEffect.createOneShot(42, 235)
                "notify_success" -> VibrationEffect.createWaveform(longArrayOf(0, 18, 40, 26), intArrayOf(0, 120, 0, 210), -1)
                "notify_warning" -> VibrationEffect.createWaveform(longArrayOf(0, 26, 45, 26), intArrayOf(0, 170, 0, 170), -1)
                "notify_error" -> VibrationEffect.createWaveform(longArrayOf(0, 35, 35, 50), intArrayOf(0, 220, 0, 240), -1)
                else -> VibrationEffect.createOneShot(16, 100)
            }
            vibrator.vibrate(effect)
        } catch (_: Exception) {
            // Haptics are optional
        }
    }

    @JavascriptInterface
    fun getOtaStatusJson(): String {
        val webBuild = otaUpdater.pendingReadyBuildId
        val apkRelease = apkUpdater.pendingRelease
        val obj = JSONObject()
        obj.put("ready", !webBuild.isNullOrBlank())
        obj.put("build", webBuild ?: "")
        obj.put("apkUpdate", apkRelease != null)
        obj.put("apkVersion", apkRelease?.versionName ?: "")
        return obj.toString()
    }

    @JavascriptInterface
    fun applyOtaUpdate() {
        activity.runOnUiThread {
            if (otaUpdater.promotePendingNow()) {
                activity.reloadGameBundle()
            }
        }
    }

    @JavascriptInterface
    fun installApkUpdate() {
        activity.runOnUiThread {
            apkUpdater.downloadAndInstallPending(activity)
        }
    }

    @JavascriptInterface
    fun exitApp() {
        activity.runOnUiThread {
            activity.finish()
        }
    }

    private fun getVibrator(context: Context): Vibrator? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
            vm?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
    }
}
