# Security Specification — GeoPresensi Firestore Rules

## 1. Data Invariants
1. **Role & Privilege Integrity**: Hanya Admin terverifikasi (`isAdmin()`) yang dapat mengubah role (`admin`, `management`, `office`, `field`), `bypassGeofence`, data gaji karyawan (`/employees`), dan pengaturan perusahaan (`/settings/company`).
2. **Self-Registration Safety**: Pengguna baru yang membuat dokumen `/users/{userId}` untuk dirinya sendiri hanya boleh mendaftar dengan `role == 'office'` dan `bypassGeofence == false` (kecuali email admin yang di-bootstrap).
3. **Attendance Ownership & Immutability**: Karyawan hanya dapat membuat dan memperbarui (Clock-Out) catatan `/attendance/{attendanceId}` miliknya sendiri (`employeeUid == request.auth.uid`), tidak boleh memalsukan `employeeUid`, `createdAt`, atau menghapus riwayat absensi.
4. **PII & Salary Protection**: Karyawan biasa hanya boleh membaca data `/employees` dan `/payroll` miliknya sendiri, bukan milik rekan kerja lain.
5. **Temporal Integrity**: Semua field `createdAt` dan `updatedAt` harus sama dengan `request.time`.

## 2. Dirty Dozen Attack Payloads (Expected: PERMISSION_DENIED)
1. **Self-Role Escalation (Create)**: User non-admin membuat `/users/{uid}` dengan `role: "admin"` atau `bypassGeofence: true`.
2. **Role Escalation (Update)**: Karyawan kantor mengubah `role` menjadi `"field"` atau `"admin"` di `/users/{uid}`.
3. **Shadow Field Injection**: Payload create `/attendance/{id}` menyertakan field liar `isApproved: true`.
4. **UID Spoofing on Clock-In**: Karyawan A mencoba membuat absensi dengan `employeeUid: "uid_karyawan_B"`.
5. **Backdated Timestamp Attack**: Payload create menyertakan `createdAt` lampau agar tidak dianggap terlambat.
6. **Unauthorized Payroll Read**: Karyawan biasa membaca `/payroll/{id}` milik karyawan lain.
7. **Unauthorized Payroll Tampering**: Karyawan mencoba membuat atau mengubah `netSalary` di `/payroll/{id}`.
8. **Unauthorized Settings Tampering**: Karyawan mengubah `workStartTime` menjadi `"12:00"` atau memperbesar `geofenceRadiusMeters`.
9. **ID Poisoning**: Document ID lebih dari 128 karakter atau mengandung karakter ilegal (`../admin`).
10. **Unverified Email Bypass**: Token dengan `email` admin tetapi `email_verified: false`.
11. **Oversized String Attack**: Mengirim `fieldNote` 50KB untuk menghabiskan kuota.
12. **Blanket List Scraping**: Karyawan biasa melakukan `list` pada `/users` atau `/employees` tanpa kepemilikan.
