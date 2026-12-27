// Jalankan: node --test src/lib/affiliate/performa-group.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { countOrdersByProduct, groupPerforma } from "./performa-group.ts";

const links = [
  { id: "a", code: "AF-001", campaign: "Akhir tahun", source: "TikTok", product_name: "Thobe Hitam" },
  { id: "b", code: "AF-002", campaign: "Akhir tahun", source: null, product_name: "Koko Putih" },
];
const order = (link_id, subtotal, amount, extra = {}) => ({
  status: "selesai", subtotal, items: [{ product_name: "Kandora" }],
  commission: { link_id, amount, status: "disetujui" }, ...extra,
});
const clicks = [{ link_id: "a" }, { link_id: "a" }, { link_id: "b" }, { link_id: null }];
const orders = [
  order("a", 100, 10),
  order(null, 200, 20),
  order(null, 300, 30, { items: [{ product_name: "Vest" }, { product_name: "Koko Putih" }] }),
  order("a", 400, 40, { status: "dibatalkan", commission: { link_id: "a", amount: 40, status: "ditolak" } }),
  order(null, 500, 0, { commission: null }),
];
const hasil = groupPerforma(links, clicks, orders);
const cari = (tab, key) => hasil[tab].find((r) => r.key === key);

test("jumlah tiap tab sama dengan total", () => {
  for (const tab of Object.keys(hasil)) {
    const jumlah = (k) => hasil[tab].reduce((s, r) => s + r[k], 0);
    assert.deepEqual([jumlah("clicks"), jumlah("orders"), jumlah("sales"), jumlah("commission")], [4, 5, 1100, 60], tab);
  }
});

test("tautan yang diklik tapi belum laku ikut tampil", () => {
  assert.deepEqual(cari("byLink", "AF-002"), { key: "AF-002", clicks: 1, orders: 0, sales: 0, commission: 0 });
});

test("klik kampanye dan sumber terisi", () => {
  assert.equal(cari("byCampaign", "Akhir tahun").clicks, 3);
  assert.equal(cari("bySource", "TikTok").clicks, 2);
  assert.equal(cari("bySource", "Tanpa sumber").clicks, 1);
});

test("pesanan tanpa tautan memakai produk yang dibeli", () => {
  assert.equal(cari("byLink", "Tanpa tautan").orders, 3);
  assert.equal(cari("byProduct", "Kandora").orders, 2);
  assert.equal(cari("byProduct", "Beberapa produk").sales, 300);
});

test("pesanan per produk: tautan, catatan admin, dan ukuran ganda", () => {
  const isi = (...ids) => ids.map((productId) => ({ productId }));
  const jumlah = countOrdersByProduct(new Map([["a", "thobe"]]), [
    { link_id: "a", breakdown: isi("koko") },
    { link_id: null, breakdown: isi("vest", "vest") },
    { link_id: null, breakdown: isi("vest", "thobe") },
    { link_id: null, breakdown: null },
  ]);
  assert.deepEqual(Object.fromEntries(jumlah), { thobe: 2, vest: 2 });
});
