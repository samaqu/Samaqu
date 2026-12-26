/** Jalankan: npx tsx scripts/test-penjualan-admin.mts */
import assert from "node:assert/strict";
import { growth, hitungClosing, previousMonth, type LeadBulan } from "../src/lib/ai-closing-lead";
import { aggregateBestSellers, allocateOrderDiscounts, type BestSellerItem } from "../src/lib/best-sellers";
import { isOwnLead } from "../src/lib/lead-guard";

const lead = (pic: string | null, status: string, nominal: number | null, order_number: string | null = null): LeadBulan => ({ pic, status, nominal, order_number });
const rows = [
  lead("Lea", "closing", 500000, "A-1"),
  lead("lea virani", "closing", 300000, "A-1"),
  lead("Lea", "closing", null),
  lead("Lea", "belum_closing", 999999),
  lead("Agent", "closing", 100000, "B-1"),
  lead(null, "closing", 50000),
  lead("Surya", "closing", 200000, "C-1"),
];
const lea = (pic: string | null) => isOwnLead({ name: "Lea Virani", email: "lea@contoh.test", role: "admin" }, pic);
assert.deepEqual(hitungClosing(rows, lea), { count: 3, nominal: 800000, orderNumbers: ["A-1"] });
assert.deepEqual(hitungClosing([], lea), { count: 0, nominal: 0, orderNumbers: [] });
assert.equal(previousMonth("2027-01"), "2026-12");
assert.equal(growth(150, 100), 50);
assert.equal(growth(5, 0), null);

// Cover dan jasa potong ikut: total omzet harus sama dengan nominal pesanan (harga barang dikurangi diskon).
const katalog = [
  { id: "t1", name: "Thobe Hitam", category: "Thobe" },
  { id: "cover-hanger", name: "Cover Hanger", category: "Cover & Hanger" },
  { id: "jasa-potong-panjang", name: "Jasa Potong Panjang", category: "Jasa" },
];
const barang: BestSellerItem[] = [
  { order_id: "o1", product_id: "t1", product_name: "Thobe Hitam", size: "M", quantity: 2, price: 374000 },
  { order_id: "o1", product_id: "cover-hanger", product_name: "Cover & Hanger", color: "Cover Thobe + Hanger", quantity: 2, price: 35000 },
  { order_id: "o1", product_id: "jasa-potong-panjang", product_name: "Jasa Potong Panjang", quantity: 1, price: 35000 },
];
allocateOrderDiscounts(barang, new Map([["o1", 35000]]));
const lengkap = aggregateBestSellers(barang, katalog, true).series;
assert.equal(lengkap.totals.revenue, 748000 + 70000 + 35000 - 35000);
assert.deepEqual(lengkap.rows.map((r) => r.name).sort(), ["Cover Hanger", "Jasa Potong Panjang", "Thobe Hitam"]);
const biasa = aggregateBestSellers(barang, katalog);
assert.deepEqual(biasa.series.rows.map((r) => r.name), ["Thobe Hitam"]);
assert.equal(biasa.cover.units, 2);
assert.equal(biasa.layanan.units, 1);
console.log("OK");
