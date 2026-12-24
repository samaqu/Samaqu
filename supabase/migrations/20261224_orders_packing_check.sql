-- Tanda "Sudah dicek" di menu Transaksi (antrean Belum di packing) untuk buat & cetak resi massal.
-- packing_checked_key = sidik isi pesanan saat dicek; kalau isi pesanan berubah, tandanya tidak berlaku lagi
-- (dibandingkan saat daftar dibaca, jadi alur simpan pesanan tidak disentuh). Pesanan lama: semua belum dicek.
alter table public.orders
  add column if not exists packing_checked_at timestamptz,
  add column if not exists packing_checked_by text,
  add column if not exists packing_checked_key text;
