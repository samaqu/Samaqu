-- "Kabari saya" di halaman Open Order: nomor WhatsApp yang minta dikabari saat Open Order dibuka.
-- Ditulis hanya oleh server (service_role) lewat POST /api/open-order/reminder.
-- Batalkan: supabase/rollback/20261228_open_order_reminders_rollback.sql

create table if not exists public.open_order_reminders (
  id uuid primary key default gen_random_uuid(),
  phone text not null check (phone ~ '^628[0-9]{8,11}$'),
  /** Produk yang sedang dilihat saat mendaftar (opsional). */
  product_id text,
  status text not null default 'menunggu' check (status in ('menunggu', 'dikabari', 'gagal')),
  attempts smallint not null default 0,
  created_at timestamptz not null default now(),
  notified_at timestamptz
);

-- Satu nomor cukup tercatat sekali selama menunggu; sesudah dikabari boleh daftar lagi untuk batch berikutnya.
create unique index if not exists open_order_reminders_satu_menunggu
  on public.open_order_reminders (phone) where status = 'menunggu';

alter table public.open_order_reminders enable row level security;
revoke all on public.open_order_reminders from anon, authenticated;

-- Jadwal: tiap 5 menit, dan hanya memanggil web kalau hari ini di dalam jendela Open Order
-- DAN ada yang menunggu. Jam buka, jam kirim, dan jumlah per kiriman diputuskan di route.
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Kunci acak dibuat di sini dan hanya tinggal di Vault; route mencocokkannya lewat fungsi di bawah.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'open_order_notify_token') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'open_order_notify_token');
  end if;
end;
$$;

create or replace function public.samaqu_cek_token_open_order(p_token text)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1 from vault.decrypted_secrets
    where name = 'open_order_notify_token' and decrypted_secret = p_token
  );
$$;
revoke all on function public.samaqu_cek_token_open_order(text) from public, anon, authenticated;
grant execute on function public.samaqu_cek_token_open_order(text) to service_role;

select cron.schedule(
  'kabari-open-order',
  '*/5 * * * *',
  $job$
  select net.http_get(
    url := 'https://www.samaqu.id/api/cron/open-order-notify',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'open_order_notify_token')
    ),
    timeout_milliseconds := 90000
  )
  from public.store_settings
  where id = 1
    and (now() at time zone 'Asia/Jakarta')::date between open_order_start_date::date and open_order_end_date::date
    and exists (select 1 from public.open_order_reminders where status = 'menunggu');
  $job$
);
