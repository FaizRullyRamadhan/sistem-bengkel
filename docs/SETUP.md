# Panduan Pemasangan (dari nol)

Total waktu sekitar 30–45 menit. Semua layanan di bawah ini **gratis** untuk mulai.

Yang dibutuhkan: akun GitHub (sudah ada), email untuk daftar Supabase dan Cloudflare.

---

## Langkah 1 — Buat project Supabase

1. Buka https://supabase.com lalu **Start your project** dan daftar (bisa pakai akun GitHub).
2. Klik **New project**.
   - **Name:** `sistem-bengkel`
   - **Database Password:** buat password yang kuat, **simpan baik-baik**.
   - **Region:** pilih **Southeast Asia (Singapore)** supaya cepat dari Indonesia.
3. Klik **Create new project** dan tunggu 1–2 menit sampai selesai.

## Langkah 2 — Buat database (jalankan SQL)

1. Di menu kiri Supabase, klik **SQL Editor**.
2. Klik **New query** (atau tombol **+**).
3. Buka file [`supabase/migrations/001_mvp_minggu1.sql`](../supabase/migrations/001_mvp_minggu1.sql) di GitHub, klik ikon **Copy raw file**, lalu tempel seluruh isinya ke SQL Editor.
4. Klik **Run** (atau Ctrl+Enter). Tunggu sampai muncul **Success. No rows returned**.

5. Lakukan hal yang sama untuk file pembaruan berikutnya **sesuai urutan nomornya**, misalnya
   [`002_estimasi_langsung_dan_tambahan.sql`](../supabase/migrations/002_estimasi_langsung_dan_tambahan.sql), lalu
   [`003_estimasi_tambahan_unit_baru.sql`](../supabase/migrations/003_estimasi_tambahan_unit_baru.sql), lalu
   [`004_pisahkan_estimasi_tambahan_lama.sql`](../supabase/migrations/004_pisahkan_estimasi_tambahan_lama.sql), lalu
   [`005_asuransi_dan_tertanggung.sql`](../supabase/migrations/005_asuransi_dan_tertanggung.sql), lalu
   [`006_stok_per_batch.sql`](../supabase/migrations/006_stok_per_batch.sql), lalu
   [`007_supplier_pembelian_hutang.sql`](../supabase/migrations/007_supplier_pembelian_hutang.sql), lalu
   [`008_sparepart_keluar_dan_jasa_finance.sql`](../supabase/migrations/008_sparepart_keluar_dan_jasa_finance.sql), lalu
   [`009_invoice.sql`](../supabase/migrations/009_invoice.sql), lalu
   [`010_pembayaran_piutang.sql`](../supabase/migrations/010_pembayaran_piutang.sql), lalu
   [`011_gudang_terpisah.sql`](../supabase/migrations/011_gudang_terpisah.sql), lalu
   [`012_role_developer.sql`](../supabase/migrations/012_role_developer.sql), lalu
   [`013_jasa_omzet.sql`](../supabase/migrations/013_jasa_omzet.sql), lalu
   [`014_pindahkan_jasa_manual.sql`](../supabase/migrations/014_pindahkan_jasa_manual.sql), lalu
   [`015_hak_akses_peran.sql`](../supabase/migrations/015_hak_akses_peran.sql),
   [`016_estimasi_selesai_dan_ubah_data.sql`](../supabase/migrations/016_estimasi_selesai_dan_ubah_data.sql),
   [`017_harga_beli_opsional_dan_rincian_laporan.sql`](../supabase/migrations/017_harga_beli_opsional_dan_rincian_laporan.sql), lalu
   [`018_daftar_akun_khusus_developer.sql`](../supabase/migrations/018_daftar_akun_khusus_developer.sql), lalu
   [`019_kop_surat_ganda.sql`](../supabase/migrations/019_kop_surat_ganda.sql), lalu
   [`020_nomor_invoice_per_kop.sql`](../supabase/migrations/020_nomor_invoice_per_kop.sql), lalu
   [`021_kategori_kabin_boks.sql`](../supabase/migrations/021_kategori_kabin_boks.sql), lalu
   semua file berikutnya di folder [`supabase/migrations`](../supabase/migrations) sesuai urutan nomornya
   (`022` sampai `041`, termasuk impor katalog & jasa HINO `024`, `025`, `038`, `039`).

