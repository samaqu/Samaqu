-- Pre-Order dari checkout website boleh diubah itemnya selama menunggu stok (dulu PO hanya transaksi manual).
-- Aturan total sama dengan edit pesanan website biasa (samaqu_edit_order_items): boleh lebih mahal (selisih
-- jadi extra_balance_due), tidak boleh di bawah yang sudah dibayar. Transaksi manual tidak berubah; CYO- tetap ditolak.
do $migrasi$
declare
  v_def text;
  v_tolak text := $q$ or (upper(coalesce(v_order.order_number, '')) like 'SMQ-%' and coalesce(trim(v_order.source), '') = '') or lower(coalesce(v_order.source, '')) = 'website' then$q$;
  v_total text := $q$v_old_total := round(coalesce(v_order.total, 0), 2);$q$;
begin
  select pg_get_functiondef(p.oid) into strict v_def
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'samaqu_edit_preorder_items';
  if (length(v_def) - length(replace(v_def, v_tolak, ''))) / length(v_tolak) <> 1
     or (length(v_def) - length(replace(v_def, v_total, ''))) / length(v_total) <> 1 then
    raise exception 'samaqu_edit_preorder_items: teks yang diganti tidak ditemukan tepat satu kali, tidak ada yang diubah';
  end if;
  v_def := replace(v_def, v_tolak, ' then');
  v_def := replace(v_def, v_total, v_total || $q$
  if lower(coalesce(v_order.source, '')) = 'website'
     or (upper(coalesce(v_order.order_number, '')) like 'SMQ-%' and coalesce(trim(v_order.source), '') = '') then
    if v_total < v_old_total - coalesce(v_order.extra_balance_due, 0) then
      raise exception 'Total baru lebih kecil dari yang sudah dibayar. Gunakan batal lalu buat order baru.';
    end if;
    update orders set extra_balance_due = v_total - (v_old_total - coalesce(extra_balance_due, 0)) where id = p_order_id;
  end if;$q$);
  execute v_def;
end
$migrasi$;
