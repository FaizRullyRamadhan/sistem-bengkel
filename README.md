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

## Disiapkan untuk Minggu 2

Tabel database sudah dibuat (aplikasinya belum): stok per batch (`stock_batches`, `stock_movements`), supplier & pembelian + hutang (`suppliers`, `purchases`, `purchase_items`, `purchase_payments`), invoice dengan PPN opsional dan kolom tambahan No. PO/SPK/Polisi/Klaim (`invoices`, `invoice_items`, `invoice_field_defs`), pembayaran tunai/transfer/tempo (`invoice_payments`, `bank_accounts`). Penomoran otomatis `INV/CAB1/2026/11/0001` dan `PO/...` juga sudah aktif.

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
