# Deploy TPM ke Coolify

Panduan ini memakai `docker-compose.coolify.yml` di root repo. Stack terdiri dari:

- `mysql` — MySQL 8, data di volume `mysql_data`.
- `backend` — FastAPI, migrasi Alembic otomatis saat start, upload di volume `backend_uploads`.
- `frontend` — hasil build Expo Web + Nginx, mem-proxy `/api`, `/uploads`, `/s/`, dan WebSocket ke backend.

Tidak ada port yang dibuka ke host. Coolify (Traefik) yang meneruskan domain HTTPS ke container `frontend` port `80`.

---

## 1. Yang perlu disiapkan

- Repo ini sudah ter-push ke Git (GitHub/GitLab) dan bisa diakses Coolify.
- Domain/subdomain yang A record-nya sudah diarahkan ke server Coolify.
- Coolify versi terbaru dengan Docker Compose support.

## 2. Buat resource di Coolify

1. **New Resource → Docker Compose** (pilih repo & branch).
2. **Base Directory**: `/`
3. **Docker Compose Location**: `docker-compose.coolify.yml`
4. Jangan ubah build pack; Coolify akan memakai compose tersebut.

## 3. Isi Environment Variables

Domain **tidak perlu** dimasukkan ke environment. Cukup atur nanti di menu
**Domains** pada service `frontend`. Compose sudah memakai
`SERVICE_URL_FRONTEND` yang dikelola Coolify, sehingga `CORS_ORIGINS`,
`FRONTEND_URL`, dan `PUBLIC_BASE_URL` backend terisi otomatis setelah domain
diset dan resource di-redeploy.

Isi minimal:

| Variable | Contoh | Keterangan |
| :--- | :--- | :--- |
| `DB_NAME` | `tpm_db` | Nama database. |
| `DB_USER` | `tpm` | User database non-root. |
| `DB_PASSWORD` | *(acak alfanumerik)* | Wajib. |
| `DB_ROOT_PASSWORD` | *(acak alfanumerik)* | Wajib. |
| `JWT_SECRET_KEY` | *(hasil `openssl rand -hex 32`)* | Wajib. |

Opsional: `APP_URL` (override manual), `APP_NAME`, `APP_VERSION`, `TZ`, `DEBUG`, `ACCESS_TOKEN_EXPIRE_MINUTES`, `POSTING_BULANAN_AKTIF`, `MAX_FILE_SIZE`, `EXPO_PUBLIC_API_URL`.

Contoh siap tempel di Coolify:

```env
DB_NAME=tpm_db
DB_USER=tpm
DB_PASSWORD=<hasil openssl rand -hex 24>
DB_ROOT_PASSWORD=<hasil openssl rand -hex 24>
JWT_SECRET_KEY=<hasil openssl rand -hex 32>
DEBUG=False
TZ=Asia/Jakarta
```

Contoh lengkap ada di `.env.coolify.example`.

Generate secret:

```bash
openssl rand -hex 32
```

> Untuk `DB_PASSWORD` dan `DB_ROOT_PASSWORD`, gunakan karakter alfanumerik (mis. hasil `openssl rand -hex 24`) agar URL koneksi MySQL tidak rusak oleh karakter khusus.

> `DEBUG=False` menonaktifkan `/docs`, `/redoc`, dan `/openapi.json`. `/health` dan `/monitor` tetap aktif.

## 4. Atur domain

1. Di resource compose, buka service **frontend**.
2. Set **Domain** ke `https://tpm.example.com` (atau domain yang diteruskan Cloudflare).
3. Pastikan port container yang dipakai adalah **80**.
4. Atur HTTPS: bisa Let's Encrypt dari Coolify, atau biarkan Cloudflare yang menangani TLS saat memakai Cloudflare Tunnel.
5. **Redeploy** setelah domain diset, agar backend menerima `SERVICE_URL_FRONTEND` yang baru.

Domain cukup diatur di UI Coolify; tidak perlu menulisnya di environment.

Backend tidak perlu domain sendiri. Frontend Nginx meneruskan:

