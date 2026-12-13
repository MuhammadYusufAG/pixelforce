# Verifikasi lokal — 8 November 2026

## Persiapan deployment Vercel

- 26 tes lulus: 17 backend dan 9 frontend/service. Termasuk preflight CORS, origin yang diizinkan/ditolak, upload, polling, unduhan, dan URL backend terpisah.
- Build lokal berhasil. Build dengan `VERCEL=1` menolak alamat backend kosong; build dengan origin HTTPS contoh berhasil dan URL tersebut muncul dalam bundle. Build uji memakai direktori sementara; build lokal tetap memakai API lokal.
- Docker image `pixelforge-backend:local` berhasil dibangun dengan Node.js 24 Linux, dependency produksi, dan pengguna non-root.
- Container Linux menerima gambar PNG 5,5 MiB, mengonversi dan resize menjadi WebP 800×600, mengirim ZIP valid, dan menghapus batch. Header CORS untuk origin Vercel uji terverifikasi.
- Deployment publik belum dilakukan. Alamat hosting backend belum tersedia. HTTPS/reverse proxy dan domain Vercel aktual belum diuji.

- `npm test`: 12 tes lulus, memakai HTTP dan konversi Sharp nyata.
- Uji terpisah ekstensi `.png`, `.jpeg`, dan `.jpg`: upload → antrean → unduh berhasil. Setiap hasil memiliki signature RIFF/WEBP, metadata WebP, dimensi 320×240 yang tetap, dan berhasil didekode penuh. Perbandingan piksel terhadap gambar uji gradien menghasilkan rata-rata selisih kanal 1,26 (PNG) / 1,31 (JPEG/JPG) pada skala 0–255 dengan kualitas 80. Ini memakai gambar uji yang dibuat otomatis, bukan foto pengguna.
- `npm run build`: berhasil menghasilkan frontend produksi.
- `npm audit`: 0 kerentanan yang dilaporkan saat pemeriksaan.
- Halaman produksi `/`: HTTP 200; `/api/health`: `ok: true`, concurrency 2.
- Batch fixture PNG 96×72: 10, 100, dan 500 file berhasil; batch 500 sekitar 1,6 detik dalam pengujian lokal.
- Enam fixture solid JPEG 3200×2400 / PNG transparan 1080×1920: sekitar 1,8 detik, peak RSS proses tes sekitar 272 MB. Proses ini juga membuat fixture; hasil bukan benchmark foto kompleks atau jaminan kapasitas server.
- PNG transparan, JPEG, dimensi hasil, nama duplikat dan isi direktori ZIP, kualitas tidak valid, origin asing, file rusak, retry, batas 25 MiB, penghapusan dan kedaluwarsa diuji.
- Verifikasi visual/interaksi browser desktop dan mobile belum dilakukan: alat browser gagal memulai karena `helper_sandbox_lock_failed`. CSS responsif dan komponen berhasil dibangun, tetapi hasil visual belum diperiksa langsung.

Preview before/after, resize, dark mode, pemulihan batch setelah refresh/restart, dan deployment publik tidak termasuk versi ini.

Pembaruan: pemulihan setelah Back/refresh kini tersedia melalui ID batch di URL dan sessionStorage. Pemulihan setelah restart backend masih tidak tersedia.

## Perbaikan koneksi dan batch hilang

- 12 tes backend dan 4 tes pemulihan frontend lulus. Tes tambahan mereproduksi restart backend nyata: polling batch lama berhenti setelah 404, File asli tetap tersedia, lalu upload ke batch baru menghasilkan WebP yang dapat didekode.
- Kegagalan koneksi dibedakan dari batch hilang. Retry polling memakai jeda bertahap; respons lama dari batch sebelumnya diabaikan.
- Proxy Vite mempertahankan Host agar permintaan dengan Origin frontend tidak ditolak 403.
- Watcher dev kini hanya memantau source backend. Uji build frontend saat batch aktif menunjukkan PID backend tetap sama dan batch masih dapat diakses.
- Halaman produksi dibangun ulang; tab lama perlu dimuat ulang untuk memakai kode pemulihan terbaru. Pemulihan mempertahankan gambar selama tab tetap terbuka; refresh masih memerlukan pemilihan gambar ulang.

## Pemulihan navigasi

- 19 tes lulus (12 backend, 7 frontend/service). Tes tambahan memeriksa penyimpanan/pembacaan ID setelah navigasi, rekonstruksi hasil dan error dari server, penghapusan ID saat clear, serta race antara polling dan respons upload.
- Back/refresh kini mengambil daftar hasil dari server; gambar yang belum diunggah masih perlu dipilih ulang. Hasil yang sudah selesai memiliki kembali nama, ukuran, status, preview, unduhan satuan, dan ZIP.
- File tetap mengikuti TTL satu jam tidak aktif dan masa hidup proses backend. Navigasi browser langsung belum diuji karena alat browser tidak dapat berjalan; logika pemulihan diuji otomatis dan unduhan batch aktif diverifikasi lewat HTTP.
