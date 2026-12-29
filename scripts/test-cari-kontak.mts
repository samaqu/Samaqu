// Jalankan: npx tsx scripts/test-cari-kontak.mts
import assert from "node:assert/strict";
import { kunciCariKontak } from "../src/lib/ops-followup";

const tersimpan = "081200034567";
for (const q of ["081200034567", "6281200034567", "+62 812-0003-4567", "+62 812", "0812", "4567", "0003", " 0812 0003 4567 "]) {
  const k = kunciCariKontak(q);
  assert.ok(k && tersimpan.includes(k), `${q} -> ${k}`);
}
assert.equal(kunciCariKontak("@Toko_Budi"), "toko_budi");
assert.ok(!tersimpan.includes(kunciCariKontak("081200034568")));
assert.equal(kunciCariKontak("---"), "");
console.log("ok");
