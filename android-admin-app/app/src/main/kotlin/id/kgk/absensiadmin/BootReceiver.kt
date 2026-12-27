package id.kgk.absensiadmin

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Menjadwalkan ulang pemantauan alarm & izin setelah HP restart.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED) {
            BackgroundMonitorWorker.schedulePeriodic(context)
            if (AdminPrefs.getIdToken(context).isNotBlank()) {
                MonitorForegroundService.start(context)
            }
        }
    }
}
