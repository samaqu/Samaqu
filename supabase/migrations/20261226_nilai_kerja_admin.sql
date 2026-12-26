-- Nilai kerja harian admin (dasar persen bonus) dan pesan bulanan dari Owner/Leader.
-- Poin TIDAK disimpan: dihitung dari `catatan` di src/lib/nilai-kerja.ts. Hari tanpa baris = belum dinilai.
-- Hanya service role (API /api/ops/performa) yang menulis dan membaca.
-- Rollback: drop table public.admin_nilai_harian; drop table public.admin_pesan_bulanan;
create table if not exists public.admin_nilai_harian (
  user_id uuid not null,
  tanggal date not null,
  catatan jsonb not null default '[]'::jsonb,
  bagus text not null default '',
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (user_id, tanggal)
);

create table if not exists public.admin_pesan_bulanan (
  user_id uuid not null,
  bulan text not null check (bulan ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  pesan text not null default '',
  dari text not null default '',
  updated_at timestamptz not null default now(),
  primary key (user_id, bulan)
);

alter table public.admin_nilai_harian enable row level security;
alter table public.admin_pesan_bulanan enable row level security;
revoke all on public.admin_nilai_harian from anon, authenticated;
revoke all on public.admin_pesan_bulanan from anon, authenticated;
