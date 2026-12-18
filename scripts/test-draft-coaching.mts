/**
 * Uji ringkasan coaching draf follow-up. Jalankan: npx tsx scripts/test-draft-coaching.mts
 */
import assert from "node:assert/strict";
import { NOTE_DRAF_APA_ADANYA as AA, NOTE_DRAF_DIEDIT as ED, bandingkanDraf, buildCoaching, type DraftAct } from "../src/lib/draft-coaching";

const a = (lead_id: string, actor: string, action: string, created_at: string, extra: Partial<DraftAct> = {}): DraftAct =>
  ({ lead_id, actor, action, note: null, outcome: null, created_at, ...extra });

assert.equal(bandingkanDraf("Halo Ka,  masih berminat?", "halo ka, masih berminat?"), "apa_adanya");
assert.equal(bandingkanDraf("Halo Ka, kerah apa?", "Halo Ka, masih berminat?"), "diedit");

const drafts = [
  a("L1", "ana@x", "draft_ai", "2026-11-30T01:00:00Z"),
  a("L1", "ana@x", "draft_ai", "2026-11-30T02:00:00Z"), // buat ulang: tetap 1 pasangan
  a("L2", "ana@x", "draft_ai", "2026-11-30T01:00:00Z"),
  a("L3", "ana@x", "draft_ai", "2026-11-30T01:00:00Z"),
  a("L4", "ana@x", "draft_ai", "2026-11-30T01:00:00Z"),
  a("L5", "budi@x", "draft_ai", "2026-11-30T01:00:00Z"),
];
const acts = [
  a("L1", "ana@x", "open_wa", "2026-11-30T03:00:00Z", { note: AA }),
  a("L1", "sistem", "result", "2026-11-30T05:00:00Z", { outcome: "replied" }),
  a("L2", "ana@x", "open_wa", "2026-11-30T03:00:00Z", { note: ED }),
  a("L2", "ana@x", "result", "2026-11-30T06:00:00Z", { outcome: "buy" }),
  a("L3", "ana@x", "draft_copy", "2026-11-30T03:00:00Z"),
  a("L4", "ana@x", "open_wa", "2026-11-30T03:00:00Z", { note: "Membuka WhatsApp untuk follow-up" }), // tanpa draf: bukan pemakaian draf
  a("L5", "budi@x", "open_wa", "2026-11-30T00:30:00Z", { note: AA }), // SEBELUM draf: tidak dihitung
];
const rows = buildCoaching(drafts, acts, new Map([["L4", "closing"]]), (x) => x.split("@")[0]);
const ana = rows.find((r) => r.actor === "ana@x")!;
const budi = rows.find((r) => r.actor === "budi@x")!;

assert.deepEqual(
  { ...ana, actor: "", name: "" },
  { actor: "", name: "", draf: 4, apaAdanya: 1, diedit: 1, disalin: 1, tidakDipakai: 1, membalas: 2, closing: 2 },
);
assert.equal(ana.name, "ana");
assert.equal(budi.draf, 1);
assert.equal(budi.tidakDipakai, 1);
assert.equal(rows[0].actor, "ana@x");
console.log("draft-coaching: semua lulus");

// Draf yang disimpan admin dan beda dari draf AI dihitung diedit (walau tidak lewat Chat WA); yang sama persis tidak.
{
  const d2 = [
    { ...a("M1", "cici@x", "draft_ai", "2026-12-18T01:00:00Z"), note: "Halo Ka, masih berminat?" },
    { ...a("M2", "cici@x", "draft_ai", "2026-12-18T01:00:00Z"), note: "Halo Ka, ada yang bisa dibantu?" },
    { ...a("M3", "cici@x", "draft_ai", "2026-12-18T01:00:00Z"), note: "Halo Ka, lanjut?" },
  ];
  const a2 = [
    { ...a("M1", "cici@x", "draft_saved", "2026-12-18T02:00:00Z"), note: "Halo Ka, kerahnya mau yang mana?" }, // beda: diedit
    { ...a("M2", "cici@x", "draft_saved", "2026-12-18T02:00:00Z"), note: "halo ka,  ada yang bisa dibantu?" }, // sama (spasi/huruf): bukan diedit
    { ...a("M3", "cici@x", "draft_saved", "2026-12-18T00:30:00Z"), note: "Sebelum draf dibuat" }, // sebelum draf: diabaikan
  ];
  const r2 = buildCoaching(d2, a2, new Map(), (x) => x)[0];
  assert.equal(r2.draf, 3);
  assert.equal(r2.diedit, 1);
  assert.equal(r2.tidakDipakai, 2);
}
console.log("OK uji coaching termasuk draf tersimpan");
