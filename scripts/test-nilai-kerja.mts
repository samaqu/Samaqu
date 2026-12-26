/** Jalankan: npx tsx scripts/test-nilai-kerja.mts */
import assert from "node:assert/strict";
import { hitungBonus, nilaiHari, periksaNilai, persenBonus, rataNilai, type CatatanNilai } from "../src/lib/nilai-kerja";

const c = (aturan: string, tingkat: CatatanNilai["tingkat"]): CatatanNilai => ({ aturan, tingkat, judul: "x", kejadian: "", arahan: "" });
const hari = (...catatan: CatatanNilai[]) => ({ tanggal: "2026-12-17", catatan, bagus: "" });

assert.equal(nilaiHari([]), 100);
assert.equal(nilaiHari([c("catatan", "ringan")]), 90);
assert.equal(nilaiHari([c("tugas", "ringan"), c("tugas", "sedang")]), 85);
assert.equal(nilaiHari([c("", "info")]), 100);
// Tujuh hari: 90, 100 x5, 85 = 96,4.
const des = [hari(c("catatan", "ringan")), hari(), hari(), hari(), hari(), hari(), hari(c("tugas", "ringan"), c("tugas", "sedang"))];
assert.equal(rataNilai(des), 96.4);
assert.equal(rataNilai([]), null);
assert.deepEqual([90, 89.9, 80, 79.9, 70, 69.9].map(persenBonus), [100, 85, 85, 70, 70, 0]);
assert.equal(hitungBonus(30_000_000, 96.4), 300_000);
assert.equal(hitungBonus(30_000_000, 85), 255_000);
assert.equal(hitungBonus(30_000_000, null), 300_000);
assert.equal(hitungBonus(30_000_000, 60), 0);

const isi = { tanggal: "2026-12-24", bagus: " ok ", catatan: [c("tugas", "sedang")] };
const baik = periksaNilai(isi, "2026-12-26");
assert.ok(baik.ok && baik.value.bagus === "ok");
for (const salah of [
  null,
  { ...isi, tanggal: "2026-12-27" },
  { ...isi, tanggal: "2026-02-30" },
  { ...isi, catatan: "x" },
  { ...isi, catatan: [null] },
  { ...isi, catatan: [c("ngawur", "ringan")] },
  { ...isi, catatan: [{ ...c("tugas", "ringan"), tingkat: "berat" }] },
  { ...isi, catatan: [{ ...c("tugas", "ringan"), judul: " " }] },
]) assert.equal(periksaNilai(salah, "2026-12-26").ok, false);
console.log("OK");
