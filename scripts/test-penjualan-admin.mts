/** Jalankan: npx tsx scripts/test-penjualan-admin.mts */
import assert from "node:assert/strict";
import { growth, hitungClosing, previousMonth, type LeadBulan } from "../src/lib/ai-closing-lead";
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
console.log("OK");
