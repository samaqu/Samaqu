-- Hasil kirim WA saat transaksi dicatat admin: 'sent' | 'failed'. NULL = tidak tercatat (pesanan lama).
alter table public.orders add column if not exists created_notify_status text;
