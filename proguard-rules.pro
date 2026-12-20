# Keep Firebase & Firestore DTO models intact
-keepattributes *Annotation*, Signature
-keepclassmembers class com.safecircle.app.domain.model.** { *; }
-keepclassmembers class com.safecircle.app.data.remote.** { *; }
-keepclassmembers class com.safecircle.app.data.local.entity.** { *; }

# Hilt / Dagger
-dontwarn dagger.hilt.**
-keep class dagger.hilt.** { *; }

# Coroutines
-dontwarn kotlinx.coroutines.**

# Google Play Services / Maps
-keep class com.google.android.gms.maps.** { *; }
-keep interface com.google.android.gms.maps.** { *; }

# AndroidX Security Crypto
-keep class com.google.crypto.tink.** { *; }
