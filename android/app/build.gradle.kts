import com.android.build.api.variant.impl.VariantOutputImpl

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
            /*
             * 个人自用：正式包直接复用 debug 签名。
             *
             * 不配这一行，`assembleRelease` 产出的是**未签名**包，`adb install` 直接报
             * `Missing META-INF/MANIFEST.MF`，装不进去。配了之后 release 与 debug 共用同一把 key，
             * 而且两者 `applicationId` 相同，可以互相覆盖安装。
             *
             * 代价要说清楚：debug key 由 Android 工具链在缺失时自动生成（默认
             * `~/.android/debug.keystore`），不属于「需要长期保管」的文件——换电脑、重装 SDK、
             * 清理用户目录都可能让它重新生成。一旦指纹变了，手机上已装的旧版就装不上新包
             * （INSTALL_FAILED_UPDATE_INCOMPATIBLE），只能卸载重装，数据随卸载清空。
             *
             * 只给自己装时这个代价可以接受（重配一次而已）。要分发给别人之前，必须先换成
             * 正式 keystore，见 `android/README.md` 的「签名」一节。
             */
            signingConfig = signingConfigs.getByName("debug")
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

/**
 * 产物文件名。
 *
 * 默认是 `app-release.apk`，和「本地动画」这个叫法对不上，也不方便在下载目录里认出来。
 * 这里只改输出文件名，包名（`applicationId`）与资源都不动；debug 包加后缀，
 * 避免和正式包在同一个 `outputs/` 目录里互相覆盖。
 *
 * 服务端下载目录认任何 `.apk`（`app.apk` 优先，否则取最新的，见 `server/src/download/info.ts`），
 * 部署时把这个产物直接拷进去即可，不必改名。
 */
androidComponents {
    onVariants { variant ->
        val suffix = if (variant.buildType == "debug") "-debug" else ""
        variant.outputs.forEach { output ->
            (output as? VariantOutputImpl)?.outputFileName?.set("本地动画$suffix.apk")
        }
    }
}

dependencies {
    // 只引这两个：ComponentActivity 提供返回键分发与生命周期，core-ktx 提供 WindowInsets
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-ktx:1.9.3")
}
