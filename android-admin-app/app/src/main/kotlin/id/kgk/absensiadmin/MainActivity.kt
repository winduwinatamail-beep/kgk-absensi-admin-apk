package id.kgk.absensiadmin

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.View
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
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

        binding.adminWebView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            setGeolocationEnabled(true)
            cacheMode = WebSettings.LOAD_DEFAULT
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            allowFileAccess = false
            allowContentAccess = false
        }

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
        }

        binding.adminWebView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase() ?: return true
                if (scheme == "https" || scheme == "http") {
                    val allowedHost = Uri.parse(BuildConfig.ADMIN_WEB_URL).host
                    return if (uri.host == allowedHost ||
                        uri.host?.endsWith("google.com") == true ||
                        uri.host?.endsWith("firebaseapp.com") == true ||
                        uri.host?.endsWith("googleapis.com") == true
                    ) {
                        false
                    } else {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                        true
                    }
                }
                return true
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                binding.swipeRefresh.isRefreshing = false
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

    override fun onDestroy() {
        try {
            connectivityManager.unregisterNetworkCallback(networkCallback)
        } catch (_: Exception) {
            // Abaikan
        }
        binding.adminWebView.destroy()
        super.onDestroy()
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
