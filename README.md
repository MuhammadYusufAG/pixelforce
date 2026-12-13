# PixelForge

Bulk converter JPG/JPEG/PNG/WebP/SVG → WebP, GIF, atau SVG yang berjalan **sepenuhnya di browser**. Tidak ada backend: gambar tidak pernah diunggah ke server, tanpa akun, tanpa credit. Dibuat dengan React + Vite + Tailwind; di-hosting sebagai situs statis di Vercel.

## Menjalankan

Gunakan Node.js 22.12+ dan npm.

```sh
npm install
npm run dev      # http://127.0.0.1:5173
npm test
npm run build    # hasil di frontend/dist
```

## Deploy ke Vercel

Repository ini sudah terhubung ke project Vercel. Setiap push ke branch `master` otomatis di-deploy ke production. `vercel.json` mengatur install (`npm ci`), build (`npm run build`), dan output (`frontend/dist`). Tidak perlu environment variable.

## Cara pakai

1. Tarik gambar/folder, atau gunakan Pilih Gambar / Pilih Folder. File WebP (statis) juga bisa diubah ukurannya, dihapus background-nya, atau dikonversi.
2. Pilih **Format hasil**: WebP (kualitas 40–100, default 80), GIF, atau SVG (jumlah warna 2–64). Aktifkan **Ubah ukuran foto** untuk membatasi lebar/tinggi (1–8192 px, tanpa crop/distorsi). Foto kecil tidak diperbesar kecuali **Izinkan memperbesar foto kecil** dicentang.
3. Aktifkan **Hapus background foto** untuk latar transparan. AI berjalan di browser; pemakaian pertama mengunduh model ±56 MB dari situs ini sendiri (`/bg-model/`), lalu tersimpan di cache. File model ada di `frontend/public/bg-model/`; untuk mengunduh ulang (misalnya setelah upgrade `@imgly/background-removal`, sesuaikan `VERSION` di script) jalankan `node scripts/fetch-bg-model.mjs`.
4. Klik **Convert All**. Dua gambar diproses bersamaan (satu per satu saat hapus background aktif).
5. Unduh satuan, **Download semua** (file terpisah), atau **Download ZIP**.
6. Setelah batch selesai, pengaturan bisa diubah lalu **Terapkan & konversi ulang** memakai file asli.

Nama duplikat menjadi `photo.webp`, `photo (2).webp`, dan seterusnya (ekstensi mengikuti format hasil). Transparansi PNG/SVG dipertahankan, orientasi EXIF diterapkan, metadata tidak disertakan. Isi file diperiksa (bukan hanya ekstensi); PNG animasi ditolak.

## Catatan format

- **GIF**: maks. 256 warna dan transparansi on/off (tepi semi-transparan dibulatkan). Foto biasanya tampak kasar dan file lebih besar dari WebP. Hanya gambar statis.
- **SVG**: gambar di-*trace* menjadi path vektor (`imagetracerjs`), bukan sekadar dibungkus. Cocok untuk logo/ilustrasi; foto menjadi versi yang disederhanakan dan file bisa lebih besar. Gambar besar dilacak pada maks. 1200 px sisi terpanjang lalu diskalakan ke ukuran hasil.
- WebP/PNG animasi ditolak.

## Batas

- Maks. 25 MB dan 40 megapiksel per gambar; hasil maks. 16383 px per sisi. Kapasitas nyata bergantung pada RAM perangkat pengunjung.
- Hasil hanya ada di memori tab. Muat ulang/tutup halaman menghapusnya (browser akan meminta konfirmasi).
- Encode WebP memerlukan browser yang mendukung `canvas.toBlob('image/webp')`: Chrome, Edge, Firefox. Browser lain mendapat pesan error yang jelas.

## Lisensi dependensi

`@imgly/background-removal` berlisensi AGPL-3.0. Karena source repository ini publik, kode situs tersedia bagi pengguna; periksa `node_modules/@imgly/background-removal/LICENSE.md` sebelum dipakai secara tertutup/komersial.