> Setiap file dijalankan **sekali saja**. Jika Anda sudah menjalankan `001` sebelumnya, cukup jalankan file yang lebih baru. Kalau dijalankan dua kali akan muncul error "already exists", itu tanda sudah terpasang.
> Jika Supabase menampilkan peringatan "destructive operation", klik **Run this query** untuk melanjutkan.

Setelah berhasil, di menu **Table Editor** akan terlihat tabel seperti `customers`, `vehicles`, `work_orders`, dan lain-lain.

## Langkah 3 — Atur login (Authentication)

1. Menu kiri **Authentication** → **Sign In / Providers** (di versi lama: **Providers → Email**).
2. Pastikan **Email** aktif.
3. **Matikan "Confirm email"** lalu **Save**.
   Ini supaya akun yang dibuat Developer dari dalam aplikasi bisa langsung dipakai login tanpa klik link di email.
4. Biarkan **"Allow new users to sign up"** tetap aktif (dipakai fitur tambah pengguna di aplikasi).
   Aman: orang asing yang mendaftar sendiri tidak bisa melihat data apa pun sampai Developer memberi peran.

## Langkah 4 — Buat akun Pemilik (akun pertama)

1. Menu **Authentication** → **Users** → **Add user** → **Create new user**.
2. Isi email dan password Anda, centang **Auto Confirm User**, klik **Create user**.

**Akun pertama otomatis menjadi Pemilik** dan terhubung ke "Cabang Utama". Pengguna lain nanti dibuat dari dalam aplikasi.

### Akun Developer (pengelola akun pengguna)

Sejak `012`, hanya peran **Developer** yang bisa membuat akun baru dan mengubah peran / cabang / status aktif pengguna.
Developer juga punya semua akses Pemilik. Sejak `018`, daftar akun pengguna hanya bisa dilihat Developer; Pemilik dan peran lain hanya melihat akunnya sendiri (di **Pengaturan**, Pemilik hanya melihat tab **Cabang**).

Untuk menjadikan sebuah akun Developer (cukup sekali, setelah `012` dijalankan):

1. Pastikan akun itu sudah ada (misalnya akun pertama Anda dari langkah 4, atau buat lagi lewat **Add user** seperti langkah 4).
2. Buka **SQL Editor** → **New query**, tempel perintah di bawah, ganti emailnya dengan email akun tersebut, lalu **Run**:

   ```sql
   update public.profiles set role = 'developer' where email = 'email-anda@contoh.com';
   ```

3. Hasilnya harus **UPDATE 1** (jika **UPDATE 0**, emailnya belum cocok). Keluar lalu login lagi di aplikasi.

Jika akun Pemilik Anda yang dijadikan Developer, buat akun baru untuk pemilik bengkel dari **Pengaturan → Pengguna → + Pengguna** dengan peran **Pemilik**.
Minimal harus selalu ada satu Developer aktif; aplikasi menolak menonaktifkan atau mengganti peran Developer terakhir.

## Langkah 5 — Ambil alamat & kunci Supabase

1. Klik **Project Settings** (ikon gerigi) → **Data API** atau **API Keys** (namanya bisa sedikit berbeda).
2. Catat dua hal ini:
   - **Project URL**, contoh `https://abcdefgh.supabase.co`
   - **anon public key** (atau **Publishable key** yang diawali `sb_publishable_...`)

> ⚠️ Jangan pernah memakai **service_role** / **secret key** di aplikasi. Kunci itu bisa membuka semua data.

## Langkah 6 — Pasang aplikasi di Cloudflare

> Pastikan PR sudah di-**merge** ke branch `main` dulu, karena Cloudflare mengambil kode dari `main`.

1. Buka https://dash.cloudflare.com dan daftar / masuk.
2. Menu **Workers & Pages** → **Create** → **Import a repository** (Connect to Git).
3. Hubungkan akun GitHub, pilih repo **sistem-bengkel**.
4. Isi pengaturan (biarkan yang lain seperti bawaan):
   - **Project name:** `sistem-bengkel`
   - **Build command:** `npm run build`
   - **Deploy command:** `npx wrangler deploy`
   - **Preview command:** `npx wrangler preview` (biarkan)
   - **Path:** `/` (biarkan)
   - **API token:** biarkan *Create new token* (dibuat otomatis)
5. Di bagian **Variable name / Variable value**, tambahkan 2 variabel (klik tambah untuk variabel kedua):

   | Variable name | Variable value |
   |---|---|
   | `VITE_SUPABASE_URL` | Project URL dari langkah 5 |
   | `VITE_SUPABASE_ANON_KEY` | anon / publishable key dari langkah 5 |

