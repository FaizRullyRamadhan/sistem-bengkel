# Sistem Bengkel

Aplikasi manajemen bengkel mobil berbasis web (PWA): bisa dibuka di laptop dan HP Android, dan bisa "diinstal" ke layar utama HP.

- **Frontend:** React + Vite (PWA), di-hosting gratis di Cloudflare (Workers static assets, `wrangler.jsonc`)
- **Backend:** Supabase (database Postgres, login, penyimpanan file). Tidak ada server sendiri.
- **Keamanan:** hak akses per peran dan per cabang dijaga langsung di database (Row Level Security), bukan hanya di tampilan.

👉 **Cara memasang dari nol: lihat [docs/SETUP.md](docs/SETUP.md).**

## Isi MVP Minggu 1

| Fitur | Keterangan |
|---|---|
| Login per peran | Developer, Pemilik, Kepala Bengkel, Admin, Finance, Gudang. Menu dan tombol menyesuaikan peran. |
| Pelanggan & kendaraan | Perorangan, perusahaan, asuransi. Satu pelanggan banyak kendaraan. Cari cepat no. polisi / nama. Riwayat servis per kendaraan. Saat memilih nopol atau barang, daftar baru muncul setelah diketik (tidak ada saran awal). |
| Katalog sparepart | Daftar sparepart & harga untuk estimasi (berbaris, tanpa foto). Dikelola Pemilik / Kepala Bengkel. |
| Daftar jasa | Nama, kategori, harga standar (bisa diubah per estimasi). |
| Estimasi | Pilih sparepart dari katalog (dan batch-nya), jasa dari daftar atau ketik manual. Diskon per baris (%) dan diskon total (Rp). Status Draf → Dikirim → Disetujui / Ditolak. Revisi tersimpan (Revisi 1, 2, …). Cetak / simpan PDF. Satu klik jadi work order. Kendaraan yang sudah Selesai (menunggu diambil) tidak bisa dibuatkan estimasi baru dan disembunyikan dari daftar. Gudang melihat estimasi tanpa harga. |
| SPK | No. SPK, tanggal, pemberi (pelanggan/asuransi), nama pemberi, no. klaim, unggah foto/PDF SPK. |
| Antrian & work order | Papan antrian per status dengan warna **Belum SPK** (oranye) / **Sudah SPK** (hijau), filter, peringatan > 3 hari belum SPK. Status: Antri → Dikerjakan → Menunggu Sparepart → Selesai → Diambil. **Tidak bisa "Dikerjakan" sebelum No. SPK diisi** (dijaga di database). Tanggal & jam masuk dan keluar (diambil) bisa diatur manual. SPK boleh dicatat sebelum unit datang: unit tampil di kolom **Menunggu Unit**, lalu tombol **Unit sudah datang** mencatat jam masuknya (filter Belum/Sudah SPK dan Belum/Sudah masuk bisa digabung). Setiap kartu menampilkan tanggal terakhir progress diubah. |
| Pengaturan | Daftar akun pengguna & peran (hanya Developer yang bisa melihat dan mengelola), data cabang (siap multi-cabang). |
| Offline ringan | Aplikasi tetap terbuka saat internet putus, data terakhir bisa dibaca, ada tanda "Sedang offline". |

## Isi MVP Minggu 2

