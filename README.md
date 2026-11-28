# Sistem Bengkel

Aplikasi manajemen bengkel mobil berbasis web (PWA): bisa dibuka di laptop dan HP Android, dan bisa "diinstal" ke layar utama HP.

- **Frontend:** React + Vite (PWA), di-hosting gratis di Cloudflare (Workers static assets, `wrangler.jsonc`)
- **Backend:** Supabase (database Postgres, login, penyimpanan file). Tidak ada server sendiri.
- **Keamanan:** hak akses per peran dan per cabang dijaga langsung di database (Row Level Security), bukan hanya di tampilan.

👉 **Cara memasang dari nol: lihat [docs/SETUP.md](docs/SETUP.md).**

## Isi MVP Minggu 1

| Fitur | Keterangan |
|---|---|
| Login per peran | Pemilik, Kepala Bengkel, Admin, Finance, Gudang. Menu dan tombol menyesuaikan peran. Mekanik tidak login. |
| Pelanggan & kendaraan | Perorangan, perusahaan, asuransi. Satu pelanggan banyak kendaraan. Cari cepat no. polisi / nama. Riwayat servis per kendaraan. |
| Katalog sparepart | Tampilan katalog (foto, harga, sisa stok) dan daftar. Stok minimum. Foto opsional. |
| Daftar jasa | Nama, kategori, harga standar (bisa diubah per estimasi). |
| Estimasi | Pilih sparepart dari katalog (dan batch-nya), jasa dari daftar atau ketik manual. Diskon per baris (%) dan diskon total (Rp). Status Draf → Dikirim → Disetujui / Ditolak. Revisi tersimpan (Revisi 1, 2, …). Cetak / simpan PDF. Satu klik jadi work order. |
| SPK | No. SPK, tanggal, pemberi (pelanggan/asuransi), nama pemberi, no. klaim, unggah foto/PDF SPK. |
| Antrian & work order | Papan antrian per status dengan warna **Belum SPK** (oranye) / **Sudah SPK** (hijau), filter, peringatan > 3 hari belum SPK. Status: Antri → Dikerjakan → Menunggu Sparepart → Selesai → Diambil. **Tidak bisa "Dikerjakan" sebelum No. SPK diisi** (dijaga di database). Pilih mekanik. |
| Pengaturan | Kelola pengguna & peran, data cabang (siap multi-cabang), data mekanik. |
| Offline ringan | Aplikasi tetap terbuka saat internet putus, data terakhir bisa dibaca, ada tanda "Sedang offline". |

## Isi MVP Minggu 2

| Fitur | Keterangan |
|---|---|
| Stok per batch | Setiap barang masuk (stok awal, retur, penyesuaian, pembelian) menjadi batch dengan harga beli & jual sendiri; batch lama tidak berubah. Barang keluar memilih batch. Kartu stok dengan saldo berjalan. Peringatan stok minimum. |
| Supplier & pembelian | Data supplier dengan termin. Nota pembelian tunai/tempo, setiap baris otomatis menjadi batch stok. Pembelian salah input bisa dibatalkan selama stoknya belum terpakai. |
| Hutang supplier | Jatuh tempo dari termin supplier, bayar dicicil, status Belum Bayar / Sebagian / Lunas / Terlambat, peringatan jatuh tempo 7 hari. |
| Sparepart keluar dari work order | Pilih batch per baris (bisa dipecah ke dua batch). Stok otomatis keluar saat work order **Selesai**; work order dibatalkan → stok kembali. |
| Jasa oleh Finance | Finance bisa menambah/mengubah jasa di work order; masuk omzet jasa. |
| Invoice | Tata letak mengikuti invoice bengkel (kop + logo, No. Kwitansi `AWI/26/INV/0001`, Telah Diterima Dari, terbilang, Biaya Perbaikan per SPK, rekening, Note TOP, penandatangan). **Satu invoice bisa berisi beberapa SPK** kendaraan yang sama. Draf → Terbitkan (nomor & nilai dikunci). PPN opsional. Kolom tambahan (No. PO, No. SPK, No. Klaim, kolom bebas) dipilih saat cetak. Batal dengan alasan. |
| Asuransi & own risk | Tagihan ke asuransi (dikurangi own risk) + invoice own risk ke pemilik kendaraan. Tagihan asuransi bisa ditandai "lewat sistem asuransi" (tercatat, tanpa nomor, tidak perlu dicetak). |
| Pembayaran & piutang | Tunai / transfer (pilih rekening), cicilan, status lunas/terlambat. Jatuh tempo = hari kerja Senin–Sabtu. Umur piutang 0–30 / 31–60 / 61–90 / >90 hari. |
| Laporan | Omzet per hari/bulan (sparepart, jasa, diskon, lain-lain), laba kotor dari harga beli batch, piutang, hutang supplier, nilai stok & barang lambat laku. Unduh CSV untuk Excel. |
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
