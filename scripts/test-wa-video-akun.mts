/** Bubble kedua sesudah WA lunas. Semua jaringan dipalsukan. Jalankan: npx tsx scripts/test-wa-video-akun.mts */
import assert from "node:assert/strict";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://uji.supabase.test";
process.env.SUPABASE_SERVICE_ROLE_KEY = "uji";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "uji";
process.env.OTP_SECRET = "rahasia-uji-rahasia-uji-rahasia-uji";

let sudahMasuk = false;
let preorder = false;
let akunRusak = false;
let fonnteGagal = false;
let kirim: URLSearchParams[] = [];
const json = (isi: unknown, status = 200, header: Record<string, string> = {}) => new Response(JSON.stringify(isi), { status, headers: { "Content-Type": "application/json", ...header } });

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  const method = init?.method || "GET";
  if (url.startsWith("https://api.fonnte.com/")) {
    kirim.push(new URLSearchParams(String(init?.body)));
    return json({ status: !fonnteGagal });
  }
  assert.ok(url.startsWith("https://uji.supabase.test/"), `jaringan asli dipanggil: ${url}`);
  if (url.includes("/fonnte_settings")) return json({ id: 1, enabled: true, customer_token: "uji" });
  if (url.includes("/orders")) return json({ is_preorder: preorder, preorder_estimate: "21 hari", order_items: [] });
  if (url.includes("/customers")) return akunRusak ? json({ message: "rusak" }, 500) : json([{ id: "00000000-0000-4000-8000-000000000001", whatsapp: "081234567890" }]);
  if (url.includes("/auth/v1/admin/users/")) return json({ id: "00000000-0000-4000-8000-000000000001", email: `081234567890@${WA_DOMAIN}`, last_sign_in_at: sudahMasuk ? "2026-12-01T00:00:00Z" : null });
  if (url.includes("/password_reset_otp")) return method === "HEAD" ? new Response(null, { headers: { "content-range": "*/0" } }) : json(null, 201);
  return json([]);
}) as typeof fetch;

const { WA_DOMAIN } = await import("../src/lib/customer-id");
const { kabariPembayaranDiterima } = await import("../src/lib/order-paid-notify");
const { getSupabaseAdmin } = await import("../src/lib/supabase-admin");
const jalan = async () => {
  kirim = [];
  return kabariPembayaranDiterima(getSupabaseAdmin(), "o1", { orderNumber: "SMQ-1", customerName: "Bilal", customerWhatsapp: "081234567890", total: 488000 });
};

assert.equal(await jalan(), true);
assert.equal(kirim.length, 2, "belum buat password: teks lalu video");
assert.equal(kirim[0].get("url"), null);
assert.match(kirim[0].get("message")!, /SMQ-1/);
assert.match(kirim[1].get("message")!, /^Ini cara pantau pesanannya/);
assert.match(kirim[1].get("url")!, /\/video\/habis-order\.mp4$/);
assert.match(kirim[1].get("message")!, /\/id\/akun\/aktivasi\?t=\S{20,}/);

sudahMasuk = true;
assert.equal(await jalan(), true);
assert.equal(kirim.length, 1, "sudah pernah masuk: tanpa video");

sudahMasuk = false;
akunRusak = true;
assert.equal(await jalan(), true, "cek akun gagal: WA lunas tetap terkirim");
assert.equal(kirim.length, 1);

akunRusak = false;
fonnteGagal = true;
assert.equal(await jalan(), false);
assert.equal(kirim.length, 2, "WA lunas ditolak: teks yang sama dicoba sekali lagi");
assert.ok(kirim.every((k) => !k.get("url")), "WA lunas gagal: video tidak dikirim");

fonnteGagal = false;
preorder = true;
assert.equal(await jalan(), true);
assert.equal(kirim.length, 2, "Pre-Order: teks lalu video");
assert.match(kirim[0].get("message")!, /pre-order/i);
assert.match(kirim[1].get("message")!, /^Ini cara pantau pre-ordernya/);

const { accountNote, tautanAktivasiDi } = await import("../src/lib/customer-activation");
const catatan = await accountNote("Bilal", "081234567890");
assert.match(tautanAktivasiDi(catatan)!, /\/id\/akun\/aktivasi\?t=\S{20,}$/, "input admin: link diambil dari catatan akun");
sudahMasuk = true;
assert.equal(tautanAktivasiDi(await accountNote("Bilal", "081234567890")), null, "sudah punya password: tanpa video");
assert.equal(tautanAktivasiDi(""), null);
console.log("OK");
