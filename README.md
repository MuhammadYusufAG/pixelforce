# PixelForge

Untuk deployment frontend ke Vercel dan backend terpisah, baca [DEPLOYMENT.md](DEPLOYMENT.md). Konfigurasi Vercel, Docker backend, CORS, dan contoh environment sudah disiapkan. Backend HTTPS masih perlu disediakan sebelum deployment frontend dapat berfungsi.

Bulk JPG/JPEG/PNG/SVG → WebP converter. React + Vite + Tailwind, Express, Sharp, Multer disk storage, p-limit, dan streaming ZIP dengan Archiver. Berjalan lokal, tanpa akun, API berbayar, atau credit.

## Menjalankan

Gunakan Node.js 22.12+ (diuji dengan Node.js 26) dan npm.

Lockfile menyertakan override `minimatch` 11 untuk menutup temuan audit pada dependensi transitif Archiver. ZIP hanya memakai daftar file eksplisit, tanpa glob.

```sh
npm install
npm run dev
```

Buka http://127.0.0.1:5173. Vite meneruskan `/api` ke backend port 3001.

Watcher dev hanya memantau `backend/src`, sehingga build frontend dan penulisan file sementara tidak merestart backend. Proxy mempertahankan header Host agar pemeriksaan Origin tetap benar.

Untuk penggunaan lokal dengan build produksi:

```sh
npm run build
npm start
```

Buka http://127.0.0.1:3001. Frontend dan API dilayani satu proses Express. Di PowerShell gunakan `npm.cmd` bila execution policy memblokir `npm.ps1`. `HOST` dan `PORT` dapat diatur melalui environment; default hanya menerima koneksi loopback.

## Cara pakai

1. Tarik gambar/folder, atau gunakan Pilih Gambar / Pilih Folder.
2. Atur kualitas 40–100; default 80. Aktifkan **Ubah ukuran foto**, isi lebar atau tinggi (1–8192 px), atau pilih preset lebar 800/1200/1920 px. Sisi kosong dihitung otomatis; dua sisi menjadi batas maksimum tanpa crop/distorsi. Secara default foto kecil tidak diperbesar; aktifkan **Izinkan memperbesar foto kecil** jika diperlukan. Kualitas dikunci setelah batch dibuat. Ukuran dapat diedit lagi setelah proses selesai; klik **Terapkan & konversi ulang** untuk memproses ulang dari foto asli tanpa upload ulang.
3. Aktifkan **Hapus background foto** bila ingin latar transparan. AI berjalan lokal di backend; model sudah disertakan saat instalasi, tanpa API key atau upload ke pihak ketiga. Hasil tetap WebP transparan. Pengaturan resize dan hapus background bisa diubah setelah batch selesai melalui **Terapkan & konversi ulang**, memakai foto asli.
4. Klik Convert All. Browser mengunggah maksimal tiga file sekaligus, server mengonversi maksimal dua file sekaligus secara global. Sisanya menunggu antrean.
5. Lihat status per gambar dan progres total. Klik **Download semua** untuk mengunduh semua hasil yang berhasil sebagai file WebP terpisah, tanpa ZIP (termasuk hasil di halaman daftar lain). File diambil satu per satu dengan progres dan opsi menghentikan antrean. Jika browser meminta izin download beberapa file, pilih izinkan; aplikasi hanya dapat melaporkan permintaan unduhan, jadi periksa hasil di daftar unduhan browser. Unduhan satuan dan **Download ZIP** juga tersedia; file gagal dikonversi tidak disertakan.
6. Coba lagi file gagal, atau hapus semuanya untuk batch baru. File yang rusak tetap perlu diganti dengan gambar valid.

Nama duplikat otomatis menjadi `photo.webp`, `photo (2).webp`, dan seterusnya. Transparansi PNG dan SVG dipertahankan, orientasi EXIF diterapkan, metadata sumber tidak disertakan. WebP dapat lebih besar dari gambar asli; UI menampilkan selisih sebenarnya. Progres konversi berupa tahapan antre/proses/selesai, bukan persentase internal encoder; upload memiliki persentase byte.

## Batas dan penyimpanan

