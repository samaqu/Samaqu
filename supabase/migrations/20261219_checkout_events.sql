-- Pelacakan langkah checkout (corong): satu baris per kejadian, tanpa data pribadi.
-- `sesi` = id acak per tab browser (bukan nomor/nama/IP). Hanya service role (API) yang menulis dan membaca.
-- Rollback: drop table public.checkout_events;
create table if not exists public.checkout_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  sesi text not null,
  kejadian text not null,
  langkah smallint,
  perangkat text,
  detail jsonb
);

create index if not exists idx_checkout_events_waktu on public.checkout_events (created_at desc);
create index if not exists idx_checkout_events_kejadian on public.checkout_events (kejadian, created_at desc);

alter table public.checkout_events enable row level security;
revoke all on public.checkout_events from anon, authenticated;
