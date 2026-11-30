plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "ai.wisp.android"
    compileSdk = 34

    defaultConfig {
        minSdk = 24
        consumerProguardFiles("consumer-rules.pro")
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        release { isMinifyEnabled = false }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }

    // libwisp_ffi.so for arm64-v8a and x86_64 lives in src/main/jniLibs/<abi>/.
    // Stub builds are produced by scripts/build-stub.sh; the real engine by
    // scripts/use-core.sh (see README).

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    // JNA calls the C ABI in platforms/wisp.h directly: no JNI glue.
    api("net.java.dev.jna:jna:5.14.0@aar")

    // JVM tests cover the pure logic (argument validation, geometry, colour order).
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.5")
    androidTestImplementation("androidx.test:runner:1.5.2")
}
