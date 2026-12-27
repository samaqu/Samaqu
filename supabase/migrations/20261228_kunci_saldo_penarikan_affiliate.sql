-- Cegah dua pengajuan penarikan affiliate yang datang bersamaan melebihi saldo.
-- Route mengecek saldo lalu menyimpan dalam dua langkah, jadi dua pengajuan bisa sama-sama lolos.
-- Trigger ini mengunci baris affiliate, menghitung ulang saldo, lalu menolak kalau kurang.
-- Rumus saldo HARUS sama dengan `available` di computeBalance (src/lib/affiliate/commission.ts).
-- Data yang sudah ada tidak diubah. Batalkan: supabase/rollback/20261228_kunci_saldo_penarikan_affiliate_rollback.sql

create or replace function public.samaqu_jaga_saldo_penarikan()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_disetujui bigint;
  v_berjalan bigint;
begin
  -- NO KEY UPDATE: pengajuan lain dari affiliate ini menunggu, pencatatan klik dan komisi tidak.
  perform 1 from public.affiliates where id = new.affiliate_id for no key update;

  select coalesce(sum(greatest(amount - paid_amount, 0)), 0) into v_disetujui
  from public.affiliate_commissions
  where affiliate_id = new.affiliate_id and status = 'disetujui';

  select coalesce(sum(amount), 0) into v_berjalan
  from public.affiliate_withdrawals
  where affiliate_id = new.affiliate_id and status in ('menunggu', 'diproses');

  if new.amount > v_disetujui - v_berjalan then
    raise exception 'SALDO_KURANG';
  end if;
  return new;
end;
$$;

revoke all on function public.samaqu_jaga_saldo_penarikan() from public, anon, authenticated;

drop trigger if exists trg_jaga_saldo_penarikan on public.affiliate_withdrawals;
create trigger trg_jaga_saldo_penarikan
  before insert on public.affiliate_withdrawals
  for each row
  when (new.status in ('menunggu', 'diproses'))
  execute function public.samaqu_jaga_saldo_penarikan();
