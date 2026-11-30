package io.github.boozygrimm.raid

import android.annotation.SuppressLint
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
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
import org.json.JSONObject
import java.io.FileInputStream
import java.util.Locale

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var sessionStore: SessionStore
    private lateinit var otaUpdater: OtaUpdater
    private lateinit var apkUpdater: ApkSelfUpdater
    private lateinit var jsBridge: RaidJsBridge
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var webViewReady = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, true)
        window.statusBarColor = Color.parseColor("#140E22")
        window.navigationBarColor = Color.parseColor("#140E22")

        sessionStore = SessionStore(this)
        otaUpdater = OtaUpdater(this)
        apkUpdater = ApkSelfUpdater(this)

        // Activate any already-downloaded & SHA-256 verified Web-OTA build before loading WebView.
        otaUpdater.activatePendingIfPresent()

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#140E22"))
            overScrollMode = WebView.OVER_SCROLL_NEVER
            isHorizontalScrollBarEnabled = false
            isVerticalScrollBarEnabled = false
        }
        setContentView(webView)

        ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/", OtaFirstPathHandler(this, otaUpdater))
            .build()

        jsBridge = RaidJsBridge(this, sessionStore, otaUpdater, apkUpdater)

        with(webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            cacheMode = WebSettings.LOAD_DEFAULT
            builtInZoomControls = false
            displayZoomControls = false
            setSupportZoom(false)
        }

        webView.addJavascriptInterface(jsBridge, "RaidAndroid")
        webView.webViewClient = object : WebViewClientCompat() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest,
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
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
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                        isEnabled = true
                    }
                }
            }
        })

        reloadGameBundle()
        runBackgroundUpdateChecks()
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
        scope.cancel()
        webView.destroy()
        super.onDestroy()
    }

    private class OtaFirstPathHandler(
        private val context: MainActivity,
        private val otaUpdater: OtaUpdater,
    ) : WebViewAssetLoader.PathHandler {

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
        private const val LOCAL_ORIGIN = "https://appassets.androidplatform.net/"
    }
}
