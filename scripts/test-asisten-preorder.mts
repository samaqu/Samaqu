// npx tsx scripts/test-asisten-preorder.mts
import assert from "node:assert/strict";
import { susunPreorder } from "../src/lib/ai/kartu-preorder";

const produk = [
  { id: "bw", name: "Thobe Broken White", series: "Jiharkah", price: 359000, category: "Thobe", kain: "B-01" },
  { id: "cb", name: "Thobe Coffee Brown", series: "Jiharkah", price: 369000, category: "Thobe", kain: "B-02" },
  { id: "sbc", name: "Thobe Superblack C-01", series: "Jiharkah", price: 284000, category: "Thobe", kain: "C-01" },
  { id: "navy", name: "Thobe Navy", series: "Imalah", price: 374000, category: "Thobe", kain: "B-01" },
];
const varian = produk.map((p) => ({ product_id: p.id, color: "default", size: "L" }));
const stok = new Map([["bw||default||L", 0], ["cb||default||L", 0], ["sbc||default||L", 0], ["navy||default||L", 2]]);
const T = "2026-12-27T02:30:00.000Z";
const dasar = { nomor: "6281234567890", nama: "Budi", alamat: "Jl. Contoh 1", kelurahan: "Contoh", kecamatan: "Ciracas", kota: "Kota Jakarta Timur", provinsi: "DKI Jakarta", kode_pos: "13730", ongkir: 9000, nominal: 184000, barang: [{ product_id: "bw", size: "L", quantity: 1 }] };
const susun = (x: object = {}) => susunPreorder({ ...dasar, ...x }, produk, varian, stok, T);

const dp = susun();
assert.ok("args" in dp);
assert.equal(dp.args.customer_whatsapp, "081234567890");
assert.deepEqual([dp.args.is_preorder, dp.args.preorder_dp, dp.args.preorder_dp_amount, dp.args.preorder_deadline, dp.args.payment_status], [true, true, 184000, "2027-01-10", "paid"]);
assert.match(dp.ringkas, /Total Rp368\.000\nDP Rp184\.000 · Sisa Rp184\.000\n/);
assert.ok(!("price" in (dp.args.items as object[])[0]), "harga dari katalog, bukan dikirim");

const lunas = susun({ nominal: 368000 });
assert.ok("args" in lunas && !("preorder_dp" in lunas.args));
const beda = susun({ nominal: 100000 });
assert.ok("args" in beda && /BEDA dari DP 50%/.test(beda.ringkas));
const lebih = susun({ nominal: 370000 });
assert.ok("args" in lebih && /LEBIH Rp2\.000/.test(lebih.ringkas) && !("preorder_dp" in lebih.args));

const campur = susun({ nominal: 742000, barang: [...dasar.barang, { product_id: "navy", size: "L", quantity: 1 }] });
assert.ok("args" in campur);
assert.deepEqual((campur.args.items as { is_preorder_item: boolean }[]).map((i) => i.is_preorder_item), [true, false]);

for (const id of ["cb", "sbc"]) { const r = susun({ barang: [{ product_id: id, size: "L" }] }); assert.ok("error" in r && /tidak bisa Pre-Order/.test(r.error), id); }
const ready = susun({ barang: [{ product_id: "navy", size: "L" }] });
assert.ok("error" in ready && /bukan Pre-Order/.test(ready.error));
for (const rusak of [{ nomor: "" }, { nominal: 0 }, { kode_pos: "" }, { barang: [] }, { deadline: "2026-12-01" }, { deadline: "besok" }, { diskon: 999999 }, { barang: [{ product_id: "bw", size: "M" }] }]) assert.ok("error" in susun(rusak), JSON.stringify(rusak));
// 3XL punya harga khusus (+Rp35.000): kartu dan DP harus ikut harga itu, bukan harga produk.
const sb3 = { id: "sb", name: "Thobe Superblack", series: "Jiharkah", price: 359000, category: "Thobe", kain: "B-01" };
const r3 = susunPreorder({ ...dasar, nominal: 403000, barang: [{ product_id: "sb", size: "3XL", quantity: 1 }] }, [sb3], [{ product_id: "sb", color: "default", size: "3XL", price_override: 394000 }, { product_id: "sb", color: "default", size: "L", price_override: null }], new Map([["sb||default||3XL", 0]]), T);
assert.ok("args" in r3 && /size 3XL x1 - Rp394\.000 \(\*\*Pre-Order\*\*/.test(r3.ringkas) && /Total Rp403\.000/.test(r3.ringkas));
console.log("OK");
