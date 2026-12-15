plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.taskora.mobile.widgets"
    // 与 tauri android init 生成的 app 模块对齐（tauri 2.11 模板值）。
    compileSdk = 36

    defaultConfig {
        minSdk = 24
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    // 桌面小组件勾选完成后在 App 外直达 Sync Hub：联网后的一次性任务。
    implementation("androidx.work:work-runtime:2.9.1")
    implementation(project(":tauri-android"))
}
