package id.kgk.absensiadmin

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.IBinder
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Layanan pemantauan ringan di latar belakang (hanya cek notifikasi jaringan setiap 2 menit,
 * TANPA GPS terus-menerus). Bekerja bersama pengecualian hemat baterai agar alarm merah
 * Fake GPS dan pengajuan izin karyawan masuk dengan cepat.
 */
class MonitorForegroundService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var monitorJob: Job? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val notification = NotificationHelper.buildMonitorServiceNotification(
            this,
            "Memantau alarm Fake GPS & izin karyawan tiap 2 menit (GPS hanya saat absen)"
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NotificationHelper.NOTIF_ID_SERVICE,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            startForeground(NotificationHelper.NOTIF_ID_SERVICE, notification)
        }

        if (monitorJob == null || monitorJob?.isActive != true) {
            monitorJob = scope.launch {
                while (isActive) {
                    if (isNetworkConnected()) {
                        AlertChecker.checkOnce(applicationContext)
                    }
                    delay(CHECK_INTERVAL_MS)
                }
            }
        }
        return START_STICKY
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        // Android 15 membatasi durasi dataSync foreground service — serahkan ke WorkManager dengan rapi
        BackgroundMonitorWorker.schedulePeriodic(applicationContext)
        stopSelf(startId)
    }

    override fun onDestroy() {
        monitorJob?.cancel()
        monitorJob = null
        super.onDestroy()
    }

    private fun isNetworkConnected(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val net = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(net) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    companion object {
        private const val CHECK_INTERVAL_MS = 2 * 60 * 1000L

        fun start(context: Context) {
            val intent = Intent(context.applicationContext, MonitorForegroundService::class.java)
            try {
                ContextCompat.startForegroundService(context.applicationContext, intent)
            } catch (_: Exception) {
                // Fallback aman ke WorkManager bila OS menolak start dari background
                BackgroundMonitorWorker.schedulePeriodic(context.applicationContext)
            }
        }
    }
}
