# Keep WebView JS bridge methods intact
-keepclassmembers class id.kgk.absensiadmin.MainActivity$AdminJsBridge {
    @android.webkit.JavascriptInterface <methods>;
}
