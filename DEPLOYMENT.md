# Deploy PixelForge: Vercel + backend Node.js

Persiapan source sudah tersedia. Belum ada deployment, domain backend, atau akun hosting yang dibuat. Frontend dapat dibangun di Vercel; konversi membutuhkan backend terpisah yang berjalan terus-menerus.

Arsip source bersih dapat dibuat dengan `node scripts/package-deploy.mjs`; hasilnya `release/pixelforge-deploy-source.zip`. Ekstrak arsip lalu masukkan isinya ke repository Git untuk di-import ke Vercel. Arsip berisi source dan lockfile, bukan node_modules, foto pengguna, atau `.env` pribadi.

## Mengapa dua layanan?

Backend saat ini memakai Sharp, antrean di memori, file sementara lokal, dan ZIP streaming. Arsitektur tersebut tidak dapat dipindah begitu saja ke Vercel Functions: request/response function dibatasi 4,5 MB, sedangkan aplikasi menerima hingga 25 MiB per gambar. State dan file batch juga harus tetap tersedia di proses server yang sama. Upload, polling, preview, dan download dikirim **langsung ke backend HTTPS**, tanpa lewat function atau proxy Vercel.

Referensi: [Vercel Functions limits](https://vercel.com/docs/functions/limitations), [large uploads](https://vercel.com/kb/guide/how-to-bypass-vercel-body-size-limit-serverless-functions).

## 1. Siapkan backend terlebih dahulu

Gunakan hosting container/Node.js yang menyediakan proses terus-menerus, HTTPS, dan disk sementara yang dapat ditulis. Jangan gunakan beberapa replica: status batch masih disimpan di memori satu proses. Hosting yang sleep atau restart akan menghilangkan status batch. Volume menyimpan file sementara, tetapi tidak memulihkan status setelah restart.

### Docker / VPS

```sh
cp .env.example .env
# Edit ALLOWED_ORIGINS dengan origin frontend Vercel Anda.
docker compose up -d --build
```

Pada PowerShell, gunakan `Copy-Item .env.example .env` untuk menyalin konfigurasi. Compose memublikasikan backend pada `127.0.0.1:3001`; pasang reverse proxy HTTPS di depannya, misalnya domain `https://api.example.com`. Izinkan body upload minimal 26 MiB dan timeout yang memadai di reverse proxy. Nama domain di panduan hanya contoh, bukan server siap pakai.

Untuk hosting container terkelola, build menggunakan `Dockerfile` dari root repository. Service port: `3001` (atau atur `PORT` sesuai penyedia). Image sudah menjalankan proses non-root, healthcheck, `HOST=0.0.0.0`, serta `TEMP_DIR=/data/pixelforge`.

Environment backend:

| Nama | Nilai |
| --- | --- |
| `ALLOWED_ORIGINS` | `https://nama-proyek.vercel.app` tanpa slash terakhir; beberapa origin dipisahkan koma |
| `HOST` | `0.0.0.0` untuk hosting; default lokal `127.0.0.1` |
| `PORT` | Port layanan dari penyedia, default `3001` |
| `TEMP_DIR` | Direktori writable, misalnya `/data/pixelforge` |

Jangan gunakan wildcard semua domain Vercel. Tambahkan alamat preview tertentu ke ALLOWED_ORIGINS jika hendak menguji preview deployment. CORS mengatur browser, bukan autentikasi/rate limit. Sebelum membuka layanan ke publik luas, siapkan pembatasan trafik, penggunaan disk, dan akses sesuai kapasitas hosting.

Health check: `GET https://alamat-backend/api/health` harus memberikan `{"ok":true,...}`.

## 2. Import frontend ke Vercel

1. Masukkan source proyek ke repository GitHub/GitLab/Bitbucket Anda.
2. Vercel → Add New Project → import repository tersebut.
3. **Root Directory: root repository (`.`), bukan `frontend`.**
4. Pilih **Vite**. Konfigurasi `vercel.json` sudah mengatur:
   - Install: `npm ci`
   - Build: `npm run build`
   - Output: `frontend/dist`
5. Pilih Node.js **24.x** pada Project Settings.
6. Tambahkan environment variable **`VITE_API_BASE_URL=https://alamat-backend`**, tanpa `/api` dan tanpa slash terakhir. Set untuk Production dan Preview sesuai kebutuhan.
7. Deploy. Setelah mendapatkan domain Vercel final, masukkan origin itu ke `ALLOWED_ORIGINS` backend dan restart backend satu kali.

`VITE_API_BASE_URL` adalah konfigurasi publik yang tertanam dalam JavaScript. Jangan isi password/token. Perubahan nilai membutuhkan redeploy frontend. Build Vercel sengaja gagal dengan pesan jelas jika alamat backend HTTPS belum diisi, agar tidak menerbitkan UI yang mengarah ke API yang tidak tersedia.

Tidak diperlukan API route Vercel atau environment secret Blob/Redis untuk konfigurasi ini. File gambar pengguna, `.env`, log, `node_modules`, dan file sementara tidak boleh masuk repository. `.gitignore`, `.vercelignore`, dan `.dockerignore` sudah disiapkan.

## 3. Verifikasi setelah deployment

- Upload satu SVG, PNG, JPEG, JPG dan file di atas 4,5 MB namun di bawah 25 MiB. Network browser harus menunjukkan request upload langsung ke domain backend.
- Uji resize, ubah ukuran kembali setelah selesai, unduhan satuan dan ZIP.
- Refresh halaman: batch yang masih aktif harus pulih. Hapus semua harus menghapus batch.
- Jika 403, cocokkan Origin frontend dengan `ALLOWED_ORIGINS`. Jika failed fetch, periksa HTTPS backend, domain API, dan status backend.

## Pengembangan lokal

Biarkan `VITE_API_BASE_URL` kosong untuk memakai proxy Vite. Jika ingin menguji domain backend lain secara lokal, salin `frontend/.env.example` menjadi `frontend/.env.local` dan atur alamat backend. Izinkan origin lokal yang dipakai (misalnya `http://127.0.0.1:5173`) di backend.

```sh
npm test
npm run build
```

Menjalankan tes/build lokal bukan bukti deployment cloud berhasil. Domain HTTPS, kuota hosting, upload 25 MiB melalui reverse proxy, serta akses CORS dari domain Vercel harus diuji setelah kedua layanan diterbitkan.