| Fitur | Keterangan |
|---|---|
| Gudang (stok per batch) | Daftar barang gudang sendiri, **terpisah dari Katalog Sparepart** (katalog hanya untuk estimasi). Kategori **Sparepart** dan **Material**; barang baru bisa ditambahkan langsung saat barang masuk. Setiap barang masuk (stok awal, retur, penyesuaian, pembelian) menjadi batch dengan harga beli & jual sendiri. Satuan barang (pcs, set, liter, …) diisi di samping nama barang saat barang masuk & pembelian. Kartu stok dengan saldo berjalan. Barang masuk & keluar yang salah input bisa diubah. Peringatan stok minimum. Harga beli boleh dikosongkan saat barang masuk di Gudang (stok awal, retur, penyesuaian); batch seperti itu ditandai "belum diisi" dan harga belinya diisi Finance (atau Pemilik / Kepala Bengkel) lewat Ubah harga. Pembelian dari supplier tetap wajib harga beli. Harga beli batch bisa dikoreksi Pemilik / Kepala Bengkel / Finance. |
| Supplier & pembelian | Data supplier dengan termin. Nota pembelian tunai/tempo, setiap baris otomatis menjadi batch stok. Detail nota menampilkan tiap barang sudah keluar ke nopol mana, jumlahnya, dan sisa stoknya. Pembelian bisa diubah (supplier, tanggal, jumlah, harga, tambah/hapus baris) dan dibatalkan selama barangnya belum keluar ke nopol. Setelah itu hanya Developer yang bisa menghapus notanya. |
| Hutang supplier | Jatuh tempo dari termin supplier, bayar dicicil, status Belum Bayar / Sebagian / Lunas / Terlambat, peringatan jatuh tempo 7 hari. |
| Barang keluar ke nopol | Dicatat oleh Gudang, Finance, atau Kepala Bengkel: pilih nopol (work order), barang, batch, jumlah, dan harga jual. Nilainya masuk omzet kendaraan itu. Bisa juga dari halaman work order. Salah input bisa diubah, atau dibatalkan Pemilik / Kepala Bengkel (barang kembali ke batch). Gudang tidak melihat harga jual saat barang keluar. |
| Jasa oleh Finance | Finance bisa menambah/mengubah jasa di work order; masuk omzet jasa. |
| Invoice | Tata letak mengikuti invoice bengkel (kop + logo, No. Kwitansi `AWI/26/INV/0001`, Telah Diterima Dari, terbilang, Biaya Perbaikan per SPK, rekening, Note TOP, penandatangan). **Satu invoice bisa berisi beberapa SPK** kendaraan yang sama. Draf → Terbitkan (nomor & nilai dikunci). PPN opsional. Kolom tambahan (No. PO, No. SPK, No. Klaim, kolom bebas) dipilih saat cetak. Batal dengan alasan. |
| Asuransi & own risk | Tagihan ke asuransi (dikurangi own risk) + invoice own risk ke pemilik kendaraan. Tagihan asuransi bisa ditandai "lewat sistem asuransi" (tercatat, tanpa nomor, tidak perlu dicetak). |
| Pembayaran & piutang | Tunai / transfer (pilih rekening), cicilan, ubah / batalkan pembayaran, status lunas/terlambat. Jatuh tempo = hari kerja Senin–Sabtu. Umur piutang 0–30 / 31–60 / 61–90 / >90 hari. |
| Input Jasa | Finance menginput jasa per nopol untuk omzet (pilih nopol, jasa dari daftar atau manual, harga). Terpisah dari jasa di estimasi, yang hanya untuk tagihan. Ada daftar kendaraan selesai yang jasanya belum diinput. |
| Laporan | Untuk Pemilik, Kepala Bengkel, dan Finance. Omzet & laba per kendaraan (satu baris per nopol) / hari / bulan: jasa dari Input Jasa + sparepart & material dari gudang, dihitung saat work order Selesai. Klik nopol untuk melihat rincian sparepart, material, dan jasa yang dipakai, lengkap dengan no. nota supplier per barang yang bisa diklik ke detail nota; tampilan **Rincian** memuat semua baris itu sekaligus. Piutang termasuk kendaraan selesai yang belum ditagih. Hutang supplier, nilai stok & barang lambat laku. Pratinjau dulu dalam pop-up, lalu cetak / simpan PDF atau unduh Excel (.xlsx). |
| Pengaturan invoice | Kop & logo, kode nomor invoice, TOP, tarif PPN, daftar rekening bank, daftar penandatangan, kolom tambahan. |

## Struktur folder

```
supabase/migrations/   SQL database (jalankan di Supabase SQL Editor)
src/pages/             Halaman aplikasi
src/components/        Komponen tampilan yang dipakai bersama
src/lib/               Koneksi Supabase, hak akses, format Rupiah/tanggal
docs/SETUP.md          Panduan pemasangan langkah demi langkah
```

## Menjalankan di laptop (untuk pengembangan)

```bash
npm install
cp .env.example .env     # lalu isi URL & key Supabase
npm run dev              # buka http://localhost:5173
```
