plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "ai.wisp.demo"
    compileSdk = 34

    defaultConfig {
        applicationId = "ai.wisp.demo"
        minSdk = 24
        targetSdk = 34
        versionCode = 1
        versionName = "0.1"
    }

    buildTypes {
        debug {
            isMinifyEnabled = false
        }
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }

    // The demo ships the baby document as an asset; nothing is fetched at runtime.
    androidResources { noCompress += "wisp.json" }
}

dependencies {
    implementation(project(":wisp-android"))
}

val verificationDocuments = layout.buildDirectory.dir("generated/wisp-demo-assets")
val copyVerificationDocuments by tasks.registering(Sync::class) {
    from(rootProject.file("../../examples/ui-kit/toggle.wisp.json"))
    from(rootProject.file("../../examples/mascot/mascot-everywhere.wisp.json"))
    from(rootProject.file("../../examples/mascot/mascot.wisp.json"))
    from(rootProject.file("../../examples/onboarding/onboarding.wisp.json"))
    from(rootProject.file("../../examples/recap/recap.wisp.json"))
    from(rootProject.file("../ios/Demo/Fixtures/runtime-text.wisp.json"))
    into(verificationDocuments)
}
android.sourceSets["main"].assets.srcDir(verificationDocuments)
tasks.named("preBuild") { dependsOn(copyVerificationDocuments) }
