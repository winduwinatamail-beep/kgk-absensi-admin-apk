package id.kgk.absensiadmin

import android.content.Context
import android.content.SharedPreferences

/**
 * Penyimpanan ringan SharedPreferences untuk sesi token & deduplikasi notifikasi.
 */
object AdminPrefs {
    private const val PREFS_NAME = "kgk_admin_prefs"
    private const val KEY_ID_TOKEN = "firebase_id_token"
    private const val KEY_LAST_ALERT_COUNT = "last_alert_count"
    private const val KEY_LAST_LEAVE_COUNT = "last_leave_count"
    private const val KEY_LAST_CHECK_MS = "last_check_ms"
    private const val KEY_TOKEN_EXPIRED_NOTIFIED = "token_expired_notified"

    private fun prefs(context: Context): SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun saveIdToken(context: Context, token: String) {
        if (token.isBlank()) return
        prefs(context).edit()
            .putString(KEY_ID_TOKEN, token.trim())
            .putBoolean(KEY_TOKEN_EXPIRED_NOTIFIED, false)
            .apply()
    }

    fun getIdToken(context: Context): String =
        prefs(context).getString(KEY_ID_TOKEN, "") ?: ""

    fun getLastAlertCount(context: Context): Int =
        prefs(context).getInt(KEY_LAST_ALERT_COUNT, 0)

    fun setLastAlertCount(context: Context, count: Int) {
        prefs(context).edit().putInt(KEY_LAST_ALERT_COUNT, count).apply()
    }

    fun getLastLeaveCount(context: Context): Int =
        prefs(context).getInt(KEY_LAST_LEAVE_COUNT, 0)

    fun setLastLeaveCount(context: Context, count: Int) {
        prefs(context).edit().putInt(KEY_LAST_LEAVE_COUNT, count).apply()
    }

    fun getLastCheckMs(context: Context): Long =
        prefs(context).getLong(KEY_LAST_CHECK_MS, 0L)

    fun setLastCheckMs(context: Context, ts: Long) {
        prefs(context).edit().putLong(KEY_LAST_CHECK_MS, ts).apply()
    }

    fun wasTokenExpiredNotified(context: Context): Boolean =
        prefs(context).getBoolean(KEY_TOKEN_EXPIRED_NOTIFIED, false)

    fun setTokenExpiredNotified(context: Context, value: Boolean) {
        prefs(context).edit().putBoolean(KEY_TOKEN_EXPIRED_NOTIFIED, value).apply()
    }
}
