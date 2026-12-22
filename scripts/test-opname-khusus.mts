// Jalankan: npx tsx scripts/test-opname-khusus.mts
import assert from "node:assert/strict";
import { buildOpnameLines, isOptionalLine } from "../src/lib/stock-opname";

const lines = buildOpnameLines(
  [{ id: "induk", name: "A" }, { id: "ikut", name: "A" }],
  [
    { product_id: "induk", size: "S", stock: 2 },
    { product_id: "ikut", size: "S", base_product_id: "induk", series_stock: 0 },
    { product_id: "ikut", size: "M", base_product_id: "induk", series_stock: 3 },
  ],
);
const cari = (p: string, s: string) => lines.find((l) => l.product_id === p && l.size === s)!;
// Baris ikut stok = baris hitung khusus, walau stok khususnya 0 (opsional).
assert.equal(cari("ikut", "S").is_derived, false);
assert.equal(cari("ikut", "S").is_series, true);
assert.equal(cari("ikut", "S").system_stock, 0);
assert.equal(isOptionalLine(cari("ikut", "S")), true);
assert.equal(cari("ikut", "M").system_stock, 3);
assert.equal(isOptionalLine(cari("ikut", "M")), false);
assert.equal(cari("induk", "S").system_stock, 2);
assert.equal(isOptionalLine(cari("induk", "S")), false);
console.log("lulus");
