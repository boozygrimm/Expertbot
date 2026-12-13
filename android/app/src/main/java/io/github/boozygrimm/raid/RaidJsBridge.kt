package io.github.boozygrimm.raid

import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.HapticFeedbackConstants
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
    fun haptic(kind: String?): Boolean {
        val vibrator = getVibrator(activity)
        val canVibrate = vibrator != null && vibrator.hasVibrator()
        activity.runOnUiThread {
            var performed = false
            if (canVibrate && vibrator != null) {
                try {
                    val effect = buildVibrationEffect(kind, vibrator.hasAmplitudeControl())
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        val attrs = VibrationAttributes.Builder()
                            .setUsage(VibrationAttributes.USAGE_TOUCH)
                            .build()
                        vibrator.vibrate(effect, attrs)
                    } else {
                        @Suppress("DEPRECATION")
                        val attrs = AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build()
                        @Suppress("DEPRECATION")
                        vibrator.vibrate(effect, attrs)
                    }
                    performed = true
                } catch (_: Exception) {
                    // Fall through to View haptic feedback
                }
            }
            if (!performed) {
                val constant = when (kind) {
                    "selection", "impact_soft" -> HapticFeedbackConstants.CLOCK_TICK
                    "impact_heavy", "notify_warning", "notify_error" -> HapticFeedbackConstants.LONG_PRESS
                    else -> HapticFeedbackConstants.CONTEXT_CLICK
                }
                activity.performWebViewHaptic(constant)
            }
        }
        return true
    }

    private fun buildVibrationEffect(kind: String?, hasAmp: Boolean): VibrationEffect {
        fun amp(value: Int): Int = if (hasAmp) value else VibrationEffect.DEFAULT_AMPLITUDE
        return when (kind) {
            "selection", "impact_soft" -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK)
                } else {
                    VibrationEffect.createOneShot(16, amp(140))
                }
            }
            "impact_light" -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK)
                } else {
                    VibrationEffect.createOneShot(22, amp(180))
                }
            }
            "impact_medium" -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    VibrationEffect.createPredefined(VibrationEffect.EFFECT_HEAVY_CLICK)
                } else {
                    VibrationEffect.createOneShot(32, amp(220))
                }
            }
            "impact_heavy" -> VibrationEffect.createOneShot(46, amp(255))
            "notify_success" -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    VibrationEffect.createPredefined(VibrationEffect.EFFECT_DOUBLE_CLICK)
                } else {
                    VibrationEffect.createWaveform(longArrayOf(0, 22, 42, 32), intArrayOf(0, amp(170), 0, amp(240)), -1)
                }
            }
            "notify_warning" -> VibrationEffect.createWaveform(
                longArrayOf(0, 30, 48, 34),
                intArrayOf(0, amp(220), 0, amp(230)),
                -1,
            )
            "notify_error" -> VibrationEffect.createWaveform(
                longArrayOf(0, 40, 40, 56),
                intArrayOf(0, amp(240), 0, amp(255)),
                -1,
            )
            else -> VibrationEffect.createOneShot(20, amp(165))
        }
    }

    @JavascriptInterface
    fun getOtaStatusJson(): String {
        val webBuild = otaUpdater.pendingReadyBuildId
        val apkRelease = apkUpdater.pendingRelease
        val obj = JSONObject()
        obj.put("ready", !webBuild.isNullOrBlank())
        obj.put("build", webBuild ?: "")
        // The game needs its own version and flavor to ask the API whether a
        // newer Android build exists, and which action fits (install vs store).
        obj.put("versionName", BuildConfig.VERSION_NAME)
        obj.put("versionCode", BuildConfig.VERSION_CODE)
        obj.put("flavor", BuildConfig.FLAVOR_NAME)
        obj.put("selfUpdate", BuildConfig.SELF_UPDATE_ENABLED)
        // 1.2.2 shipped an EMPTY installer for the store flavor: it reports
        // canInstall only from the release that actually has one, so the page
        // never offers an in-place install to an app that would silently do
        // nothing. Older builds fall back to the release page instead.
        obj.put("canInstallApk", BuildConfig.SELF_UPDATE_ENABLED || BuildConfig.VERSION_CODE >= 123)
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

    /**
     * Direct builds install silently after verifying SHA-256; store builds hand
     * the same verified file to Android's own installer, which asks the user
     * "Update app?". Same call, one difference the player can see.
     */
    @JavascriptInterface
    fun installApkUpdate() {
        activity.runOnUiThread {
            apkUpdater.downloadAndInstallPending(activity)
        }
    }

    /**
     * The game asked our API, not GitHub, and found a newer build: register it so
     * the install button has a target. Returns false when the build is unknown
     * or the running app already is that version.
     */
    @JavascriptInterface
    fun prepareApkUpdate(versionName: String?, apkUrl: String?, apkFileName: String?, sumsUrl: String?): Boolean {
        val name = apkFileName?.trim().orEmpty()
        val prepared = apkUpdater.prepareRelease(
            versionName = versionName.orEmpty(),
            apkUrl = apkUrl.orEmpty(),
            // The exact asset name matters: SHA256SUMS.txt is keyed by it.
            apkFileName = if (name.endsWith(".apk")) name else "raid-${versionName.orEmpty()}-direct-release.apk",
            sumsUrl = sumsUrl?.trim()?.takeIf { it.startsWith("https://") },
        )
        if (prepared != null) pushOtaStatus()
        return prepared != null
    }

    /** Fallback link, kept for a page that predates install-in-place. */
    @JavascriptInterface
    fun openApkReleasePage(url: String?) {
        openExternalUrl(url)
    }

    private fun pushOtaStatus() {
        activity.runOnUiThread { activity.pushOtaStatusToWeb() }
    }

    @JavascriptInterface
    fun exitApp() {
        activity.runOnUiThread {
            activity.finish()
        }
    }

    /**
     * Asks the panel to run at [fps] while the game is on screen.
     *
     * Only ever lowers the refresh rate. A high-refresh OLED panel refreshes at
     * its own rate no matter how rarely the game paints, and 120-144 Hz of
     * compositor work is most of the heat a battery-powered phone produces while
     * the board sits still. Asking for the chosen cap therefore does double
     * work: the game paints less often *and* the panel ticks less often.
     *
     * Never asks for more than the panel already runs: raising it is exactly
     * what OEM skins (ColorOS/OxygenOS cap third-party apps, and their game
     * spaces hold the panel high on their own) refuse, and a request they deny
     * would be a no-op with a failed promise attached. [fps] = 0 drops the
     * request and hands the display back to the system.
     */
    @JavascriptInterface
    fun setPreferredFrameRate(fps: Int) {
        activity.runOnUiThread { activity.applyPreferredFrameRate(fps) }
    }

    /**
     * What the display is doing right now, so the settings note can name the
     * real panel rate instead of guessing from a one-time rAF sample.
     */
    @JavascriptInterface
    fun getDisplayFrameRate(): Float {
        return try {
            activity.display?.refreshRate ?: 0f
        } catch (_: Exception) {
            0f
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
