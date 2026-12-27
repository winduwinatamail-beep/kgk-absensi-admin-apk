package id.kgk.absensiadmin

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat

/**
 * Mengelola channel notifikasi terpisah:
 * 1) Alarm Keamanan Merah (Fake GPS / manipulasi jam / akses ilegal)
 * 2) Pengajuan Izin / Cuti / Sakit menunggu persetujuan HRD
 * 3) Layanan Monitor Ringan Latar Belakang (tanpa suara / getar agar tidak mengganggu)
 */
object NotificationHelper {
    const val CHANNEL_SECURITY_ALARM = "kgk_security_alarm_v1"
    const val CHANNEL_LEAVE_APPROVAL = "kgk_leave_approval_v1"
    const val CHANNEL_MONITOR_SERVICE = "kgk_monitor_service_v1"
    const val NOTIF_ID_SERVICE = 9100
    private const val NOTIF_ID_SECURITY = 9101
    private const val NOTIF_ID_LEAVE = 9102
    private const val NOTIF_ID_SESSION = 9103

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        val alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val alarmAudio = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        val securityChannel = NotificationChannel(
            CHANNEL_SECURITY_ALARM,
            "Alarm Keamanan (Fake GPS & Akses Ilegal)",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Peringatan merah mendesak saat terdeteksi Fake GPS atau percobaan akses ilegal ke database."
            enableLights(true)
            lightColor = Color.RED
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 400, 180, 400, 180, 400)
            setSound(alarmSound, alarmAudio)
        }

        val notifSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val leaveChannel = NotificationChannel(
            CHANNEL_LEAVE_APPROVAL,
            "Pengajuan Izin & Cuti Menunggu Approve",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Pemberitahuan saat ada karyawan mengajukan izin, sakit, atau cuti menunggu persetujuan HRD."
            enableLights(true)
            lightColor = Color.RED
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 260, 140, 260, 140, 260)
            setSound(notifSound, null)
        }

        val serviceChannel = NotificationChannel(
            CHANNEL_MONITOR_SERVICE,
            "Status Pemantauan Admin Aktif",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Menjaga pemantauan alarm keamanan & pengajuan izin tetap aktif tanpa terhenti oleh Doze Mode."
            setShowBadge(false)
            enableLights(false)
            enableVibration(false)
        }

        nm.createNotificationChannel(securityChannel)
        nm.createNotificationChannel(leaveChannel)
        nm.createNotificationChannel(serviceChannel)
    }

    private fun openAppIntent(context: Context): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        return PendingIntent.getActivity(
            context,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    fun buildMonitorServiceNotification(context: Context, subtitle: String): Notification {
        ensureChannels(context)
        return NotificationCompat.Builder(context, CHANNEL_MONITOR_SERVICE)
            .setSmallIcon(android.R.drawable.ic_menu_compass)
            .setContentTitle("KGK Admin Absensi Aktif")
            .setContentText(subtitle)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openAppIntent(context))
            .build()
    }

    fun showSecurityAlarm(context: Context, alertCount: Int, latestSummary: String) {
        ensureChannels(context)
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val notification = NotificationCompat.Builder(context, CHANNEL_SECURITY_ALARM)
            .setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setColor(Color.RED)
            .setContentTitle("ALARM KEAMANAN: $alertCount Temuan Aktif!")
            .setContentText(latestSummary.ifBlank { "Terdeteksi percobaan Fake GPS atau akses ilegal database." })
            .setStyle(
                NotificationCompat.BigTextStyle().bigText(
                    "Terdapat $alertCount peringatan keamanan belum diselesaikan.\n$latestSummary"
                )
            )
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setLights(Color.RED, 400, 250)
            .setAutoCancel(true)
            .setContentIntent(openAppIntent(context))
            .build()

        nm.notify(NOTIF_ID_SECURITY, notification)
    }

    fun showLeaveApprovalAlert(context: Context, pendingCount: Int) {
        ensureChannels(context)
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val notification = NotificationCompat.Builder(context, CHANNEL_LEAVE_APPROVAL)
            .setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setColor(Color.RED)
            .setContentTitle("$pendingCount Pengajuan Izin Menunggu Approve")
            .setContentText("Ketuk untuk meninjau & menyetujui pengajuan izin/sakit/cuti karyawan.")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setLights(Color.RED, 500, 400)
            .setAutoCancel(true)
            .setContentIntent(openAppIntent(context))
            .build()

        nm.notify(NOTIF_ID_LEAVE, notification)
    }

    fun showSessionRefreshNotice(context: Context) {
        ensureChannels(context)
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val notification = NotificationCompat.Builder(context, CHANNEL_LEAVE_APPROVAL)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("Sesi Pantau Latar Belakang Perlu Diperbarui")
            .setContentText("Buka aplikasi KGK Admin Absensi sebentar untuk menyegarkan sesi notifikasi.")
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setAutoCancel(true)
            .setContentIntent(openAppIntent(context))
            .build()

        nm.notify(NOTIF_ID_SESSION, notification)
    }
}
