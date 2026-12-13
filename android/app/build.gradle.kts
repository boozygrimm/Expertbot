import java.io.File

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Defaults MUST match the gate in miniapp_preview/build_raid_magitech.py
// (MIN_APK_VERSION_CODE). A local build has to be able to take the current page;
// a default lower than the gate would silently freeze Web-OTA for it.
val raidVersionCode = (project.findProperty("raidVersionCode") as String?)?.toIntOrNull()
    ?: System.getenv("RAID_VERSION_CODE")?.toIntOrNull()
    ?: 125
val raidVersionName = (project.findProperty("raidVersionName") as String?)?.takeIf { it.isNotBlank() }
    ?: System.getenv("RAID_VERSION_NAME")?.takeIf { it.isNotBlank() }
    ?: "1.2.5"

val ksPath = System.getenv("ANDROID_KEYSTORE_PATH")?.trim()?.takeIf { it.isNotEmpty() }
val ksPass = System.getenv("ANDROID_KEYSTORE_PASSWORD")?.trim() ?: ""
val ksAlias = System.getenv("ANDROID_KEY_ALIAS")?.trim() ?: ""
val ksKeyPass = System.getenv("ANDROID_KEY_PASSWORD")?.trim()?.takeIf { it.isNotEmpty() } ?: ksPass
val hasReleaseSigning = ksPath != null && File(ksPath).isFile && ksPass.isNotEmpty() && ksAlias.isNotEmpty()

android {
    namespace = "io.github.boozygrimm.raid"
    compileSdk = 35

    defaultConfig {
        applicationId = "io.github.boozygrimm.raid"
        minSdk = 26
        targetSdk = 35
        versionCode = raidVersionCode
        versionName = raidVersionName

        buildConfigField(
            "String",
            "OTA_BASE_URL",
            "\"https://boozygrimm.github.io/Expertbot/\"",
        )
        buildConfigField(
            "String",
            "GITHUB_RELEASES_API",
            "\"https://api.github.com/repos/boozygrimm/Expertbot/releases/latest\"",
        )
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = File(ksPath!!)
                storePassword = ksPass
                keyAlias = ksAlias
                keyPassword = ksKeyPass
                enableV1Signing = true
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    flavorDimensions += "distribution"
    productFlavors {
        create("direct") {
            dimension = "distribution"
            buildConfigField("String", "FLAVOR_NAME", "\"direct\"")
            buildConfigField("boolean", "SELF_UPDATE_ENABLED", "true")
        }
        create("store") {
            dimension = "distribution"
            buildConfigField("String", "FLAVOR_NAME", "\"store\"")
            buildConfigField("boolean", "SELF_UPDATE_ENABLED", "false")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        buildConfig = true
    }

    packaging {
        resources {
            excludes += setOf("META-INF/AL2.0", "META-INF/LGPL2.1")
        }
    }

    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.security:security-crypto:1.1.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
}