6. Klik **Deploy**. Tunggu 1–3 menit.
7. Setelah selesai, Anda mendapat alamat seperti `https://sistem-bengkel.<nama-akun>.workers.dev`. Itulah alamat aplikasinya.

Jika aplikasi menampilkan **"Aplikasi belum tersambung ke Supabase"**, berarti kedua variabel belum terbaca saat build. Perbaiki di:
**Workers & Pages → sistem-bengkel → Settings → Build → Variables and secrets** → tambahkan kedua variabel di atas → lalu **Deployments → Retry / Redeploy** (atau tunggu push berikutnya ke `main`).

Setiap kali ada perubahan kode yang digabung (merge) ke branch `main`, Cloudflare otomatis memasang versi terbaru.

## Langkah 7 — Sambungkan alamat aplikasi ke Supabase

1. Kembali ke Supabase → **Authentication** → **URL Configuration**.
2. **Site URL:** isi alamat dari langkah 6 (misalnya `https://sistem-bengkel.<nama-akun>.workers.dev`). Klik **Save**.

## Langkah 8 — Mulai pakai

1. Buka alamat aplikasi, login dengan akun Developer (atau Pemilik).
2. **Pengaturan → Cabang:** lengkapi nama bengkel, alamat, telepon (dipakai di cetakan estimasi).
3. **Pengaturan → Pengguna → + Pengguna** (khusus Developer): buat akun untuk Pemilik, Kepala Bengkel, Admin, Finance, Gudang. Berikan email & password awal ke masing-masing.
4. **Daftar Jasa** (Pemilik/Finance) dan **Katalog Sparepart** (Pemilik/Gudang): isi data awal.
5. **Pelanggan:** tambahkan perusahaan asuransi dengan jenis **Asuransi**, supaya bisa dipilih di estimasi dan work order.

## Pasang di HP Android

1. Buka alamat aplikasi di **Chrome**.
2. Ketuk menu **⋮** → **Tambahkan ke layar utama** / **Instal aplikasi**.
3. Ikon "Bengkel" akan muncul seperti aplikasi biasa.

---

## Alur kerja harian

**Pelanggan & asuransi.** Jenis pelanggan cukup **Perorangan** atau **Perusahaan**. Di data kendaraan ada pilihan **Diasuransikan? Tidak / Ya**. Jika **Ya**, isi **Nama asuransi** (ketik atau pilih; nama asuransi baru otomatis ditambahkan ke daftar) dan **Nama tertanggung** (perorangan atau perusahaan sesuai polis). Data ini otomatis terbawa ke work order dan estimasi, dan masih bisa diubah per work order.

**Pengisian form.** Kolom wajib bertanda \*. Kolom yang ditinggalkan dalam keadaan belum lengkap langsung ditandai merah dengan keterangan di bawahnya, dan saat menekan Simpan muncul daftar kolom yang belum diisi.

1. **Kendaraan masuk** (Papan Antrian → + Kendaraan masuk). Kendaraan langsung masuk antrian dengan status **Belum SPK** (kartu oranye).
2. **Buat estimasi** dari halaman work order (+ Buat estimasi). Pilih sparepart dari katalog dan jasa dari daftar. Klik **Cetak / PDF** bila perlu dikirim ke pelanggan/asuransi.
3. Klik **Masukkan ke work order**. Tidak perlu menunggu persetujuan pelanggan. Jika kendaraan sudah ada di antrian, estimasi masuk ke work order yang sama (nopol tidak dobel).
4. Jika estimasi perlu diubah, klik **Buat revisi**, ubah, lalu **Simpan & perbarui work order**. Isi work order diganti dengan revisi terbaru. Versi lama tetap tersimpan di riwayat.
5. Jika saat pengerjaan ditemukan pekerjaan lain, buka work order → **+ Pengerjaan tambahan (unit baru)**, isi **Catatan pengerjaan tambahan**, lalu **Masukkan ke work order**. Pengerjaan tambahan menjadi **unit work order baru** dengan No. SPK sendiri, walaupun no. polisinya sama. Unit ini diberi penanda ungu **Pengerjaan tambahan** di papan antrian dan tertaut ke work order asalnya.
6. Saat SPK terbit, buka work order → **Isi No. SPK** (Admin juga bisa). Kartu berubah hijau (**Sudah SPK**).
7. Kepala Bengkel mengubah status: **Dikerjakan → Menunggu Sparepart → Selesai → Diambil**.
8. Setelah **Diambil**, kendaraan hilang dari Papan Antrian. Datanya tetap tersimpan dan bisa dilihat di menu **Work Order** (pilih status "Diambil") atau di **Kendaraan → Riwayat servis**.

