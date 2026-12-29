/**
 * Akun pelanggan yang dibuat dari nomor WhatsApp (transaksi input admin) memakai alamat internal
 * `62<nomor>@wa.samaqu.id` di Supabase Auth. Pelanggan cukup mengetik nomornya; alamat itu tidak pernah ditampilkan
 * atau dikirimi email. Modul murni: dipakai browser dan server.
 */
export const WA_DOMAIN = "wa.samaqu.id";

/** "0815…", "+62 815-…" → "815…"; "" kalau bukan nomor seluler Indonesia. */
export function phoneDigits(value: string | null | undefined): string {
  const d = String(value ?? "").replace(/\D/g, "").replace(/^(62|0)/, "");
  return /^8\d{7,12}$/.test(d) ? d : "";
}

/**
 * Nomor pesanan diganti admin: halaman akun mencari pesanan tanpa `customer_id` lewat nomor, jadi pesanan dikunci dulu
 * ke akun nomor LAMA supaya tidak hilang dari dashboard customer. Gagal mencari akun tidak menggagalkan edit.
 */
export async function akunSaatNomorDiganti(
  customerId: string | null,
  lama: string,
  baru: string,
  cari: (whatsapp: string) => Promise<{ id: string } | null>,
): Promise<string | null> {
  if (customerId || !phoneDigits(lama) || phoneDigits(lama) === phoneDigits(baru)) return customerId;
  try {
    return (await cari(lama))?.id ?? null;
  } catch (error) {
    console.error("[AKUN] gagal mencari akun nomor lama:", error);
    return null;
  }
}

/** Isian "email atau nomor WhatsApp" → email login Supabase. */
export function loginEmail(identifier: string): string {
  const v = String(identifier || "").trim().toLowerCase();
  if (v.includes("@")) return v;
  const d = /^[+\d\s().-]+$/.test(v) ? phoneDigits(v) : "";
  return d ? `62${d}@${WA_DOMAIN}` : v;
}

/** Email untuk ditampilkan/disimpan: alamat internal dianggap tidak punya email. */
export const realEmail = (email: string | null | undefined): string => {
  const v = String(email ?? "");
  return v.toLowerCase().endsWith(`@${WA_DOMAIN}`) ? "" : v;
};

export type InfoAkun = { id: string; email: string; lastSignInAt: string | null; createdAt: string };

/**
 * Satu nomor WhatsApp bisa dipakai beberapa akun (mis. akun email + akun nomor). Pilih yang
 * paling "hidup": pernah login dan berbasis email dulu, lalu pernah login, lalu akun email,
 * dan kalau seri, yang paling lama dibuat. Murni, supaya bisa diuji tanpa database.
 */
export function pilihAkunTerbaik(akun: InfoAkun[]): string {
  const skor = (a: InfoAkun) => (a.lastSignInAt ? 2 : 0) + (realEmail(a.email) ? 1 : 0);
  return [...akun].sort((x, y) => skor(y) - skor(x) || (x.createdAt < y.createdAt ? -1 : 1))[0].id;
}
