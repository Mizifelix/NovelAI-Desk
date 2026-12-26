plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.mizifelix.novelaishang"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.mizifelix.novelaishang"
        minSdk = 26
        targetSdk = 35
        versionCode = 200136
        versionName = "2.0.136-public.1"
    }

    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    providers.environmentVariable("SHANG_KEYSTORE_FILE").orNull?.let { releaseKeystore ->
        val signing = signingConfigs.create("privateRelease") {
            storeFile = file(releaseKeystore)
            storePassword = providers.environmentVariable("SHANG_KEYSTORE_PASSWORD").get()
            keyAlias = providers.environmentVariable("SHANG_KEY_ALIAS").get()
            keyPassword = providers.environmentVariable("SHANG_KEY_PASSWORD").get()
        }
        buildTypes.getByName("release").signingConfig = signing
    }
}

kotlin { jvmToolchain(17) }

val syncWebAssets by tasks.registering(Sync::class) {
    from(rootProject.file("../web"))
    into(layout.projectDirectory.dir("src/main/assets/web"))
}
tasks.matching { it.name == "preBuild" }.configureEach { dependsOn(syncWebAssets) }

val copyDebugApk by tasks.registering(Copy::class) {
    dependsOn("packageDebug")
    from(layout.buildDirectory.file("outputs/apk/debug/app-debug.apk"))
    into(layout.buildDirectory.dir("outputs/shang"))
    rename { "NovelAI-Shang-android.apk" }
}
tasks.matching { it.name == "assembleDebug" }.configureEach { finalizedBy(copyDebugApk) }

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
}
