/** Jalankan: npx tsx scripts/test-bot-belum-dijawab.mts */
import assert from "node:assert/strict";
import { diLuarJamAdmin, pilihBelumDijawab, type PesanMenunggu } from "../src/lib/bot-belum-dijawab";
import { adminMessageWindows, DEFAULT_SCHEDULE } from "../src/lib/wa-bot-schedule";

const now = Date.parse("2026-12-24T00:40:00Z");
const p = (sender: string, menit: number, message: string | null = "halo"): PesanMenunggu => ({
  sender, sender_name: "Budi", message, created_at: new Date(now - menit * 60_000).toISOString(),
});
const kosong = new Set<string>();

assert.equal(pilihBelumDijawab([p("6281", 4)], [], kosong, now).length, 0, "belum 5 menit");
const dua = pilihBelumDijawab([p("6281", 6, "kedua"), p("6281", 8, "pertama"), p("6282", 12)], [], kosong, now);
assert.deepEqual(dua.map((r) => r.sender), ["6282", "6281"], "satu baris per customer, terlama dulu");
assert.equal(dua[1].message, "pertama");
assert.equal(pilihBelumDijawab([p("6281", 10)], [], new Set(["6281"]), now).length, 0, "sudah dipegang admin");
assert.equal(pilihBelumDijawab([p("6281", 10)], [p("6281", 3)], kosong, now).length, 0, "sudah dibalas");
assert.equal(pilihBelumDijawab([p("6281", 10)], [p("6281", 20)], kosong, now).length, 1, "balasan lama tidak menghapus pesan baru");
assert.equal(pilihBelumDijawab([p("6281", 10)], [p("6282", 3)], kosong, now).length, 1, "balasan ke orang lain");

// Sore 24 Des 16.45 WIB: pesan jam admin (08.10 WIB) masih mengantre, pesan 16.41 benar-benar belum dijawab.
const sore = Date.parse("2026-12-24T09:45:00Z");
const antre = ["2026-12-24T01:10:00+00:00", "2026-12-24T09:41:00+00:00"].map((created_at, i) => ({ ...p(`628${i}`, 0), created_at }));
assert.deepEqual(diLuarJamAdmin(antre, adminMessageWindows(sore, DEFAULT_SCHEDULE)).map((r) => r.sender), ["6281"]);
console.log("bot-belum-dijawab OK");