- `/api/` dan `/api/v1/realtime/ws` → `backend:8000`
- `/s/` → halaman short link struk
- `/uploads/` → file upload

## 5. Deploy

Klik **Deploy**. Urutan otomatis:

1. MySQL start dan lolos healthcheck.
2. Backend build, jalankan `alembic upgrade head`, lalu `uvicorn` di port 8000.
3. Frontend build (`npx expo export --platform web`) lalu disajikan Nginx.
4. Coolify mengarahkan domain ke frontend setelah healthcheck hijau.

## 6. Setelah deploy pertama

Database baru masih kosong. Buat user admin awal lewat **Terminal** container backend di Coolify:

```bash
cd /app && python seed_users.py
```

Akun default:

| Username | Password |
| :--- | :--- |
| `admin` | `password123` |
| `manager` | `password123` |
| `staff` | `password123` |

**Segera ganti password** semua akun default tersebut dari menu pengaturan pengguna.

Konfigurasi SMTP (opsional) dilakukan dari aplikasi: **Pengaturan → Server Email**. Konfigurasi ini tersimpan di database, bukan environment.

## 7. Update / redeploy

Push ke branch yang dipakai Coolify, lalu klik **Redeploy** (atau biarkan webhook auto-deploy).

- Migrasi database berjalan otomatis saat backend start.
- Volume `mysql_data` dan `backend_uploads` tetap aman.
- Frontend di-rebuild dari source, jadi perubahan kode ikut ter-deploy.

## 8. Backup

Backup database dari terminal container atau host:

```bash
# Dari container mysql (sesuaikan nama container di Coolify)
mysqldump -u root -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE" > /tmp/tpm_backup.sql

# Salin dari container ke host
docker cp <nama-container-mysql>:/tmp/tpm_backup.sql ./tpm_backup.sql
```

Backup volume uploads:

```bash
docker run --rm -v <nama-volume-backend_uploads>:/data -v "$PWD":/backup \
  alpine tar czf /backup/tpm_uploads.tar.gz -C /data .
```

## 9. Catatan penting

- **Jangan scale `backend` lebih dari 1 replika.** Migrasi Alembic berjalan saat startup dan realtime WebSocket manager bersifat in-process (tidak dibagi antar-worker).
- **Upload hanya di volume `backend_uploads`.** Jangan menghapus volume ini saat redeploy, atau foto/berkas hilang.
- `APP_URL` opsional. Jika tidak diisi, backend memakai `SERVICE_URL_FRONTEND` (domain dari UI Coolify) untuk CORS, link reset password, dan link pendek struk. Setelah mengganti domain, redeploy agar nilai baru terbaca.
- Jika memakai Cloudflare/Cloudflare Tunnel: pastikan domain di Coolify mengarah ke service `frontend` port 80, lalu arahkan Cloudflare ke endpoint tunnel yang sama. Tidak perlu membuka port publik di server.
- Jika memakai domain yang berbeda untuk API (mis. `api.tpm.example.com`), isi `EXPO_PUBLIC_API_URL=https://api.tpm.example.com` dan pastikan CORS/domain backend diatur terpisah. Untuk setup satu domain, biarkan kosong.
- Aplikasi mobile (APK) tetap memakai `https://tpm.cianjur.space` sebagai fallback. Untuk mengarahkan build mobile ke domain Coolify, build dengan `EXPO_PUBLIC_API_URL=https://tpm.example.com`.

## 10. Troubleshooting

| Gejala | Cek |
| :--- | :--- |
| Deploy gagal di backend | Log container backend; biasanya migrasi DB gagal atau DB belum siap. |
| Halaman terbuka tapi API error | Pastikan domain diarahkan ke service `frontend` port 80, bukan backend, lalu redeploy setelah domain diset. |
| WebSocket tidak konek | Pastikan Traefik/Coolify meneruskan upgrade WebSocket (default mendukung) dan path `/api/v1/realtime/ws` di-proxy Nginx. |
| Upload hilang setelah redeploy | Volume `backend_uploads` tidak ter-mount atau terhapus. |
| Login gagal di DB baru | Jalankan `python seed_users.py` di container backend. |
