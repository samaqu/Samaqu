// npx tsx scripts/test-wa-gagal.mts (fetch tiruan, tidak mengirim WA)
import assert from "node:assert/strict";
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "http://localhost";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "x";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||= "x";
const { kirimDenganUlang } = await import("../src/lib/fonnte");
const { teksWaPembeli } = await import("../src/lib/wa-status");
console.error = () => {}; const log = console.log; console.log = () => {};

const jawab = (body: unknown, status = 200) => () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
const lempar = (e: Error) => () => { throw e; };
const putus = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
const reset = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
async function uji(...urutan: (() => Response)[]) {
  let n = 0; let alasan = "";
  globalThis.fetch = (async () => urutan[Math.min(n++, urutan.length - 1)]()) as typeof fetch;
  const ok = await kirimDenganUlang("t", "628", "halo", { onGagal: (a) => { alasan = a; } }, 0);
  return [ok, n, alasan];
}
const ok = jawab({ status: true });
const tolak = jawab({ status: false, reason: "disconnected device" });
assert.deepEqual(await uji(ok), [true, 1, ""]);
assert.deepEqual(await uji(tolak, ok), [true, 2, ""], "ditolak lalu berhasil");
assert.deepEqual(await uji(lempar(putus()), ok), [true, 2, ""], "tidak terhubung lalu berhasil");
assert.deepEqual(await uji(tolak), [false, 2, "ditolak:disconnected device"], "maksimal satu kali ulang");
// Mungkin sudah terkirim: JANGAN diulang.
assert.deepEqual(await uji(lempar(new DOMException("timeout", "TimeoutError")), ok), [false, 1, "telat"]);
assert.deepEqual(await uji(lempar(reset()), ok), [false, 1, "telat"]);
assert.deepEqual(await uji(jawab("Bad gateway", 502), ok), [false, 1, "telat"]);

assert.equal(teksWaPembeli("sent"), "Terkirim");
assert.equal(teksWaPembeli("failed"), "Gagal terkirim", "pesanan lama");
assert.match(teksWaPembeli("failed:telat"), /cek dulu chat customer/);
assert.match(teksWaPembeli("failed:ditolak:disconnected device"), /Ditolak Fonnte: disconnected device$/);
log("OK wa gagal");
