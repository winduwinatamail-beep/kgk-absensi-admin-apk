plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val adminWebUrl: String = System.getenv("KGK_ADMIN_WEB_URL")
    ?: "https://ais-pre-moz4mupjcdkbyzsptbrhbl-544137591484.asia-southeast1.run.app"
val firebaseProjectId: String = System.getenv("KGK_FIREBASE_PROJECT_ID")
    ?: "imperial-backbone-hxctm"
val firestoreDatabaseId: String = System.getenv("KGK_FIRESTORE_DATABASE_ID")
    ?: "ai-studio-f35cfaed-e19e-4141-ac73-580818b0815d"
val firebaseWebApiKey: String = System.getenv("KGK_FIREBASE_WEB_API_KEY") ?: ""

android {
    namespace = "id.kgk.absensiadmin"
    compileSdk = 35

    defaultConfig {
        applicationId = "id.kgk.absensiadmin"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"

        buildConfigField("String", "ADMIN_WEB_URL", "\"$adminWebUrl\"")
        buildConfigField("String", "FIREBASE_PROJECT_ID", "\"$firebaseProjectId\"")
        buildConfigField("String", "FIRESTORE_DATABASE_ID", "\"$firestoreDatabaseId\"")
        buildConfigField("String", "FIREBASE_WEB_API_KEY", "\"$firebaseWebApiKey\"")
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            isMinifyEnabled = false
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
        viewBinding = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.swiperefreshlayout:swiperefreshlayout:1.1.0")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("com.google.android.gms:play-services-location:21.3.0")
}
