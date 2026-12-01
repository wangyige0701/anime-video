plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.animevideo.shell"
    compileSdk = 35

    // 用已安装的 36.0.0，避免首次构建再去下载 AGP 默认的 35.0.0；
    // build-tools 只向下兼容要求，装更高版本不会影响编译结果
    buildToolsVersion = "36.0.0"

    defaultConfig {
        applicationId = "com.animevideo.shell"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        debug {
            // 调试包与正式包用同一个 applicationId，方便覆盖安装；证书与地址都不打进包里
            isMinifyEnabled = false
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        resources {
            excludes += setOf("META-INF/*.kotlin_module", "META-INF/*.version", "kotlin/**")
        }
    }
}

dependencies {
    // 只引这两个：ComponentActivity 提供返回键分发与生命周期，core-ktx 提供 WindowInsets
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-ktx:1.9.3")
}