- Maksimal 25 MiB dan 40 megapiksel per gambar untuk menjaga penggunaan memori. PNG animasi belum didukung. SVG dirasterisasi menjadi WebP pada ukuran kanvas/viewBox sumber; gunakan pengaturan ukuran bila ingin mengubah dimensi hasil.
- Tidak ada batas credit atau jumlah gambar per batch. Kapasitas tetap dibatasi RAM, CPU, dan disk perangkat. Daftar ditampilkan 50 file per halaman.
- File sementara berada di `backend/temp/<UUID>`. Pembersihan berjalan setiap menit, setelah satu jam tidak aktif; pekerjaan/unduhan aktif dilindungi. Polling halaman memperpanjang masa aktif.
- ID batch disimpan di URL dan sessionStorage tab. Back/refresh pada alamat yang sama memulihkan hasil, status, dan unduhan dari server. Gambar yang belum sempat diunggah perlu dipilih ulang setelah refresh. Status server tetap berada di memori: restart backend tidak memulihkan batch; file yatim dibersihkan setelah kedaluwarsa saat server berjalan kembali.
- Jika server restart saat halaman masih terbuka, polling 404 dihentikan dan gambar asli dikembalikan ke status siap. Klik Convert All untuk membuat batch baru tanpa memilih ulang gambar. Koneksi yang terputus sementara diperiksa ulang dengan jeda bertahap hingga 10 detik.
- Tutup tab setelah mengunduh, atau Hapus semua untuk langsung membersihkan batch. Jangan jalankan beberapa proses backend dengan direktori temp yang sama.
- Implementasi ini ditujukan untuk laptop/self-hosted lokal. Untuk layanan publik tambahkan autentikasi atau kontrol akses, rate limit, kuota disk dan upload global, HTTPS, serta penyimpanan status yang persisten.
- Preview before/after dan dark mode masih di luar versi pertama. Resize tersedia, dengan batas hasil 40 megapiksel dan 16383 px per sisi.

## Kontrak API

Semua endpoint menggunakan prefix `/api`; error berbentuk `{ "error": "pesan" }`. UUID batch berfungsi sebagai akses ke batch: jangan bagikan URL unduhan jika gambar bersifat privat.

| Method | Path | Input / hasil |
| --- | --- | --- |
| GET | `/health` | Status, concurrency, batas ukuran |
| POST | `/jobs` | JSON `{quality: 80, removeBackground: false, resize: {width: 1200, height: null, enlarge: false}}` → 201, batch dengan `id`; `resize: null` mempertahankan ukuran asli |
| POST | `/jobs/:job/settings` | JSON `{resize: null, removeBackground: true}`; validasi atomik dan antrekan ulang semua foto dari sumber asli, hanya saat batch idle |
| GET | `/jobs/:job` | Snapshot `files`, status, ukuran, pesan error |
| POST | `/jobs/:job/files` | Multipart satu field `image` → 202, file langsung masuk antrean |
| POST | `/jobs/:job/files/:file/retry` | Ulangi file berstatus `error` → 202 |
| DELETE | `/jobs/:job/files/:file` | Hapus file saat batch idle → 204 |
| DELETE | `/jobs/:job` | Hapus batch idle → 204 |
| GET | `/jobs/:job/files/:file/download` | Unduh hasil WebP yang selesai |
| GET | `/jobs/:job/download` | Stream ZIP hasil yang selesai |

Status file: `queued`, `processing`, `done`, `error`. Frontend menambahkan `ready` dan `uploading`. Respons 400 untuk input/batas upload, 403 untuk origin asing, 404 untuk batch/file hilang, 409 untuk aksi yang belum tersedia, 415 untuk ekstensi tak didukung. Isi gambar diverifikasi Sharp; gambar rusak muncul sebagai status `error` setelah upload diterima.

## Verifikasi

```sh
npm test
npm run build
```

Tes integrasi menggunakan HTTP, Sharp, dan filesystem nyata. Cakupan: SVG (transparansi, viewBox, resize, file rusak, batas piksel), PNG transparan, JPEG, format WebP hasil, nama duplikat, entri ZIP, validasi kualitas, origin, file rusak/retry, batas upload, penghapusan, TTL, serta batch 10/100/500 gambar kecil dan enam gambar solid berukuran 3200×2400 / 1080×1920. Tes batch melaporkan waktu dan RSS; ini bukan jaminan performa 500 foto resolusi tinggi. RSS proses tes mencakup pembuatan fixture, bukan hanya server.

Dokumentasi pustaka: [Sharp output options](https://sharp.pixelplumbing.com/api-output/) dan [Multer](https://expressjs.com/en/resources/middleware/multer/).

## Mesin hapus background

Memakai [IMG.LY Background Removal Node](https://github.com/imgly/background-removal-js) 1.4.5 dengan model small bawaan dan ONNX Runtime CPU. Inferensi dibatasi satu foto sekaligus di seluruh batch; proses WebP biasa tetap menggunakan antrean yang ada. Model dimuat saat pertama digunakan sehingga proses pertama lebih lambat. Kualitas pemisahan bergantung pada subjek dan latar; rambut, benda transparan, dan foto yang rumit dapat menghasilkan tepi kurang rapi.

Paket menambah sekitar 133 MB aset model dan membutuhkan RAM tambahan saat inferensi. Lisensi dependensi IMG.LY adalah AGPL-3.0; lihat `node_modules/@imgly/background-removal-node/LICENSE.md` sebelum distribusi/hosting. Sharp dan Lodash dioverride ke versi kompatibel terbaru; Zod memakai cabang 3 yang diperlukan API dependensi. Audit npm masih melaporkan advisory Zod untuk koleksi besar, beserta paket induknya; konfigurasi model di aplikasi ini ditentukan server dan tidak menerima schema/koleksi dari pengguna.
