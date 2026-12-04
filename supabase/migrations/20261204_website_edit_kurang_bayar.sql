-- Pesanan website boleh diubah ke total yang lebih mahal; selisihnya dicatat sebagai kurang bayar.
-- Batas bawah = uang yang sudah dibayar (total - kurang bayar). Open Order tetap harus sama persis.
alter table public.orders add column if not exists extra_balance_due numeric not null default 0;

do $mig$
declare
  d text;
  baru text;
begin
  select pg_get_functiondef(p.oid) into d
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'samaqu_edit_order_items';

  if position('extra_balance_due' in d) > 0 then return; end if; -- sudah pernah diterapkan

  baru := replace(
    d,
    $a$if v_group in ('website', 'open_order') and v_total <> v_old_total then$a$,
    $b$if v_group = 'website' then
    if v_total < v_old_total - (select coalesce(extra_balance_due, 0) from public.orders where id = p_order_id) then
      raise exception 'Total baru lebih kecil dari yang sudah dibayar. Gunakan batal lalu buat order baru.';
    end if;
    update public.orders
      set extra_balance_due = v_total - (v_old_total - coalesce(extra_balance_due, 0))
      where id = p_order_id;
  end if;
  if v_group = 'open_order' and v_total <> v_old_total then$b$
  );
  if baru = d then
    raise exception 'Baris pengunci total tidak ditemukan; fungsi tidak diubah.';
  end if;
  execute baru;
end
$mig$;
