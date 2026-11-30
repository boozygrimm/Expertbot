# Preserve JS bridge methods exposed to WebView
-keepclassmembers class io.github.boozygrimm.raid.RaidJsBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes *Annotation*
