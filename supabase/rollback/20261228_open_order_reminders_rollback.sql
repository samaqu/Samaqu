-- Menghapus nomor pendaftar. Extension pg_cron dan pg_net dibiarkan (bisa dipakai hal lain).
select cron.unschedule('kabari-open-order');
drop function if exists public.samaqu_cek_token_open_order(text);
delete from vault.secrets where name = 'open_order_notify_token';
drop table if exists public.open_order_reminders;
