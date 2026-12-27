# KGK Admin Absensi — Aplikasi Android Kotlin (GPS On-Demand + Abaikan Hemat Baterai)

© Copyright Karya Gemilang Konsultan. Created By Windu Winata

Aplikasi Android Kotlin untuk **Admin / HRD** (dan tetap aman dipakai absen lewat menu **Absen Saya**):
- **Abaikan Mode Hemat Baterai (`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`)** + **Layanan Pemantauan Ringan** (cek alarm keamanan & izin karyawan tiap **2 menit** saat online, tanpa melacak GPS 24 jam penuh).
- **Alarm Merah & Notifikasi Terpisah:** alarm suara tegas + LED merah untuk deteksi **Fake GPS / akses ilegal database**, serta notifikasi khusus untuk **pengajuan izin/sakit/cuti** menunggu approve.
- **GPS On-Demand + Deteksi Fake GPS Asli Android (`isMock` / `isFromMockProvider`):** GPS hanya aktif saat menu absen dibuka/tombol ditekan, lalu langsung memblokir dan mengirim alarm ke Admin bila HP memakai aplikasi lokasi palsu.
- **Cadangan Otomatis WorkManager** (15 menit) bila layanan dihentikan sistem atau setelah HP restart.

---

## Panduan Lengkap Upload ke GitHub & Download File `.APK` (Tanpa Android Studio)

### Langkah 1 — Siapkan Isi Folder `android-admin-app`
Unduh/salin **seluruh isi folder `android-admin-app/`** ke komputer Anda. Pastikan file-file penting ini ada:
- `build.gradle.kts`
- `settings.gradle.kts`
- `gradle.properties`
- `app/build.gradle.kts`
- `app/src/main/AndroidManifest.xml`
- `app/src/main/kotlin/id/kgk/absensiadmin/*.kt`
- `app/src/main/res/...`
- **`.github/workflows/build-apk.yml`** *(folder ini diawali titik sehingga kadang tersembunyi di Windows/Mac — pastikan tampilkan *Hidden Files* agar ikut terbawa!)*

### Langkah 2 — Buat Repository Baru di GitHub
1. Buka **https://github.com** dan login ke akun GitHub Anda.
2. Klik tombol **+** di kanan atas → **New repository**.
3. Isi nama repository, misalnya: **`kgk-absensi-admin-apk`**.
4. Pilih **Private** (disarankan) atau **Public**.
5. **Jangan** centang *Add a README file* dulu → klik **Create repository**.

### Langkah 3 — Upload Kode ke Repository GitHub
Pilih salah satu cara di bawah:

#### Cara A — Lewat Terminal / Git CLI (Paling Disarankan, karena folder `.github/` pasti ikut!)
Buka terminal di dalam folder `android-admin-app/`, lalu jalankan:
```bash
git init
git add .
git commit -m "Initial KGK Admin Absensi Kotlin app"
git branch -M main
git remote add origin https://github.com/USERNAME_ANDA/kgk-absensi-admin-apk.git
git push -u origin main
```
*(Ganti `USERNAME_ANDA` dengan username GitHub Anda.)*

#### Cara B — Lewat Web GitHub (Drag & Drop)
1. Di halaman repository baru, klik tautan **uploading an existing file**.
2. Seret seluruh file & folder di dalam `android-admin-app/` (pastikan `.github/workflows/build-apk.yml` ikut masuk).
3. Klik **Commit changes**.
4. *Catatan:* jika folder `.github/` tidak ikut saat drag-and-drop, klik **Add file → Create new file**, ketik nama file `.github/workflows/build-apk.yml`, lalu tempel isi file `build-apk.yml` dari folder ini dan klik **Commit changes**.

### Langkah 4 — Build & Download File `.APK`
1. Buka tab **Actions** di repository GitHub Anda.
2. Jika diminta mengaktifkan workflow, klik **I understand my workflows, go ahead and enable them**.
3. Klik **Build KGK Admin Absensi APK** di sisi kiri → klik **Run workflow → Run workflow** (atau tunggu jika otomatis berjalan setelah push).
4. Tunggu sekitar **2–5 menit** hingga muncul tanda **centang hijau (✅)**.
5. Klik nama proses yang selesai tersebut → gulir ke bagian paling bawah ke kotak **Artifacts**.
6. Klik **`KGK-Absensi-Admin-APK`** untuk mengunduh file `.zip`.
7. Ekstrak file `.zip` → Anda akan mendapatkan file **`app-debug.apk`** siap install!

### Langkah 5 — Pasang & Aktifkan di HP Android Admin
1. Kirim `app-debug.apk` ke HP Admin (misalnya lewat WhatsApp/Google Drive/kabel USB), lalu ketuk untuk install.
2. Jika muncul peringatan *Sumber tidak dikenal / Unknown sources*, pilih **Izinkan / Allow from this source**.
3. Saat aplikasi dibuka pertama kali:
   - Ketuk **Izinkan** pada permintaan **Notifikasi**.
   - Ketuk **Izinkan** pada permintaan **Abaikan Optimasi Baterai / Tanpa Pembatasan** agar alarm tidak ditunda sistem Android.
   - Login dengan email Admin (**`winduwinatamail@gmail.com`**).
   - Saat membuka menu **Absen Saya**, ketuk **Izinkan saat aplikasi digunakan** pada permintaan **Lokasi GPS**.
4. **Tips khusus HP Xiaomi / Oppo / Vivo / Realme / Samsung:**
   - Buka *Pengaturan HP → Aplikasi → KGK Admin Absensi → Baterai* → pilih **Tanpa pembatasan (Unrestricted)**.
   - Aktifkan **Autostart / Mulai Otomatis** bila tersedia agar pemantauan kembali aktif otomatis setelah HP dinyalakan ulang.

### Catatan Pembaruan URL (Opsional)
Jika URL web aplikasi berubah setelah publish ulang, Anda tidak perlu mengedit kode: cukup buka repository GitHub → **Settings → Secrets and variables → Actions → Variables → New repository variable**, lalu buat:
- Name: `KGK_ADMIN_WEB_URL`
- Value: *(URL publik terbaru aplikasi Anda)*

Setelah itu jalankan ulang workflow di tab **Actions** untuk mengunduh `.apk` terbaru.
