/** Buat akun pelanggan dari nomor WhatsApp + tautan buat password. Server-only. */
import { randomBytes } from "node:crypto";
import { getSupabaseAdmin } from "./supabase-admin";
import { WA_DOMAIN, loginEmail, phoneDigits, pilihAkunTerbaik } from "./customer-id";
import { issueActivationToken } from "./password-reset";

export const ACTIVATION_DAYS = 7;
const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://www.samaqu.id";

/**
 * null = tidak dibuat: nomor tidak valid, atau nomor itu SUDAH punya akun (tidak pernah dobel).
 * Melempar error kalau database gagal; pemanggil wajib menangkap supaya alur utama tidak ikut gagal.
 */
export async function createWaAccount(name: string, whatsapp: string): Promise<{ userId: string; link: string } | null> {
  const digits = phoneDigits(whatsapp);
  if (!digits) return null;
  const admin = getSupabaseAdmin();

  // Nomor tersimpan dengan banyak format; cari lewat 6 angka terakhir lalu cocokkan setelah dinormalkan.
  const { data: mirip, error: findError } = await admin.from("customers").select("whatsapp").ilike("whatsapp", `%${digits.slice(-4)}%`);
  if (findError) throw new Error(findError.message);
  if ((mirip || []).some((c) => phoneDigits(c.whatsapp) === digits)) return null;

  const { data, error } = await admin.auth.admin.createUser({
    email: loginEmail(`0${digits}`),
    password: randomBytes(24).toString("base64url"),
    email_confirm: true,
  });
  if (error || !data.user) throw new Error(error?.message || "Akun tidak terbuat");

  const { error: insertError } = await admin.from("customers").insert({ id: data.user.id, name: name.trim() || "Pelanggan", whatsapp: `0${digits}` });
  if (insertError) {
    await admin.auth.admin.deleteUser(data.user.id).catch(() => undefined);
    throw new Error(insertError.message);
  }

  const token = await issueActivationToken(data.user.id, ACTIVATION_DAYS * 24 * 60 * 60 * 1000);
  return { userId: data.user.id, link: link(token) };
}

/** Akun pelanggan yang nomornya cocok (nomor tersimpan dengan banyak format). Banyak akun: yang paling "hidup". */
export async function findCustomerByWhatsapp(whatsapp: string): Promise<{ id: string } | null> {
  const digits = phoneDigits(whatsapp);
  if (!digits) return null;
  const admin = getSupabaseAdmin();
  const { data, error } = await admin.from("customers").select("id, whatsapp").ilike("whatsapp", `%${digits.slice(-4)}%`);
  if (error) throw new Error(error.message);
  const ids = (data || []).filter((c) => phoneDigits(c.whatsapp) === digits).map((c) => c.id as string);
  if (ids.length <= 1) return ids[0] ? { id: ids[0] } : null;

  const akun = [];
  for (const id of ids) {
    const { data: auth } = await admin.auth.admin.getUserById(id);
    if (auth.user) akun.push({ id, email: auth.user.email || "", lastSignInAt: auth.user.last_sign_in_at || null, createdAt: auth.user.created_at });
  }
  return { id: akun.length ? pilihAkunTerbaik(akun) : ids[0] };
}

export type PelangganCheckout = { id: string; isNew: boolean; activationLink: string | null };

/**
 * Pembeli tamu (checkout tanpa login): pakai akun yang nomornya sama, atau buat akun nomor baru.
 * null = nomor tidak valid. Melempar error kalau database gagal; pemanggil wajib menangkapnya
 * supaya pesanan yang sudah tersimpan tidak ikut gagal.
 */
export async function resolveGuestCustomer(name: string, whatsapp: string): Promise<PelangganCheckout | null> {
  if (!phoneDigits(whatsapp)) return null;
  const ada = await findCustomerByWhatsapp(whatsapp);
  if (ada) return { id: ada.id, isNew: false, activationLink: null };
  try {
    const baru = await createWaAccount(name, whatsapp);
    if (baru) return { id: baru.userId, isNew: true, activationLink: baru.link };
  } catch (error) {
    // Dua pesanan dengan nomor sama bersamaan: yang kalah balapan memakai akun yang baru dibuat.
    const lagi = await findCustomerByWhatsapp(whatsapp);
    if (lagi) return { id: lagi.id, isNew: false, activationLink: null };
    throw error;
  }
  const lagi = await findCustomerByWhatsapp(whatsapp);
  return lagi ? { id: lagi.id, isNew: false, activationLink: null } : null;
}

const link = (token: string) => `${SITE}/id/akun/aktivasi?t=${token}`;

/** Tautan buat password di dalam teks WA (mis. hasil `accountNote`); null = pembeli sudah punya password. */
export const tautanAktivasiDi = (teks: string): string | null => /https?:\/\/\S+\/akun\/aktivasi\?t=[\w-]+/.exec(teks)?.[0] ?? null;

/** Akun nomor WA yang password-nya BELUM pernah dibuat → tautan baru. Selain itu null. */
export async function activationLinkIfPending(whatsapp: string): Promise<string | null> {
  const digits = phoneDigits(whatsapp);
  if (!digits) return null;
  const admin = getSupabaseAdmin();
  const { data, error } = await admin.from("customers").select("id, whatsapp").ilike("whatsapp", `%${digits.slice(-4)}%`);
  if (error) throw new Error(error.message);
  const mine = (data || []).filter((c) => phoneDigits(c.whatsapp) === digits);
  // Nomor yang juga punya akun email dianggap sudah punya cara masuk.
  if (mine.length !== 1) return null;
  const { data: auth } = await admin.auth.admin.getUserById(mine[0].id);
  if (!auth.user?.email?.endsWith(`@${WA_DOMAIN}`) || auth.user.last_sign_in_at) return null;
  const { count, error: usedError } = await admin
    .from("password_reset_otp")
    .select("id", { count: "exact", head: true })
    .eq("user_id", mine[0].id)
    .not("used_at", "is", null);
  if (usedError) throw new Error(usedError.message);
  return count ? null : link(await issueActivationToken(mine[0].id, ACTIVATION_DAYS * 24 * 60 * 60 * 1000));
}

/**
 * Paragraf akun untuk WA "pesanan diproses": akun dibuat kalau belum ada. Tidak pernah melempar error
 * ("" bila nomor tidak valid atau gagal), supaya transaksi tidak ikut gagal.
 */
export async function accountNote(name: string, whatsapp: string): Promise<string> {
  if (!phoneDigits(whatsapp)) return "";
  try {
    const url = (await createWaAccount(name, whatsapp))?.link || (await activationLinkIfPending(whatsapp));
    return url
      ? `Akun SAMAQU sudah kami siapkan dengan nomor WhatsApp ini. Buat password di sini (berlaku ${ACTIVATION_DAYS} hari):\n${url}`
      : `Cek detail pesanan di akun kamu:\n${SITE}/id/akun/pesanan`;
  } catch (error) {
    console.error("[AKUN] gagal menyiapkan akun pelanggan:", error);
    return "";
  }
}
