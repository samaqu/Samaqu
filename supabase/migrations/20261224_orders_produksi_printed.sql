-- Tanda "Dicetak" PDF produksi di menu Pre-Order (cetak satuan & massal). produksi_printed_key = sidik barang PO, deadline,
-- dan catatan saat dicetak; kalau isinya berubah, layar menulis "Berubah, cetak ulang". Pesanan lama: semua belum dicetak.
alter table public.orders
  add column if not exists produksi_printed_at timestamptz,
  add column if not exists produksi_printed_by text,
  add column if not exists produksi_printed_key text;
