package id.kgk.absensiadmin

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

/**
 * Modul bersama untuk mengecek alarm keamanan (Fake GPS / akses ilegal) dan pengajuan izin
 * ke Firestore REST API memakai sesi token Admin yang tersimpan.
 */
object AlertChecker {
    enum class CheckResult { SUCCESS, RETRY, SKIPPED_OR_UNAUTHORIZED }

    private sealed class QueryOutcome {
        data class Success(val documents: List<JSONObject>) : QueryOutcome()
        data object Unauthorized : QueryOutcome()
        data object Error : QueryOutcome()
    }

    fun checkOnce(context: Context): CheckResult {
        val token = AdminPrefs.getIdToken(context)
        if (token.isBlank()) return CheckResult.SKIPPED_OR_UNAUTHORIZED

        val endpoint =
            "https://firestore.googleapis.com/v1/projects/${BuildConfig.FIREBASE_PROJECT_ID}/databases/${BuildConfig.FIRESTORE_DATABASE_ID}/documents:runQuery"

        return try {
            // 1. Cek peringatan keamanan belum selesai
            val secResult = runStructuredQuery(
                endpoint = endpoint,
                token = token,
                collectionId = "security_alerts",
                fieldPath = "resolved",
                boolValue = false,
                limit = 20
            )
            if (secResult == QueryOutcome.Unauthorized) {
                if (!AdminPrefs.wasTokenExpiredNotified(context)) {
                    NotificationHelper.showSessionRefreshNotice(context)
                    AdminPrefs.setTokenExpiredNotified(context, true)
                }
                return CheckResult.SKIPPED_OR_UNAUTHORIZED
            }

            if (secResult is QueryOutcome.Success) {
                val activeAlerts = secResult.documents.mapNotNull { doc ->
                    val fields = doc.optJSONObject("fields") ?: return@mapNotNull null
                    val severity = fields.optJSONObject("severity")?.optString("stringValue") ?: ""
                    val riskScore = fields.optJSONObject("riskScore")?.optString("integerValue")?.toIntOrNull()
                        ?: fields.optJSONObject("riskScore")?.optDouble("doubleValue")?.toInt()
                        ?: 0
                    val actionType = fields.optJSONObject("actionType")?.optString("stringValue") ?: ""
                    val summary = fields.optJSONObject("reasonSummary")?.optString("stringValue") ?: ""
                    val empName = fields.optJSONObject("employeeName")?.optString("stringValue") ?: "Karyawan"
                    val isCritical = severity == "blocked" ||
                        riskScore >= 60 ||
                        actionType == "unauthorized_access" ||
                        actionType == "integrity_alert"
                    if (isCritical) "$empName: $summary" else null
                }

                val prevAlerts = AdminPrefs.getLastAlertCount(context)
                AdminPrefs.setLastAlertCount(context, activeAlerts.size)
                if (activeAlerts.isNotEmpty() && activeAlerts.size > prevAlerts) {
                    NotificationHelper.showSecurityAlarm(
                        context,
                        activeAlerts.size,
                        activeAlerts.first()
                    )
                }
            }

            // 2. Cek pengajuan izin/sakit/cuti berstatus pending
            val leaveResult = runStructuredQuery(
                endpoint = endpoint,
                token = token,
                collectionId = "leave_requests",
                fieldPath = "status",
                stringValue = "pending",
                limit = 30
            )
            if (leaveResult is QueryOutcome.Success) {
                val pendingCount = leaveResult.documents.size
                val prevLeave = AdminPrefs.getLastLeaveCount(context)
                AdminPrefs.setLastLeaveCount(context, pendingCount)
                if (pendingCount > 0 && pendingCount > prevLeave) {
                    NotificationHelper.showLeaveApprovalAlert(context, pendingCount)
                }
            }

            AdminPrefs.setLastCheckMs(context, System.currentTimeMillis())
            CheckResult.SUCCESS
        } catch (_: Exception) {
            CheckResult.RETRY
        }
    }

    private fun runStructuredQuery(
        endpoint: String,
        token: String,
        collectionId: String,
        fieldPath: String,
        stringValue: String? = null,
        boolValue: Boolean? = null,
        limit: Int
    ): QueryOutcome {
        val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 8000
            readTimeout = 8000
            doOutput = true
            setRequestProperty("Authorization", "Bearer $token")
            setRequestProperty("Content-Type", "application/json; charset=UTF-8")
        }

        val valueObj = JSONObject().apply {
            if (boolValue != null) {
                put("booleanValue", boolValue)
            } else {
                put("stringValue", stringValue ?: "")
            }
        }

        val body = JSONObject().apply {
            put(
                "structuredQuery",
                JSONObject().apply {
                    put("from", JSONArray().put(JSONObject().put("collectionId", collectionId)))
                    put(
                        "where",
                        JSONObject().put(
                            "fieldFilter",
                            JSONObject().apply {
                                put("field", JSONObject().put("fieldPath", fieldPath))
                                put("op", "EQUAL")
                                put("value", valueObj)
                            }
                        )
                    )
                    put("limit", limit)
                }
            )
        }

        return try {
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(body.toString())
            }
            val code = conn.responseCode
            if (code == 401 || code == 403) return QueryOutcome.Unauthorized
            if (code !in 200..299) return QueryOutcome.Error

            val text = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            val arr = JSONArray(text)
            val docs = mutableListOf<JSONObject>()
            for (i in 0 until arr.length()) {
                val doc = arr.optJSONObject(i)?.optJSONObject("document")
                if (doc != null) docs.add(doc)
            }
            QueryOutcome.Success(docs)
        } finally {
            conn.disconnect()
        }
    }
}
