package id.kgk.absensiadmin

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.os.Build
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import org.json.JSONObject

/**
 * GPS On-Demand memakai Fused Location Provider (hanya aktif saat diminta saat absen)
 * beserta deteksi Fake GPS / Mock Location asli bawaan sistem Android.
 */
object NativeLocationHelper {
    fun hasLocationPermission(context: Context): Boolean {
        val fine = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        return fine || coarse
    }

    @Suppress("DEPRECATION")
    private fun isMockLocation(context: Context, location: Location): Pair<Boolean, String> {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (location.isMock) {
                return true to "Location.isMock aktif (Fake GPS Android)."
            }
        } else {
            if (location.isFromMockProvider) {
                return true to "Location.isFromMockProvider aktif (Fake GPS Android)."
            }
        }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            val allowMock = try {
                Settings.Secure.getString(
                    context.contentResolver,
                    Settings.Secure.ALLOW_MOCK_LOCATION
                )
            } catch (_: Exception) {
                "0"
            }
            if (allowMock == "1") {
                return true to "Pengaturan Mock Location Android aktif."
            }
        }
        return false to ""
    }

    @SuppressLint("MissingPermission")
    fun fetchSingleLocation(
        context: Context,
        onResult: (String) -> Unit
    ) {
        if (!hasLocationPermission(context)) {
            onResult(
                JSONObject().apply {
                    put("ok", false)
                    put("error", "Izin lokasi GPS belum diberikan.")
                }.toString()
            )
            return
        }

        val fusedClient = LocationServices.getFusedLocationProviderClient(context)
        val cts = CancellationTokenSource()

        fusedClient.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, cts.token)
            .addOnSuccessListener { location ->
                if (location == null) {
                    onResult(
                        JSONObject().apply {
                            put("ok", false)
                            put("error", "Sinyal GPS belum terkunci.")
                        }.toString()
                    )
                    return@addOnSuccessListener
                }
                val (isMock, mockReason) = isMockLocation(context, location)
                val payload = JSONObject().apply {
                    put("ok", true)
                    put("lat", location.latitude)
                    put("lng", location.longitude)
                    put("accuracy", location.accuracy.toDouble())
                    if (location.hasAltitude()) put("altitude", location.altitude)
                    if (location.hasSpeed()) put("speed", location.speed.toDouble())
                    if (location.hasBearing()) put("heading", location.bearing.toDouble())
                    put("timestampMs", location.time.takeIf { it > 0 } ?: System.currentTimeMillis())
                    put("isMock", isMock)
                    put("mockReason", mockReason)
                }
                onResult(payload.toString())
            }
            .addOnFailureListener {
                onResult(
                    JSONObject().apply {
                        put("ok", false)
                        put("error", "Gagal membaca GPS Android.")
                    }.toString()
                )
            }
    }
}