## Hak akses per peran

Keterangan: **ubah** = bisa menambah & mengubah, **lihat** = hanya melihat, ✓ = bisa melakukan, – = tidak bisa / menu tidak muncul.

| Fitur | Developer | Pemilik | Kepala Bengkel | Admin | Finance | Gudang |
|---|---|---|---|---|---|---|
| Papan antrian | lihat | lihat | lihat | lihat | lihat | lihat |
| Pelanggan | ubah | ubah | ubah | ubah | lihat | – |
| Kendaraan | ubah | ubah | ubah | ubah | lihat | lihat |
| Kendaraan masuk (buat work order) | ✓ | ✓ | ✓ | – | – | – |
| Estimasi (buat, revisi, cetak) | ubah | ubah | ubah | lihat | lihat | lihat (tanpa harga) |
| Masukkan estimasi ke work order & pengerjaan tambahan | ✓ | ✓ | ✓ | – | – | – |
| Isi No. SPK | ✓ | ✓ | ✓ | ✓ | – | – |
| Work order: status, catatan, tanggal masuk & keluar | ubah | ubah | ubah | ubah | lihat | lihat (tanpa harga) |
| Katalog sparepart (untuk estimasi) | ubah | ubah | ubah | lihat | lihat | lihat |
| Daftar jasa (untuk estimasi) | ubah | ubah | ubah | lihat | ubah | – |
| Input Jasa (jasa omzet per nopol) | ubah | ubah | ubah | – | ubah | – |
| Gudang: daftar barang & stok | ubah | ubah | lihat | lihat | lihat | ubah (tanpa menonaktifkan) |
| Gudang: input & ubah barang masuk, barang keluar ke nopol | ✓ | ✓ | ✓ | – | ✓ | ✓ (tanpa harga jual) |
| Gudang: batalkan / hapus barang keluar | ✓ | ✓ | ✓ | – | – | – |
| Satuan barang (pcs, set, liter, ...) saat barang masuk / pembelian | ✓ | ✓ | ✓ | – | ✓ | ✓ |
| Harga jual batch | ubah | ubah | lihat | lihat | lihat | ubah |
| Harga beli / modal | ubah | ubah | ubah | – | ubah | lihat |
| Supplier | ubah | ubah | ubah | lihat | ubah | ubah (tanpa menonaktifkan) |
| Pembelian (catat, ubah) | ubah | ubah | lihat | – | ubah | ubah |
| Pembelian: batalkan, hapus baris & foto nota tersimpan | ✓ | ✓ | – | – | ✓ | – |
| Pembayaran hutang supplier (catat, ubah, batalkan) | ubah | ubah | lihat | – | ubah | – |
| Invoice (buat, terbitkan, batalkan) | ubah | ubah | ubah | lihat | ubah | – |
| Pembayaran invoice / piutang (catat, ubah, batalkan) | ubah | ubah | lihat | – | ubah | – |
| Laporan: omzet & laba, piutang, hutang, stok (cetak/Excel) | lihat | lihat | lihat | – | lihat | – |
| Pengaturan Invoice: kop, nomor & syarat, kolom tambahan | ubah | ubah | ubah | – | lihat | – |
| Pengaturan Invoice: rekening bank & penandatangan | ubah | ubah | ubah | – | ubah | – |
| Pengaturan cabang | ✓ | ✓ | – | – | – | – |
| Akun pengguna (lihat daftar, tambah, ubah peran, nonaktifkan) | ubah | – | – | – | – | – |

