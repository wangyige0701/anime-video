# 桥方法由 WebView 通过反射调用，名字不能被混淆
-keepclassmembers class com.animevideo.shell.NativeBridge {
    public *;
}
-keepattributes JavascriptInterface
-keepattributes *Annotation*

# WebView 的 JS 桥在 release 下必须保留注解
-keep class android.webkit.JavascriptInterface
