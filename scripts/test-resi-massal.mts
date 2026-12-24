/** Jalankan: npx tsx scripts/test-resi-massal.mts */
import assert from "node:assert/strict";
import { packingKey } from "../src/lib/packing-check";
import { alasanTidakMassal, belumPasti } from "../src/lib/resi-massal";

const order = { customer_name: "Budi", customer_whatsapp: "0812", shipping_address: "Jl A", shipping_city: "Beji, Depok", total: 100, shipping_notes: null };
const items = [{ product_id: "a", size: "M", color: null, quantity: 1 }, { product_id: "b", size: "L", color: "default", quantity: 2 }];
const kunci = packingKey(order, items);
assert.equal(packingKey({ ...order, shipping_notes: "", total: "100", shipping_method: "J&T EZ" }, [items[1], { ...items[0], color: "default" }]), kunci, "urutan, null, dan kurir tidak mengubah sidik");
for (const ubah of [{ shipping_address: "Jl B" }, { customer_whatsapp: "0813" }, { shipping_notes: "jadi 124 cm" }, { total: 90 }]) assert.notEqual(packingKey({ ...order, ...ubah }, items), kunci);
assert.notEqual(packingKey(order, [{ ...items[0], size: "XS" }, items[1]]), kunci, "ganti ukuran");
assert.notEqual(packingKey(order, [items[0]]), kunci, "barang berkurang");

const siap = { status: "diproses", awb_no: "", shipping_method: "reguler", shipping_status: null } as any;
assert.equal(alasanTidakMassal(siap), "");
assert.equal(alasanTidakMassal({ ...siap, shipping_method: "J&T - J&T ECO (Hemat)" }), "");
assert.equal(alasanTidakMassal({ ...siap, awb_no: "JO1" }), null);
assert.equal(alasanTidakMassal({ ...siap, status: "pending" }), null);
for (const x of [{ dp_pending: true }, { extra_balance_due: 5000 }, { shipping_method: "GoSend SAMAQU" }, { shipping_method: "Kurir Lain - Paxel" }, { shipping_method: "J&T HBO" }])
  assert.ok(alasanTidakMassal({ ...siap, ...x }), JSON.stringify(x));

assert.equal(belumPasti({ status: 400, message: "Gagal membuat resi J&T: alamat" }), false);
assert.equal(belumPasti({ status: 500, message: "Resi J&T terbit tapi gagal disimpan. Coba lagi." }), true);
assert.equal(belumPasti(new TypeError("Failed to fetch") as any), true, "koneksi putus: resi mungkin sudah jadi");
console.log("resi-massal OK");
