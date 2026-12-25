-- Catat perubahan stok dari form produk ke `stock_movements` (riwayat yang sudah ada).
-- Form menulis `product_variants` langsung dari browser (role `authenticated`), jadi dulu tanpa jejak.
-- Pesanan, opname, dan retur lewat RPC / service_role: tidak kena trigger ini, jadi tidak tercatat dobel.
-- Batalkan: drop trigger trg_catat_stok_edit_produk on public.product_variants;
--           drop function public.samaqu_catat_stok_edit_produk();

create or replace function public.samaqu_catat_stok_edit_produk()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_row public.product_variants;
  v_before integer := 0;
  v_after integer := 0;
  v_note text := 'Stok diubah lewat form produk';
  v_actor text;
begin
  if tg_op = 'DELETE' then
    v_row := old;
    v_note := 'Ukuran dihapus lewat form produk';
  else
    v_row := new;
    v_after := coalesce(new.stock, 0);
  end if;
  if tg_op = 'INSERT' then
    v_note := 'Ukuran baru lewat form produk';
  else
    v_before := coalesce(old.stock, 0);
  end if;

  if v_before = v_after then
    return null;
  end if;

  select coalesce(nullif(btrim(display_name), ''), split_part(email, '@', 1))
    into v_actor
  from public.admins
  where user_id = auth.uid()
  limit 1;

  insert into public.stock_movements (
    product_id, color, size, qty, direction, source, ref_type,
    before_stock, after_stock, notes, actor_name
  ) values (
    v_row.product_id, coalesce(v_row.color, 'default'), coalesce(v_row.size, '-'), abs(v_after - v_before),
    case when v_after > v_before then 'in' else 'out' end,
    'edit_produk', 'edit_produk',
    v_before, v_after, v_note, v_actor
  );
  return null;
exception when others then
  -- Riwayat gagal ditulis tidak boleh menggagalkan simpan produk.
  raise warning 'catat stok edit produk gagal: %', sqlerrm;
  return null;
end;
$$;

revoke all on function public.samaqu_catat_stok_edit_produk() from public, anon, authenticated;

drop trigger if exists trg_catat_stok_edit_produk on public.product_variants;
create trigger trg_catat_stok_edit_produk
after insert or update of stock or delete on public.product_variants
for each row
when (current_user = 'authenticated')
execute function public.samaqu_catat_stok_edit_produk();
