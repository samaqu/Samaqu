-- Stok Opname untuk stok khusus series (lanjutan 20261208_series_stock.sql)
--
-- Baris turunan yang punya series_stock > 0 dibuat jadi baris HITUNG (is_series = true, is_derived = false)
-- dengan system_stock = series_stock. Saat sesi disetujui, selisihnya menyesuaikan series_stock (bukan stock),
-- tercatat di stock_movements (source 'opname') dengan catatan "[stok khusus]".
-- Baris turunan tanpa stok khusus tetap baris info seperti sebelumnya.
--
-- Fungsi simpan hitungan (samaqu_save_stock_opname_lines) TIDAK diubah: ia menerima semua baris is_derived = false.
-- Cadangan fungsi lama: tabel _backup_fn_20261208 (baris samaqu_apply_stock_opname).

alter table public.stock_opname_lines
  add column if not exists is_series boolean not null default false;

insert into public._backup_fn_20261208 (name, def)
select p.proname, pg_get_functiondef(p.oid)
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'samaqu_apply_stock_opname'
on conflict (name) do nothing;

create or replace function pg_temp.rep1(src text, a text, b text)
returns text
language plpgsql
as $f$
declare n integer;
begin
  n := (length(src) - length(replace(src, a, ''))) / greatest(length(a), 1);
  if n <> 1 then
    raise exception 'Tambalan gagal: potongan teks cocok % kali (harus 1): %', n, left(a, 80);
  end if;
  return replace(src, a, b);
end
$f$;

do $mig$
declare
  v text;
begin
  select def into v from public._backup_fn_20261208 where name = 'samaqu_apply_stock_opname';
  if v is null then raise exception 'cadangan samaqu_apply_stock_opname tidak ada'; end if;

  -- stok saat ini: untuk baris khusus yang dibaca adalah series_stock
  v := pg_temp.rep1(v,
$a$    select stock, color, size into v_current, v_color, v_size
$a$,
$b$    select case when v_line.is_series then coalesce(series_stock, 0) else stock end, color, size
      into v_current, v_color, v_size
$b$);

  -- tulis hasil: baris khusus mengubah series_stock
  v := pg_temp.rep1(v,
$a$      update public.product_variants
      set stock = v_new
      where product_id = v_line.product_id
        and lower(btrim(color)) = lower(btrim(v_line.color))
        and lower(btrim(size)) = lower(btrim(v_line.size));
$a$,
$b$      if v_line.is_series then
        update public.product_variants
        set series_stock = v_new
        where product_id = v_line.product_id
          and lower(btrim(color)) = lower(btrim(v_line.color))
          and lower(btrim(size)) = lower(btrim(v_line.size));
      else
        update public.product_variants
        set stock = v_new
        where product_id = v_line.product_id
          and lower(btrim(color)) = lower(btrim(v_line.color))
          and lower(btrim(size)) = lower(btrim(v_line.size));
      end if;
$b$);

  -- penanda di catatan riwayat stok
  v := pg_temp.rep1(v,
$a$coalesce(v_line.product_name, v_line.product_id)
$a$,
$b$coalesce(v_line.product_name, v_line.product_id)
          || case when v_line.is_series then ' [stok khusus]' else '' end
$b$);

  execute v;
end
$mig$;

notify pgrst, 'reload schema';
