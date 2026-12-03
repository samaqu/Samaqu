/** Buat akun pelanggan dari nomor WhatsApp + tautan buat password. Server-only. */
import { randomBytes } from "node:crypto";
import { getSupabaseAdmin } from "./supabase-admin";
import { loginEmail, phoneDigits } from "./customer-id";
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
  return { userId: data.user.id, link: `${SITE}/id/akun/aktivasi?t=${token}` };
}
