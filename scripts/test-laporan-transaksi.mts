// npx tsx scripts/test-laporan-transaksi.mts
import assert from "node:assert/strict";
import { buildTransaksiReportPdf, perHari, summarizeTransaksi, type TxOrder } from "../src/lib/transaksi-report-pdf";

const item = { product_name: "Thobe Navy", series: "Imalah", kain: "B-01", size: "M", quantity: 2 };
const orders: TxOrder[] = [
  { date_wib: "2026-12-01", status: "selesai", total: 727000, shipping_cost: 9000, items: [item], customer_name: "A", source_label: "WhatsApp" },
  // PO baru DP: omset = DP - ongkir
  { date_wib: "2026-12-03", status: "diproses", total: 368000, shipping_cost: 9000, is_preorder: true, preorder_dp_amount: 184000, balance_due: 184000, preorder_waiting: true, items: [{ ...item, quantity: 1 }], customer_name: "B" },
  { date_wib: "2026-12-03", status: "dibatalkan", total: 500000, items: [item] },
  { date_wib: "2026-12-04", status: "pending", total: 100000, items: [item] },
];
const s = summarizeTransaksi("2026-12", orders);
const hari = perHari("2026-12", orders, 31);
const sum = (f: (h: (typeof hari)[number]) => number) => hari.reduce((n, h) => n + f(h), 0);
assert.equal(s.revenue, 718000 + 175000);
assert.deepEqual([sum((h) => h.omset), sum((h) => h.transaksi), sum((h) => h.pcs), sum((h) => h.batal)], [s.revenue, s.sold, s.pcs, s.cancelled], "per hari = ringkasan");
assert.equal(hari[0].hari, "Sel");
// Bulan kosong dan bulan yang hanya berisi pesanan batal tidak boleh gagal.
for (const list of [orders, [], [orders[2]]]) assert.ok((await buildTransaksiReportPdf({ month: "2026-12", orders: list })).pageCount >= 1);
console.log("OK laporan transaksi");
