# Preserve JS bridge methods exposed to WebView
-keepclassmembers class io.github.boozygrimm.raid.RaidJsBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes *Annotation*

# Optional/compile-only references in androidx.security:security-crypto / tink / coroutines
-dontwarn com.google.errorprone.annotations.**
-dontwarn javax.annotation.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
-dontwarn sun.misc.Unsafe