Catatan:
- Developer punya semua akses Pemilik, ditambah satu-satunya yang bisa melihat daftar akun dan mengelola akun pengguna.
- Gudang bisa melihat no. polisi dan data kendaraan, tetapi tidak bisa melihat nama, HP, dan alamat pelanggan.
- Admin bisa melihat daftar barang gudang, sisa stok, dan harga jual, tetapi tidak bisa melihat harga beli / modal. Admin membuka Supplier dari menu **Supplier**.
- Kepala Bengkel bisa menambah barang gudang baru saat barang masuk, tetapi tidak bisa mengubah data barang yang sudah ada (nama, stok minimum) atau harga jual batch.
- Gudang boleh mengisi harga beli saat barang masuk (boleh dikosongkan, nanti diisi Finance). Setelah itu harga beli hanya bisa diisi / diubah Pemilik, Kepala Bengkel, atau Finance (Gudang → buka barang → **Ubah harga**). Modal barang yang sudah keluar dari batch itu ikut diperbarui; nota pembelian, hutang supplier, dan invoice yang sudah terbit tidak berubah.
- Finance bisa input dan mengubah barang masuk & keluar di Gudang (sejak `056`), tetapi tidak bisa membatalkan barang keluar atau mengubah data barang yang sudah ada.
- Akun Gudang hanya input dan ubah: tidak bisa menghapus, membatalkan, atau menonaktifkan apa pun (sejak `056`). Barang keluar yang salah dibatalkan Kepala Bengkel atau Pemilik; pembelian yang salah dibatalkan Finance atau Pemilik.
- Nomor invoice terisi otomatis dengan nomor berikutnya di draf, dan bisa diganti semua akun yang boleh membuat invoice (sejak `058`). Nomor yang sudah pernah dipakai ditolak, termasuk milik invoice yang dibatalkan. Kalau nomor yang diisi berpola sama (mis. `AWI/26/INV/0150`), invoice berikutnya melanjutkan dari situ.
- Nota pembelian yang barangnya sudah keluar ke nopol tidak bisa dibatalkan, dan barang itu tidak bisa dilepas dari nota (sejak `057`). Harga dan jumlahnya tetap bisa diubah. Hanya Developer yang bisa menghapus nota (**Hapus nota** di detail pembelian): barang yang sudah keluar tetap tercatat di nopol dengan modal yang sama, hanya tanpa nota.
- Kendaraan yang work order-nya sudah **Selesai** (menunggu diambil) tidak muncul saat membuat estimasi baru dan tidak bisa dibuatkan estimasi. Setelah kendaraan **Diambil**, estimasi baru bisa dibuat lagi. Jika masih ada pekerjaan, ubah status work order-nya kembali ke **Dikerjakan**.
- Daftar Estimasi menyembunyikan kendaraan yang sudah Selesai / Diambil. Centang **Tampilkan kendaraan yang sudah selesai** untuk melihatnya.
- Tanggal & jam masuk diisi saat kendaraan masuk (bisa diubah). Saat status diubah ke **Diambil**, tanggal & jam keluar bisa diatur. Semua tanggal bisa diubah lagi lewat **Ubah tanggal** di work order.
- Data yang salah input bisa diubah: barang masuk & keluar (kartu stok atau halaman work order), pembelian (**Ubah pembelian**), pembayaran hutang dan pembayaran invoice (**Ubah** di baris pembayaran), penandatangan, dan nama kolom invoice. Jumlah barang tidak bisa dikurangi di bawah jumlah yang sudah keluar, dan cara bayar pembelian (tunai/tempo) tidak bisa diubah.

## Biaya

- Supabase **Free**: cukup untuk pembangunan dan uji coba. **Perhatian:** project Free otomatis dijeda jika 7 hari tidak dipakai. Saat sudah dipakai operasional, naikkan ke **Pro** (sekitar $25/bulan) di **Project Settings → Billing**.
- Cloudflare Workers (static assets): gratis.

## Jika ada masalah

| Gejala | Penyebab & solusi |
|---|---|
| Halaman "Aplikasi belum tersambung ke Supabase" | Variabel `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` belum diisi sebagai *build variable* atau salah nama. Perbaiki di Settings → Build → Variables and secrets, lalu deploy ulang. |
| "Email atau password salah" | Cek di Supabase → Authentication → Users apakah akunnya ada dan sudah confirmed. |
| "Akun belum aktif" | Developer belum memberi peran. Developer buka Pengaturan → Pengguna dan pilih perannya. |
| Pengguna baru tidak bisa login | "Confirm email" masih aktif (langkah 3). Matikan, atau konfirmasi manual di Authentication → Users. |
| Tampilan belum berubah setelah pembaruan (mis. menu baru belum muncul) | Aplikasi masih versi lama di cache. Tutup semua tab aplikasi lalu buka lagi; di komputer bisa tekan **Ctrl+Shift+R**. Di HP, tutup aplikasi dari daftar aplikasi terbuka lalu buka lagi. |
| Aplikasi tidak bisa dibuka setelah lama tidak dipakai | Project Supabase Free dijeda. Buka dashboard Supabase dan klik **Restore project**. |
