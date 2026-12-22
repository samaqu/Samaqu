-- Uji 20261223_smq_manual_edit.sql. AMAN: diakhiri RAISE EXCEPTION, semua data uji dibatalkan.
-- Hasil dibaca dari pesan error SMQ_MANUAL_TEST. Untuk uji sebelum terpasang, tempel isi migrasi di atasnya.
do $test$
declare
  v_res text := '';
  v_err text;
  v_items jsonb := '[{"product_id":"thobe-superblack-jiharkah","product_name":"Uji","color":"default","size":"S","quantity":1,"price":100000,"is_preorder_item":true}]';
  v_ganti jsonb := '[{"product_id":"thobe-superblack-imalah","product_name":"Uji ganti","color":"default","size":"S","quantity":1,"price":100000,"is_preorder_item":true}]';
  v_header jsonb := '{"customer_name":"Nama Baru","shipping_address":"Alamat Baru","shipping_cost":5000,"discount":0}';
  r record;
  o orders;
begin
  -- po: edit Pre-Order; bukan po: edit pesanan biasa, ongkir turun 10.000 -> 5.000 dan nama diganti.
  for r in select * from (values
    ('SMQ-UJI-1', 'whatsapp', true, true), ('SMQ-UJI-2', 'website', true, false), ('SMQ-UJI-3', null, true, false),
    ('OPS-UJI-4', 'whatsapp', true, true), ('CYO-UJI-5', 'whatsapp', true, false),
    ('SMQ-UJI-6', 'whatsapp', false, true), ('SMQ-UJI-7', 'website', false, false), ('SMQ-UJI-8', null, false, false),
    ('OPS-UJI-9', 'whatsapp', false, true)
  ) t(nomor, sumber, po, manual) loop
    insert into orders (id, order_number, customer_name, customer_whatsapp, shipping_address, shipping_city, subtotal, total,
                        shipping_cost, discount, status, stock_reserved, source, payment_status, is_preorder)
    values (r.nomor, r.nomor, 'Nama Lama', '0000', 'Alamat Lama', 'Jakarta', 100000, 110000, 10000, 0, 'diproses', not r.po, r.sumber, 'paid', r.po);
    insert into order_items (order_id, product_id, product_name, color, size, quantity, price, is_preorder_item)
    values (r.nomor, 'thobe-superblack-jiharkah', 'Uji', 'default', 'S', 1, 100000, r.po);
    v_err := null;
    begin
      if r.po then
        perform samaqu_edit_preorder_items(r.nomor, 'uji', v_ganti, null, 0, 0, v_header);
      else
        -- Bukan manual: header diabaikan, total tetap.
        perform samaqu_edit_order_items(r.nomor, 'uji', v_items, null, 0, 0, '', v_header);
      end if;
    exception when others then v_err := sqlerrm;
    end;
    select * into o from orders where id = r.nomor;
    v_res := v_res || format(E'\n%s %s sumber=%s po=%s -> nama=%s total=%s error=%s',
      case when (r.manual and v_err is null and o.customer_name = 'Nama Baru' and o.total = 105000
                 and (not r.po or exists (select 1 from order_items where order_id = r.nomor and product_id = 'thobe-superblack-imalah')))
             or (not r.manual and o.customer_name = 'Nama Lama' and o.total = 110000 and (v_err is not null) = r.po)
           then 'PASS' else 'FAIL' end, r.nomor, r.sumber, r.po, o.customer_name, o.total, v_err);
  end loop;
  raise exception 'SMQ_MANUAL_TEST:%', v_res;
end
$test$;
