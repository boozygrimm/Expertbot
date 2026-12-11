package io.github.boozygrimm.raid

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.HapticFeedbackConstants
import android.view.ViewGroup
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.JavascriptInterface
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewClientCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import android.content.ComponentName
import android.content.pm.PackageManager
import android.util.Log
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.FileInputStream
import java.util.Calendar
import java.util.Locale

class MainActivity : AppCompatActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var sessionStore: SessionStore
    private lateinit var otaUpdater: OtaUpdater
    private lateinit var apkUpdater: ApkSelfUpdater
    private lateinit var jsBridge: RaidJsBridge
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var webViewReady = false
    private var pendingFilePathCallback: ValueCallback<Array<Uri>>? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        val callback = pendingFilePathCallback
        pendingFilePathCallback = null
        if (callback == null) return@registerForActivityResult
        if (result.resultCode != Activity.RESULT_OK) {
            callback.onReceiveValue(null)
            return@registerForActivityResult
        }
        val data = result.data
        val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, data)
            ?: data?.data?.let { arrayOf(it) }
        callback.onReceiveValue(uris)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        updateLauncherIconIfNeeded()

        val bgColor = Color.parseColor(APP_BG_HEX)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        @Suppress("DEPRECATION")
        window.statusBarColor = bgColor
        @Suppress("DEPRECATION")
        window.navigationBarColor = bgColor
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        sessionStore = SessionStore(this)
        otaUpdater = OtaUpdater(this)
        apkUpdater = ApkSelfUpdater(this)

        // Activate any already-downloaded & SHA-256 verified Web-OTA build before loading WebView.
        otaUpdater.activatePendingIfPresent()

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(bgColor)
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }

        webView = WebView(this).apply {
            setBackgroundColor(bgColor)
            overScrollMode = WebView.OVER_SCROLL_NEVER
            isHorizontalScrollBarEnabled = false
            isVerticalScrollBarEnabled = false
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }
        rootContainer.addView(webView)
        setContentView(rootContainer)

        // Apply system bar, display cutout & IME insets to the outer FrameLayout.
        // WebView ignores its own padding, so padding the container keeps the game
        // cleanly below the status bar/notch and above navigation bars & keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(
                bars.left,
                bars.top,
                bars.right,
                maxOf(bars.bottom, ime.bottom),
            )
            insets
        }
        ViewCompat.requestApplyInsets(rootContainer)

        val pathHandler = OtaFirstPathHandler(this, otaUpdater)
        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/", pathHandler)
            .build()

        jsBridge = RaidJsBridge(this, sessionStore, otaUpdater, apkUpdater)

        with(webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            // Needed so WebView can read content:// URIs picked via the system media chooser.
            allowContentAccess = true
            cacheMode = WebSettings.LOAD_DEFAULT
            builtInZoomControls = false
            displayZoomControls = false
            setSupportZoom(false)
        }

        webView.addJavascriptInterface(jsBridge, "RaidAndroid")
        webView.addJavascriptInterface(RaidDebugBridge(), "RaidDebug")
        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?,
            ): Boolean {
                pendingFilePathCallback?.onReceiveValue(null)
                pendingFilePathCallback = filePathCallback
                return try {
                    val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                        putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("image/*", "video/*"))
                    }
                    fileChooserLauncher.launch(
                        Intent.createChooser(intent, getString(R.string.choose_media_title)),
                    )
                    true
                } catch (_: Exception) {
                    pendingFilePathCallback?.onReceiveValue(null)
                    pendingFilePathCallback = null
                    false
                }
            }
        }
        webView.webViewClient = object : WebViewClientCompat() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest,
            ): WebResourceResponse? {
                val url = request.url
                if (url.host == "appassets.androidplatform.net") {
                    val rangeHeader = request.requestHeaders["Range"] ?: request.requestHeaders["range"]
                    if (!rangeHeader.isNullOrBlank()) {
                        val ranged = pathHandler.handleRange(url.path.orEmpty(), rangeHeader)
                        if (ranged != null) return ranged
                    }
                }
                return assetLoader.shouldInterceptRequest(url)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest,
            ): Boolean {
                val url = request.url.toString()
                if (url.startsWith(LOCAL_ORIGIN)) return false
                jsBridge.openExternalUrl(url)
                return true
            }

            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                webViewReady = true
                pushOtaStatusToWeb()
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "(function(){ return typeof window.__RAID_ANDROID_BACK__ === 'function' ? !!window.__RAID_ANDROID_BACK__() : false; })()",
                ) { result ->
                    if (result != "true") {
                        finish()
                    }
                }
            }
        })

        reloadGameBundle()
        runBackgroundUpdateChecks()
    }

    /**
     * Flips the launcher icon between the default emblem and the New-Year one while
     * the Christmas-tree event window runs (1 December – 31 January, device-local date).
     * Implemented with activity-alias toggles, so the switch happens entirely
     * in-app — no reinstall, no permissions, no OTA. The aliases and both icons are
     * baked into the APK; the launcher refreshes within seconds of the toggle.
     */
    private fun updateLauncherIconIfNeeded() {
        try {
            val pm = packageManager
            val defaultAlias = ComponentName(this, "io.github.boozygrimm.raid.MainActivityDefault")
            val treeAlias = ComponentName(this, "io.github.boozygrimm.raid.MainActivityTree")
            val month = Calendar.getInstance().get(Calendar.MONTH)
            val treeSeason = month == Calendar.DECEMBER || month == Calendar.JANUARY
            fun effective(component: ComponentName, manifestDefault: Boolean): Boolean = when (
                pm.getComponentEnabledSetting(component)
            ) {
                PackageManager.COMPONENT_ENABLED_STATE_ENABLED -> true
                PackageManager.COMPONENT_ENABLED_STATE_DISABLED -> false
                else -> manifestDefault // COMPONENT_ENABLED_STATE_DEFAULT → manifest enabled= value
            }
            val treeOn = effective(treeAlias, false)
            if (treeOn == treeSeason) return
            val enable = if (treeSeason) treeAlias else defaultAlias
            val disable = if (treeSeason) defaultAlias else treeAlias
            pm.setComponentEnabledSetting(enable, PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP)
            pm.setComponentEnabledSetting(disable, PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP)
            Log.i(TAG, "launcher icon -> ${if (treeSeason) "tree" else "default"}")
        } catch (e: Exception) {
            // Icon toggle is cosmetic; never let it break startup.
            Log.w(TAG, "launcher icon switch skipped: ${e.message}")
        }
    }

    fun reloadGameBundle() {
        val build = otaUpdater.currentActiveBuildId().orEmpty()
        val url = Uri.parse(LOCAL_ORIGIN + "lunapark-raid-magitech.html")
            .buildUpon()
            .appendQueryParameter("android", "1")
            .apply { if (build.isNotEmpty()) appendQueryParameter("v", build) }
            .build()
            .toString()
        webView.loadUrl(url)
    }

    fun performWebViewHaptic(constant: Int) {
        try {
            @Suppress("DEPRECATION")
            webView.performHapticFeedback(constant, HapticFeedbackConstants.FLAG_IGNORE_VIEW_SETTING)
        } catch (_: Exception) {
            // Ignore if view is detached
        }
    }

    private fun runBackgroundUpdateChecks() {
        scope.launch {
            val newWebBuild = otaUpdater.checkAndDownloadUpdate()
            val newApk = if (BuildConfig.SELF_UPDATE_ENABLED) apkUpdater.checkLatestRelease() else null
            if (newWebBuild != null || newApk != null) {
                pushOtaStatusToWeb()
            }
        }
    }

    private fun pushOtaStatusToWeb() {
        if (!webViewReady) return
        val json = jsBridge.getOtaStatusJson()
        val quoted = JSONObject.quote(json)
        webView.evaluateJavascript(
            "if (typeof window.__RAID_ANDROID_OTA_READY__ === 'function') window.__RAID_ANDROID_OTA_READY__($quoted);",
            null,
        )
    }

    override fun onPause() {
        super.onPause()
        webView.onPause()
        webView.pauseTimers()
    }

    override fun onResume() {
        super.onResume()
        updateLauncherIconIfNeeded()
        webView.onResume()
        webView.resumeTimers()
        if (webViewReady) {
            webView.evaluateJavascript(
                "if (typeof window.__RAID_ANDROID_APP_RESUMED__ === 'function') window.__RAID_ANDROID_APP_RESUMED__();",
                null,
            )
        }
    }

    override fun onDestroy() {
        pendingFilePathCallback?.onReceiveValue(null)
        pendingFilePathCallback = null
        scope.cancel()
        webView.destroy()
        super.onDestroy()
    }

    // Dev-tools gate for the web bundle. Only BuildConfig.DEBUG builds report
    // toolsEnabled(); release and store builds report false, so the hidden
    // Settings fieldset stays off and the date offset is ignored.
    private inner class RaidDebugBridge {
        @JavascriptInterface
        fun toolsEnabled(): Boolean = BuildConfig.DEBUG
    }

    private class OtaFirstPathHandler(
        private val context: MainActivity,
        private val otaUpdater: OtaUpdater,
    ) : WebViewAssetLoader.PathHandler {

        fun handleRange(rawPath: String, rangeHeader: String): WebResourceResponse? {
            val clean = OtaUpdater.sanitizeRelativePath(rawPath) ?: return null
            val mime = guessMimeType(clean)
            if (!mime.startsWith("audio/")) return null
            val bytes = readBytes(clean) ?: return null
            val total = bytes.size
            if (total == 0) return null

            val match = Regex("bytes=(\\d*)-(\\d*)").find(rangeHeader)
            val start = match?.groupValues?.getOrNull(1)?.toIntOrNull() ?: 0
            val endRaw = match?.groupValues?.getOrNull(2)?.toIntOrNull()
            val safeStart = start.coerceIn(0, total - 1)
            val safeEnd = (endRaw ?: (total - 1)).coerceIn(safeStart, total - 1)
            val length = safeEnd - safeStart + 1
            val headers = mapOf(
                "Accept-Ranges" to "bytes",
                "Content-Range" to "bytes $safeStart-$safeEnd/$total",
                "Content-Length" to length.toString(),
            )
            return WebResourceResponse(
                mime,
                null,
                206,
                "Partial Content",
                headers,
                ByteArrayInputStream(bytes, safeStart, length),
            )
        }

        private fun readBytes(clean: String): ByteArray? {
            val otaFile = otaUpdater.resolveActiveFile(clean)
            if (otaFile != null && otaFile.isFile) {
                return try { otaFile.readBytes() } catch (_: Exception) { null }
            }
            return try {
                context.assets.open("web/$clean").use { it.readBytes() }
            } catch (_: Exception) {
                null
            }
        }

        override fun handle(path: String): WebResourceResponse? {
            val clean = OtaUpdater.sanitizeRelativePath(path) ?: return null
            val mime = guessMimeType(clean)

            // 1. Prefer verified Web-OTA file if present
            val otaFile = otaUpdater.resolveActiveFile(clean)
            if (otaFile != null && otaFile.isFile) {
                return try {
                    WebResourceResponse(mime, if (mime.startsWith("text/")) "UTF-8" else null, FileInputStream(otaFile))
                } catch (_: Exception) {
                    null
                }
            }

            // 2. Fallback to bundled APK asset under assets/web/
            return try {
                val stream = context.assets.open("web/$clean")
                WebResourceResponse(mime, if (mime.startsWith("text/")) "UTF-8" else null, stream)
            } catch (_: Exception) {
                null
            }
        }

        private fun guessMimeType(path: String): String {
            val lower = path.lowercase(Locale.ROOT)
            return when {
                lower.endsWith(".html") -> "text/html"
                lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript"
                lower.endsWith(".css") -> "text/css"
                lower.endsWith(".json") -> "application/json"
                lower.endsWith(".webp") -> "image/webp"
                lower.endsWith(".png") -> "image/png"
                lower.endsWith(".svg") -> "image/svg+xml"
                lower.endsWith(".mp3") -> "audio/mpeg"
                lower.endsWith(".ogg") -> "audio/ogg"
                else -> "application/octet-stream"
            }
        }
    }

    companion object {
        private const val TAG = "RAID"
        private const val LOCAL_ORIGIN = "https://appassets.androidplatform.net/"
        private const val APP_BG_HEX = "#071718"
    }
}
