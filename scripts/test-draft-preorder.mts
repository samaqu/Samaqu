// npx tsx scripts/test-draft-preorder.mts
import assert from "node:assert/strict";
import { bayarPreorder, segarkanPreorder } from "../src/lib/draft-preorder";
const stok = new Map([["bw||default||L", 0], ["bw||default||M", 3], ["navy||default||L", 0]]);
const po = { product_id: "bw", color: "default", size: "L", quantity: 1, price: 359000, is_preorder_item: true };
const dasar = { is_preorder: true, preorder_nominal: 184000, shipping_cost: 9000, discount: 0, items: [po] };
const isi = (p: any) => { const r = segarkanPreorder(p, stok); assert.ok("payload" in r, JSON.stringify(r)); return r.payload; };

assert.deepEqual([isi(dasar).preorder_dp, isi(dasar).preorder_dp_amount], [true, 184000]);
assert.deepEqual(bayarPreorder(isi(dasar)), { dp: 184000, sisa: 184000, nominal: 184000, lebih: 0 });
const lunas = isi({ ...dasar, preorder_nominal: 368000, preorder_dp: true, preorder_dp_amount: 1 });
assert.ok(!("preorder_dp" in lunas), "lunas: tanda DP lama dibuang");
// Barang ditambah saat diedit: yang tadinya lunas jadi DP, bukan diam-diam lunas.
assert.equal(isi({ ...dasar, preorder_nominal: 368000, items: [{ ...po, quantity: 2 }] }).preorder_dp_amount, 368000);
assert.equal(bayarPreorder({ ...dasar, preorder_nominal: 400000 }).lebih, 32000);
// Baris ready yang habis tidak berubah jadi PO; ukuran PO yang diganti ke stok ada = ready -> bukan PO lagi.
assert.deepEqual(isi({ ...dasar, items: [po, { ...po, product_id: "navy", is_preorder_item: undefined }] }).items.map((i: any) => i.is_preorder_item), [true, false]);
assert.ok("error" in segarkanPreorder({ ...dasar, items: [{ ...po, size: "M" }] }, stok));
const biasa = { items: [po], discount: 5 };
assert.equal((segarkanPreorder(biasa, stok) as any).payload, biasa, "draft biasa tidak disentuh");
console.log("OK");
