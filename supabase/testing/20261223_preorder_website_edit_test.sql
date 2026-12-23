-- Uji 20261223_preorder_website_edit.sql. AMAN: diakhiri RAISE EXCEPTION, semua data uji dibatalkan.
-- Hasil dibaca dari pesan error PO_WEB_TEST. Untuk uji sebelum terpasang, tempel isi migrasi di atasnya.
do $test$
declare
  v_res text := '';
  v_err text;
  r record;
  o orders;
begin
  -- harga lama 100.000 + ongkir 10.000. boleh = edit harus berhasil.
  for r in select * from (values
    ('SMQ-UJI-1', 'website', 'pending', 100000, true, 110000, 0),
    ('SMQ-UJI-2', 'website', 'diproses', 130000, true, 140000, 30000),
    ('SMQ-UJI-3', 'website', 'diproses', 90000, false, 110000, null),
    ('CYO-UJI-4', 'website', 'diproses', 100000, false, 110000, null),
    ('OPS-UJI-5', 'whatsapp', 'diproses', 90000, true, 100000, null)
  ) t(nomor, sumber, st, harga, boleh, total, kurang) loop
    insert into orders (id, order_number, customer_name, customer_whatsapp, shipping_address, shipping_city, subtotal, total,
                        shipping_cost, discount, status, stock_reserved, source, is_preorder)
    values (r.nomor, r.nomor, 'Uji', '0000', 'Uji', 'Jakarta', 100000, 110000, 10000, 0, r.st, false, r.sumber, true);
    insert into order_items (order_id, product_id, product_name, color, size, quantity, price, is_preorder_item)
    values (r.nomor, 'thobe-latte-jiharkah', 'Uji', 'default', 'XXL', 1, 100000, true);
    v_err := null;
    begin
      perform samaqu_edit_preorder_items(r.nomor, 'uji', jsonb_build_array(jsonb_build_object('product_id', 'thobe-latte-nahawand',
        'product_name', 'Uji ganti', 'color', 'default', 'size', 'M', 'quantity', 1, 'price', r.harga, 'is_preorder_item', true)),
        null, 0, 0, '{"shipping_notes":"catatan","preorder_deadline":"2027-01-06"}');
    exception when others then v_err := sqlerrm;
    end;
    select * into o from orders where id = r.nomor;
    v_res := v_res || format(E'\n%s %s total=%s kurang=%s status=%s error=%s',
      case when (v_err is null) = r.boleh and o.total = r.total and o.status = r.st
             and (r.kurang is null or coalesce(o.extra_balance_due, 0) = r.kurang)
             and exists (select 1 from order_items where order_id = r.nomor
                         and product_id = case when r.boleh then 'thobe-latte-nahawand' else 'thobe-latte-jiharkah' end)
           then 'PASS' else 'FAIL' end, r.nomor, o.total, o.extra_balance_due, o.status, v_err);
  end loop;
  raise exception 'PO_WEB_TEST:%', v_res;
end
$test$;
