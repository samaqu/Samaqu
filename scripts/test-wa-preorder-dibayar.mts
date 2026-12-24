/** Jalankan: npx tsx scripts/test-wa-preorder-dibayar.mts */
import assert from "node:assert/strict";
import { buildOrderPaidMessage, buildPreorderPaidMessage, katalogNotifikasi, templateBawaanNotifikasi } from "../src/lib/fonnte";

const dasar = { orderNumber: "SMQ-1", customerName: "Megawati", customerWhatsapp: "0812", total: 359000 };
const po = buildPreorderPaidMessage({ ...dasar, items: [{ name: "Thobe Latte", series: "Nahawand", size: "XXL", quantity: 1, price: 359000 }], estimate: "21 hari" });
console.log(po);
assert.match(po, /Pembayaran pre-order Ka Megawati/);
assert.match(po, /21 hari sejak pembayaran/);
assert.match(po, /Thobe Nahawand Series Latte size XXL x1/);
assert.doesNotMatch(buildOrderPaidMessage(dasar), /pre-order/i, "pesan pesanan biasa tidak berubah");
const template = templateBawaanNotifikasi();
for (const { key } of katalogNotifikasi()) if (key.startsWith("pre-order") || key === "pembayaran-diterima") assert.ok(template[key], key);
for (const p of ["{nama}", "{nomor}", "{daftar_produk}", "{total}", "{estimasi}"]) assert.ok(template["pre-order-dibayar"].includes(p), p);
console.log("\nwa-preorder-dibayar OK");
