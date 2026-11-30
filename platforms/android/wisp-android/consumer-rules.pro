# JNA reflects on the library interface and on its own pointer/structure types.
-keep class ai.wisp.android.WispLibrary { *; }
-keep class com.sun.jna.** { *; }
-keepclassmembers class * extends com.sun.jna.** { *; }
-dontwarn com.sun.jna.**
-dontwarn java.awt.**
