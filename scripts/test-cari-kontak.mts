// Jalankan: npx tsx scripts/test-cari-kontak.mts
import assert from "node:assert/strict";
import { kunciCariKontak, ringkasLeadDitemukan } from "../src/lib/ops-followup";

const tersimpan = "081200034567";
for (const q of ["081200034567", "6281200034567", "+62 812-0003-4567", "+62 812", "0812", "4567", "0003", " 0812 0003 4567 "]) {
  const k = kunciCariKontak(q);
  assert.ok(k && tersimpan.includes(k), `${q} -> ${k}`);
}
assert.equal(kunciCariKontak("@Toko_Budi"), "toko_budi");
assert.ok(!tersimpan.includes(kunciCariKontak("081200034568")));
assert.equal(kunciCariKontak("---"), "");
console.log("ok");

// Semua keadaan lead punya keterangan yang jelas saat dicari.
const now = new Date("2026-12-29T05:00:00Z");
const r = (l: object) => ringkasLeadDitemukan({ status: "belum_closing", followup_status: "dijadwalkan", ...l }, now);
const tutup = r({ pic: "Agent", followup_status: "lost", outcome: "not_interested", lost_reason: "Harga tidak sesuai" });
assert.deepEqual([tutup.status, tutup.alasan, tutup.jalur, tutup.aktif], ["Tidak berminat", "Harga tidak sesuai", "Agent", false]);
assert.equal(r({ status: "closing", followup_status: "selesai", outcome: "buy" }).status, "Sudah membeli");
assert.equal(r({ status: "closing", do_not_contact: true }).status, "Minta tidak dihubungi lagi");
assert.equal(r({ status: "batal", followup_status: "lost", lost_reason: "Alasan lainnya" }).status, "Pesanan batal");
assert.equal(r({ followup_status: "lost" }).status, "Follow-up sudah ditutup");
assert.equal(r({ next_followup_at: "2026-12-28T03:00:00Z" }).status, "Masih aktif, lewat jadwal");
assert.equal(r({ next_followup_at: "2026-12-29T03:00:00Z" }).status, "Masih aktif, jadwal hari ini");
assert.equal(r({ next_followup_at: null }).status, "Masih aktif, belum dijadwalkan");
console.log("ok keterangan");
