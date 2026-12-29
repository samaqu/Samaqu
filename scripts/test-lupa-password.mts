/** Lupa password: nomor/email dicari ke akun yang benar, kode ke nomor yang tepat. Jalankan: npx tsx scripts/test-lupa-password.mts */
import assert from "node:assert/strict";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://uji.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY = "uji";
process.env.OTP_SECRET = "rahasia-uji";
process.env.FONNTE_TOKEN = "uji";

const akun = [
  { id: "11111111-1111-4111-8111-111111111111", email: "628111111111@wa.samaqu.id", whatsapp: "082222222222" }, // nomor profil sudah diganti
  { id: "22222222-2222-4222-8222-222222222222", email: "budi@contoh.com", whatsapp: "+62 833-3333-3333" }, // daftar pakai email
];
let terkirim: { target: string; kode: string }[] = [];
let baris: Record<string, unknown>[] = [];
const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "Content-Type": "application/json", "content-range": "0-0/0" } });

// Semua jaringan dipalsukan: tidak ada WA atau database sungguhan yang tersentuh.
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = input instanceof Request ? input : null;
  const url = new URL(req ? req.url : String(input));
  const method = init?.method || req?.method || "GET";
  const body = init?.body ? String(init.body) : "";
  if (url.host.includes("fonnte")) {
    const p = new URLSearchParams(body);
    terkirim.push({ target: p.get("target") || "", kode: /(\d{6})/.exec(p.get("message") || "")?.[1] || "" });
    return json({ status: true });
  }
  if (url.pathname.endsWith("/rpc/customer_id_by_email")) return json(akun.find((a) => a.email === JSON.parse(body).p_email)?.id ?? null);
  if (url.pathname.includes("/auth/v1/admin/users/")) return json(akun.find((a) => url.pathname.endsWith(a.id)));
  if (url.pathname.endsWith("/customers")) {
    const id = url.searchParams.get("id")?.replace("eq.", "");
    return json(akun.filter((a) => !id || a.id === id).map(({ id, whatsapp }) => ({ id, whatsapp })));
  }
  if (url.pathname.endsWith("/password_reset_otp")) {
    if (method === "HEAD") return json(null);
    if (method === "POST") baris = [{ id: "o1", attempts: 0, ...JSON.parse(body) }];
    if (method === "PATCH" && baris[0] && url.searchParams.get("id")) Object.assign(baris[0], JSON.parse(body));
    if (method === "GET") return json(url.searchParams.get("select") === "created_at" ? [] : baris);
    return json([]);
  }
  return json([]);
}) as typeof fetch;

const { requestPasswordResetOtp, verifyPasswordResetOtp, resetCustomerPassword } = await import("../src/lib/password-reset");

for (const [ketik, target, login] of [
  ["08111111111", "628111111111", "08111111111"], // nomor untuk masuk: ke nomor yang diketik, bukan nomor profil
  ["0822-2222-2222", "6282222222222", "08111111111"], // nomor profil yang baru
  ["+6283333333333", "6283333333333", "budi@contoh.com"], // akun email lewat nomor WA-nya
  ["Budi@contoh.com", "6283333333333", "budi@contoh.com"], // email: ke nomor di profil
]) {
  terkirim = [];
  await requestPasswordResetOtp(ketik, "");
  assert.deepEqual(terkirim.map((t) => t.target), [target], ketik);
  const cek = await verifyPasswordResetOtp(ketik, terkirim[0].kode);
  assert.ok(cek.ok, `kode ${ketik}`);
  assert.deepEqual(await resetCustomerPassword(cek.ok ? cek.resetToken : "", "rahasia1"), { ok: true, login }, ketik);
}

terkirim = [];
for (const asing of ["089999999999", "tidak@ada.com"]) assert.deepEqual(await requestPasswordResetOtp(asing, ""), { ok: true });
assert.equal(terkirim.length, 0, "tidak terdaftar: tidak ada WA, jawaban tetap sama");
console.log("OK lupa-password");
