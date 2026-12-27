package id.kgk.absensiadmin

import android.Manifest
import android.annotation.SuppressLint
import android.app.Dialog
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Message
import android.os.PowerManager
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import id.kgk.absensiadmin.databinding.ActivityMainBinding
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MainActivity : AppCompatActivity() {
    private lateinit var binding: ActivityMainBinding
    private lateinit var connectivityManager: ConnectivityManager

    private var pendingGeoOrigin: String? = null
    private var pendingGeoCallback: GeolocationPermissions.Callback? = null
    private var authPopupDialog: Dialog? = null
    private var authPopupWebView: WebView? = null

    private val googleDomainRegex =
        Regex("^([a-z0-9-]+\\.)*google\\.(com|co\\.[a-z]{2}|com\\.[a-z]{2}|[a-z]{2})$")

    private val notifPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (!granted) {
                Toast.makeText(
                    this,
                    "Aktifkan izin notifikasi agar alarm keamanan & izin karyawan muncul.",
                    Toast.LENGTH_LONG
                ).show()
            }
            // Setelah dialog notifikasi selesai, minta abaikan hemat baterai
            maybePromptIgnoreBatteryOptimization()
        }

    private val locationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            val granted = results[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
                results[Manifest.permission.ACCESS_COARSE_LOCATION] == true

            val origin = pendingGeoOrigin
            val cb = pendingGeoCallback
            pendingGeoOrigin = null
            pendingGeoCallback = null
            if (origin != null && cb != null) {
                cb.invoke(origin, granted, false)
            }

            if (granted) {
                sendNativeLocationToWeb()
            } else {
                Toast.makeText(
                    this,
                    "Izin lokasi GPS diperlukan saat melakukan absen.",
                    Toast.LENGTH_LONG
                ).show()
            }
        }

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            runOnUiThread { binding.offlineBanner.visibility = View.GONE }
        }

        override fun onLost(network: Network) {
            runOnUiThread { binding.offlineBanner.visibility = View.VISIBLE }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        NotificationHelper.ensureChannels(this)
        BackgroundMonitorWorker.schedulePeriodic(this)
        MonitorForegroundService.start(this)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            maybePromptIgnoreBatteryOptimization()
        }

        connectivityManager = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        updateOfflineBanner()
        try {
            connectivityManager.registerDefaultNetworkCallback(networkCallback)
        } catch (_: Exception) {
            // Aman bila OS membatasi callback
        }

        binding.swipeRefresh.setOnRefreshListener {
            binding.adminWebView.reload()
        }

        binding.checkNowButton.setOnClickListener {
            BackgroundMonitorWorker.runOnceNow(this)
            Toast.makeText(this, "Memeriksa alarm keamanan & pengajuan izin...", Toast.LENGTH_SHORT).show()
            updateStatusText()
        }

        binding.batteryOptButton.setOnClickListener {
            requestIgnoreBatteryOptimizationDirect()
        }

        configureSharedWebSettings(binding.adminWebView)
        binding.adminWebView.addJavascriptInterface(AdminJsBridge(this), "KGKAdminBridge")

        binding.adminWebView.webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(
                origin: String?,
                callback: GeolocationPermissions.Callback?
            ) {
                if (origin == null || callback == null) return
                if (NativeLocationHelper.hasLocationPermission(this@MainActivity)) {
                    callback.invoke(origin, true, false)
                } else {
                    pendingGeoOrigin = origin
                    pendingGeoCallback = callback
                    locationPermissionLauncher.launch(
                        arrayOf(
                            Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION
                        )
                    )
                }
            }

            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
                openAuthPopupWindow(transport, resultMsg)
                return true
            }

            override fun onCloseWindow(window: WebView?) {
                closeAuthPopupWindow()
            }
        }

        binding.adminWebView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean = handleUrlNavigation(request)

            override fun onPageFinished(view: WebView?, url: String?) {
                binding.swipeRefresh.isRefreshing = false
                CookieManager.getInstance().flush()
                updateStatusText()
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                if (request?.isForMainFrame == true) {
                    binding.swipeRefresh.isRefreshing = false
                    binding.offlineBanner.visibility = View.VISIBLE
                }
            }
        }

        binding.adminWebView.loadUrl(BuildConfig.ADMIN_WEB_URL)
        updateStatusText()

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (binding.adminWebView.canGoBack()) {
                        binding.adminWebView.goBack()
                    } else {
                        finish()
                    }
                }
            }
        )
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        closeAuthPopupWindow()
        try {
            connectivityManager.unregisterNetworkCallback(networkCallback)
        } catch (_: Exception) {
            // Abaikan
        }
        binding.adminWebView.destroy()
        super.onDestroy()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureSharedWebSettings(webView: WebView) {
        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            setGeolocationEnabled(true)
            javaScriptCanOpenWindowsAutomatically = true
            setSupportMultipleWindows(true)
            cacheMode = WebSettings.LOAD_DEFAULT
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            allowFileAccess = false
            allowContentAccess = false

            // Hilangkan penanda "; wv" agar login Google OAuth tidak menolak / salah redirect
            val cleanedUa = userAgentString
                .replace("; wv", "")
                .replace(Regex("Version/\\d+\\.\\d+\\s*"), "")
                .trim()
            if (cleanedUa.isNotEmpty()) {
                userAgentString = cleanedUa
            }
        }
    }

    private fun openAuthPopupWindow(transport: WebView.WebViewTransport, resultMsg: Message) {
        closeAuthPopupWindow()

        val popupWebView = WebView(this)
        configureSharedWebSettings(popupWebView)
        // Jangan pasang KGKAdminBridge di popup agar aman (least privilege)
        popupWebView.webChromeClient = object : WebChromeClient() {
            override fun onCloseWindow(window: WebView?) {
                closeAuthPopupWindow()
            }
        }
        popupWebView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean = handleUrlNavigation(request)

            override fun onPageFinished(view: WebView?, url: String?) {
                CookieManager.getInstance().flush()
            }
        }

        val dialog = Dialog(this, android.R.style.Theme_Material_Light_NoActionBar)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.WHITE)
        }

        val dp12 = TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, 12f, resources.displayMetrics
        ).toInt()
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#0F172A"))
            setPadding(dp12, dp12 / 2, dp12, dp12 / 2)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        val titleView = TextView(this).apply {
            text = "Masuk dengan Akun Google"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            layoutParams = LinearLayout.LayoutParams(
                0,
                LinearLayout.LayoutParams.WRAP_CONTENT,
                1f
            )
        }

        val closeBtn = Button(this).apply {
            text = "Tutup"
            isAllCaps = false
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.TRANSPARENT)
            setOnClickListener { closeAuthPopupWindow() }
        }

        header.addView(titleView)
        header.addView(closeBtn)
        root.addView(header)
        root.addView(
            popupWebView,
            LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
        )

        dialog.setContentView(root)
        dialog.setCancelable(true)
        dialog.setOnDismissListener {
            if (authPopupDialog === dialog) {
                destroyAuthPopupWebViewOnly()
                authPopupDialog = null
            }
        }

        authPopupDialog = dialog
        authPopupWebView = popupWebView
        dialog.show()

        transport.webView = popupWebView
        resultMsg.sendToTarget()
    }

    private fun closeAuthPopupWindow() {
        val dialog = authPopupDialog
        authPopupDialog = null
        destroyAuthPopupWebViewOnly()
        if (dialog?.isShowing == true) {
            dialog.dismiss()
        }
    }

    private fun destroyAuthPopupWebViewOnly() {
        val popup = authPopupWebView
        authPopupWebView = null
        if (popup != null) {
            try {
                popup.stopLoading()
                (popup.parent as? ViewGroup)?.removeView(popup)
                popup.destroy()
            } catch (_: Exception) {
                // Abaikan saat teardown
            }
        }
    }

    private fun handleUrlNavigation(request: WebResourceRequest?): Boolean {
        if (request == null) return false
        // Jangan lempar iframe internal (misal /__/auth/iframe Firebase) ke Chrome
        if (!request.isForMainFrame) return false

        val uri = request.url ?: return false
        val scheme = uri.scheme?.lowercase() ?: return true

        if (scheme == "tel" || scheme == "mailto" || scheme == "sms" || scheme == "geo") {
            openExternalUri(uri)
            return true
        }
        if (scheme != "https" && scheme != "http") {
            return true
        }

        val host = uri.host?.lowercase() ?: return false
        val path = uri.path?.lowercase().orEmpty()
        val isMapsLink = host == "maps.google.com" ||
            host == "maps.app.goo.gl" ||
            host == "goo.gl" ||
            (isGoogleDomain(host) && path.startsWith("/maps"))
        if (isMapsLink) {
            openExternalUri(uri)
            return true
        }

        return if (isAllowedInAppHost(host)) {
            false
        } else {
            openExternalUri(uri)
            true
        }
    }

    private fun isDomainOrSubdomain(host: String, domain: String): Boolean =
        host == domain || host.endsWith(".$domain")

    private fun isGoogleDomain(host: String): Boolean =
        googleDomainRegex.matches(host)

    private fun isAllowedInAppHost(host: String): Boolean {
        val allowedHost = Uri.parse(BuildConfig.ADMIN_WEB_URL).host?.lowercase().orEmpty()
        val projectAuthHost = "${BuildConfig.FIREBASE_PROJECT_ID.lowercase()}.firebaseapp.com"
        val projectWebHost = "${BuildConfig.FIREBASE_PROJECT_ID.lowercase()}.web.app"

        if (allowedHost.isNotEmpty() && host == allowedHost) return true
        if (host == projectAuthHost || host == projectWebHost) return true
        if (isGoogleDomain(host)) return true

        // Termasuk domain sinkronisasi sesi Google (accounts.youtube.com/SetSID), CDN, dan Firebase Auth
        return isDomainOrSubdomain(host, "youtube.com") ||
            isDomainOrSubdomain(host, "googleusercontent.com") ||
            isDomainOrSubdomain(host, "gstatic.com") ||
            isDomainOrSubdomain(host, "googleapis.com") ||
            isDomainOrSubdomain(host, "firebaseapp.com") ||
            isDomainOrSubdomain(host, "firebaseio.com") ||
            isDomainOrSubdomain(host, "web.app")
    }

    private fun openExternalUri(uri: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, "Tidak ada aplikasi untuk membuka tautan ini.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun isIgnoringBatteryOptimizations(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        return pm.isIgnoringBatteryOptimizations(packageName)
    }

    private fun maybePromptIgnoreBatteryOptimization() {
        if (!isIgnoringBatteryOptimizations()) {
            requestIgnoreBatteryOptimizationDirect()
        }
    }

    @SuppressLint("BatteryLife")
    private fun requestIgnoreBatteryOptimizationDirect() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !isIgnoringBatteryOptimizations()) {
            try {
                val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                    data = Uri.parse("package:$packageName")
                }
                startActivity(intent)
                return
            } catch (_: Exception) {
                // Fallback ke daftar pengaturan baterai umum
            }
        }
        try {
            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        } catch (_: Exception) {
            Toast.makeText(
                this,
                "Buka Pengaturan HP → Baterai → Pilih KGK Admin Absensi → Tanpa Pembatasan.",
                Toast.LENGTH_LONG
            ).show()
        }
    }

    private fun requestNativeLocationForBridge() {
        runOnUiThread {
            if (NativeLocationHelper.hasLocationPermission(this)) {
                sendNativeLocationToWeb()
            } else {
                locationPermissionLauncher.launch(
                    arrayOf(
                        Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                    )
                )
            }
        }
    }

    private fun sendNativeLocationToWeb() {
        NativeLocationHelper.fetchSingleLocation(this) { jsonResult ->
            val safeLiteral = JSONObject.quote(jsonResult)
            runOnUiThread {
                binding.adminWebView.evaluateJavascript(
                    "window.__onKGKNativeLocation && window.__onKGKNativeLocation($safeLiteral);",
                    null
                )
            }
        }
    }

    private fun updateOfflineBanner() {
        val activeNetwork = connectivityManager.activeNetwork
        val caps = connectivityManager.getNetworkCapabilities(activeNetwork)
        val online = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
        binding.offlineBanner.visibility = if (online) View.GONE else View.VISIBLE
    }

    private fun updateStatusText() {
        val batteryLabel = if (isIgnoringBatteryOptimizations()) "No-Doze" else "Baterai Terbatas"
        val lastMs = AdminPrefs.getLastCheckMs(this)
        if (lastMs > 0L) {
            val fmt = SimpleDateFormat("HH:mm", Locale("id", "ID"))
            binding.statusText.text = "Monitor $batteryLabel · Cek ${fmt.format(Date(lastMs))}"
        } else {
            binding.statusText.text = "Monitor $batteryLabel · GPS On-Demand"
        }
    }

    /**
     * Jembatan ringan antara aplikasi web dan Kotlin Android (GPS native anti-Mock + alarm).
     */
    class AdminJsBridge(private val activity: MainActivity) {
        @JavascriptInterface
        fun setSessionToken(idToken: String) {
            if (idToken.isNotBlank()) {
                AdminPrefs.saveIdToken(activity, idToken)
                MonitorForegroundService.start(activity)
                BackgroundMonitorWorker.runOnceNow(activity)
            }
        }

        @JavascriptInterface
        fun triggerSecurityAlarm(count: Int, summary: String) {
            NotificationHelper.showSecurityAlarm(activity, count, summary)
        }

        @JavascriptInterface
        fun requestNativeLocation() {
            activity.requestNativeLocationForBridge()
        }

        @JavascriptInterface
        fun isBatteryOptimizationIgnored(): Boolean =
            activity.isIgnoringBatteryOptimizations()

        @JavascriptInterface
        fun requestIgnoreBatteryOptimization() {
            activity.runOnUiThread { activity.requestIgnoreBatteryOptimizationDirect() }
        }
    }
}
