/**
 * Reset password customer lewat OTP WhatsApp (Fonnte). Server-only.
 *
 * Alur tiga langkah:
 *   1. `requestPasswordResetOtp` — cari akun dari email, buat 6 digit, simpan hash, kirim WA.
 *   2. `verifyPasswordResetOtp`  — cocokkan kode, terbitkan token reset sekali pakai.
 *   3. `resetCustomerPassword`   — set password baru lewat Supabase Admin API.
 *
 * Prinsip keamanan:
 * - Isian boleh email atau nomor WhatsApp. Nomor dicari sebagai identitas masuk dulu, lalu sebagai nomor di profil
 *   (akun email, atau pelanggan yang mengganti nomor profilnya). Kode dikirim ke nomor yang diketik.
 * - OTP disimpan sebagai HMAC, bukan teks polos; TTL 5 menit; maksimal 5 percobaan.
 * - Token reset berlaku 10 menit, sekali pakai, disimpan sebagai hash.
 * - Respons ke pemanggil tetap generik saat email tidak ditemukan (anti-enumerasi).
 * - Rate limit per akun (5/jam, jeda 60 detik) dan per IP (10/jam).
 */

import { randomBytes } from "node:crypto";
import { getSupabaseAdmin } from "./supabase-admin";
import { findCustomerByWhatsapp } from "./customer-activation";
import { loginEmail, phoneDigits, realEmail } from "./customer-id";
import { normalizeWhatsappTarget, notifyCustomerPasswordResetOtp } from "./fonnte";
import {
  OTP_MAX_ATTEMPTS,
  otpExpiryIso,
  otpGenerateCode,
  otpHmac,
  otpHmacMatches,
  otpNormalizeCode,
} from "./otp-core";

export const PASSWORD_MIN_LENGTH = 6;

const RESET_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_REQUESTS_PER_HOUR = 5;
const MAX_REQUESTS_PER_IP_HOUR = 10;

/** Tabel/fungsi migrasi belum dijalankan di Supabase. */
export class PasswordResetNotReadyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PasswordResetNotReadyError";
  }
}

export interface RequestOtpResult {
  ok: true;
}

export type VerifyOtpResult =
  | { ok: true; resetToken: string }
  | { ok: false; error: string; expired?: boolean; attemptsLeft?: number };

/** `login` = isian yang dipakai untuk masuk (email, atau nomor 08…), bisa berbeda dari yang diketik saat lupa password. */
export type ResetPasswordResult = { ok: true; login: string } | { ok: false; error: string };

function hashValue(value: string): string {
  return otpHmac(value);
}

/** Token sekali pakai untuk akun baru: dipakai langsung di langkah 3 (set password). Hash-nya saja yang disimpan. */
export async function issueActivationToken(userId: string, ttlMs: number): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const { error } = await getSupabaseAdmin().from("password_reset_otp").insert({
    user_id: userId,
    code_hash: hashValue(randomBytes(32).toString("hex")), // tidak ada kode OTP untuk jalur ini
    expires_at: new Date().toISOString(),
    consumed_at: new Date().toISOString(),
    reset_token_hash: hashValue(token),
    reset_token_expires_at: new Date(Date.now() + ttlMs).toISOString(),
  });
  if (error) throw new Error(error.message);
  return token;
}

/** IP disimpan sebagai hash supaya tidak menyimpan alamat mentah pelanggan. */
function hashIp(ip: string): string {
  const value = String(ip || "").trim();
  return value ? hashValue(`ip:${value}`) : "";
}

/** IP pemanggil dari header proxy (Vercel mengisi `x-forwarded-for`). */
export function requestIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for") || "";
  return forwarded.split(",")[0].trim() || headers.get("x-real-ip") || "";
}

/** Deteksi tabel/fungsi yang belum dibuat (migrasi belum dijalankan). */
function isMissingSetup(error: unknown): boolean {
  const e = error as { code?: string; message?: string } | null;
  const code = e?.code || "";
  const message = e?.message || "";
  return (
    code === "PGRST205" ||
    code === "PGRST202" ||
    code === "42P01" ||
    code === "42883" ||
    /could not find the (table|function)/i.test(message)
  );
}

async function userIdByEmail(email: string): Promise<string | null> {
  const { data, error } = await getSupabaseAdmin().rpc("customer_id_by_email", {
    p_email: email,
  });

  if (error) {
    if (isMissingSetup(error)) throw new PasswordResetNotReadyError(error.message);
    console.error("[RESET-OTP] Lookup email gagal:", error.message);
    return null;
  }

  return typeof data === "string" && data ? data : null;
}

/** Akun dari isian "email atau nomor WhatsApp"; `phone` = nomor yang diketik ("" kalau yang diketik email). */
async function findAccount(raw: string): Promise<{ userId: string; phone: string } | null> {
  const email = loginEmail(raw);
  const phone = raw.includes("@") ? "" : phoneDigits(raw);
  const userId = (await userIdByEmail(email)) || (phone ? (await findCustomerByWhatsapp(phone))?.id : null);
  return userId ? { userId, phone } : null;
}

async function countRequests(sinceIso: string, userId?: string, ipHash?: string): Promise<number> {
  const admin = getSupabaseAdmin();
  let query = admin
    .from("password_reset_otp")
    .select("id", { count: "exact", head: true })
    .gte("created_at", sinceIso);

  if (userId) query = query.eq("user_id", userId);
  if (ipHash) query = query.eq("requested_ip", ipHash);

  const { count } = await query;
  return count ?? 0;
}

export async function requestPasswordResetOtp(
  rawEmail: string,
  ip: string
): Promise<RequestOtpResult> {
  const akun = await findAccount(rawEmail);
  // Tidak terdaftar (atau bukan akun customer): respons tetap sama.
  if (!akun) return { ok: true };
  const { userId, phone } = akun;

  const admin = getSupabaseAdmin();

  const { data: customer, error: customerError } = await admin
    .from("customers")
    .select("whatsapp")
    .eq("id", userId)
    .maybeSingle();

  if (customerError) {
    if (isMissingSetup(customerError)) throw new PasswordResetNotReadyError(customerError.message);
    console.error("[RESET-OTP] Gagal membaca customer:", customerError.message);
    return { ok: true };
  }

  const target = customer ? normalizeWhatsappTarget(phone || String(customer.whatsapp ?? "")) : "";
  // Tidak ada nomor WhatsApp: jangan kirim apa pun, respons tetap generik.
  if (!target) {
    console.warn("[RESET-OTP] Customer tanpa nomor WhatsApp:", userId);
    return { ok: true };
  }

  const now = Date.now();
  const oneHourAgo = new Date(now - 60 * 60 * 1000).toISOString();
  const ipHash = hashIp(ip);

  const { data: latest } = await admin
    .from("password_reset_otp")
    .select("created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  // Jeda kirim ulang: permintaan berikutnya diabaikan tanpa membocorkan status akun.
  if (latest?.created_at && now - new Date(latest.created_at as string).getTime() < RESEND_COOLDOWN_MS) {
    return { ok: true };
  }

  if ((await countRequests(oneHourAgo, userId)) >= MAX_REQUESTS_PER_HOUR) return { ok: true };
  if (ipHash && (await countRequests(oneHourAgo, undefined, ipHash)) >= MAX_REQUESTS_PER_IP_HOUR) {
    return { ok: true };
  }

  // Hanya kode terbaru yang boleh dipakai.
  await admin
    .from("password_reset_otp")
    .update({ consumed_at: new Date().toISOString() })
    .eq("user_id", userId)
    .is("consumed_at", null)
    .is("used_at", null);

  const code = otpGenerateCode();

  const { error: insertError } = await admin.from("password_reset_otp").insert({
    user_id: userId,
    code_hash: hashValue(code),
    expires_at: otpExpiryIso(now),
    requested_ip: ipHash || null,
  });

  if (insertError) {
    if (isMissingSetup(insertError)) throw new PasswordResetNotReadyError(insertError.message);
    console.error("[RESET-OTP] Gagal menyimpan OTP:", insertError.message);
    return { ok: true };
  }

  const sent = await notifyCustomerPasswordResetOtp(target, code);
  if (!sent) console.error("[RESET-OTP] Gagal mengirim OTP WhatsApp ke", target);

  return { ok: true };
}

export async function verifyPasswordResetOtp(
  rawEmail: string,
  rawCode: string
): Promise<VerifyOtpResult> {
  const code = otpNormalizeCode(rawCode);
  if (code.length !== 6) {
    return { ok: false, error: "Kode harus 6 digit." };
  }

  const userId = (await findAccount(rawEmail))?.userId;
  if (!userId) return { ok: false, error: "Kode salah atau sudah kedaluwarsa." };

  const admin = getSupabaseAdmin();
  const { data: row, error } = await admin
    .from("password_reset_otp")
    .select("id, code_hash, expires_at, attempts, consumed_at")
    .eq("user_id", userId)
    .is("consumed_at", null)
    .is("used_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    if (isMissingSetup(error)) throw new PasswordResetNotReadyError(error.message);
    console.error("[RESET-OTP] Gagal membaca OTP:", error.message);
    return { ok: false, error: "Kode salah atau sudah kedaluwarsa." };
  }

  if (!row) return { ok: false, error: "Kode salah atau sudah kedaluwarsa." };

  if (new Date(row.expires_at as string).getTime() < Date.now()) {
    return { ok: false, error: "Kode sudah kedaluwarsa. Minta kode baru.", expired: true };
  }

  const attempts = Number(row.attempts) || 0;
  if (attempts >= OTP_MAX_ATTEMPTS) {
    return { ok: false, error: "Terlalu banyak percobaan. Minta kode baru.", expired: true };
  }

  if (!otpHmacMatches(String(row.code_hash), hashValue(code))) {
    // Naikkan attempts ATOMIK lewat RPC supaya percobaan paralel tidak bisa melewati batas.
    // Fallback update lama hanya dipakai kalau migrasi RPC belum dijalankan.
    let nextAttempts = attempts + 1;
    const { data: bumped, error: bumpError } = await admin.rpc("samaqu_otp_bump_attempts", {
      p_id: row.id,
      p_max: OTP_MAX_ATTEMPTS,
    });
    if (!bumpError && bumped !== null && bumped !== undefined) {
      nextAttempts = Number(bumped);
    } else {
      await admin
        .from("password_reset_otp")
        .update({ attempts: nextAttempts })
        .eq("id", row.id);
    }
    nextAttempts = Math.min(OTP_MAX_ATTEMPTS, Math.max(nextAttempts, attempts + 1));

    const attemptsLeft = Math.max(0, OTP_MAX_ATTEMPTS - nextAttempts);
    return {
      ok: false,
      error:
        attemptsLeft > 0
          ? `Kode salah. Sisa ${attemptsLeft} percobaan.`
          : "Terlalu banyak percobaan. Minta kode baru.",
      attemptsLeft,
    };
  }

  const resetToken = randomBytes(32).toString("hex");
  const { error: updateError } = await admin
    .from("password_reset_otp")
    .update({
      consumed_at: new Date().toISOString(),
      reset_token_hash: hashValue(resetToken),
      reset_token_expires_at: new Date(Date.now() + RESET_TTL_MS).toISOString(),
    })
    .eq("id", row.id);

  if (updateError) {
    console.error("[RESET-OTP] Gagal menerbitkan token reset:", updateError.message);
    return { ok: false, error: "Gagal memproses kode. Coba lagi." };
  }

  return { ok: true, resetToken };
}

export async function resetCustomerPassword(
  resetToken: string,
  newPassword: string
): Promise<ResetPasswordResult> {
  const token = String(resetToken || "").trim();
  const password = String(newPassword || "");

  if (!token) return { ok: false, error: "Sesi reset tidak valid. Ulangi dari awal." };
  if (password.length < PASSWORD_MIN_LENGTH) {
    return { ok: false, error: `Password minimal ${PASSWORD_MIN_LENGTH} karakter.` };
  }

  const admin = getSupabaseAdmin();
  const { data: row, error } = await admin
    .from("password_reset_otp")
    .select("id, user_id, reset_token_expires_at, used_at")
    .eq("reset_token_hash", hashValue(token))
    .is("used_at", null)
    .maybeSingle();

  if (error) {
    if (isMissingSetup(error)) throw new PasswordResetNotReadyError(error.message);
    console.error("[RESET-OTP] Gagal membaca token reset:", error.message);
    return { ok: false, error: "Sesi reset tidak valid. Ulangi dari awal." };
  }

  if (!row) return { ok: false, error: "Sesi reset sudah dipakai atau tidak valid." };

  if (
    !row.reset_token_expires_at ||
    new Date(row.reset_token_expires_at as string).getTime() < Date.now()
  ) {
    return { ok: false, error: "Sesi reset sudah kedaluwarsa. Ulangi dari awal." };
  }

  const { data: auth, error: authError } = await admin.auth.admin.updateUserById(String(row.user_id), {
    password,
  });

  if (authError) {
    console.error("[RESET-OTP] Gagal mengganti password:", authError.message);
    return { ok: false, error: "Gagal menyimpan password baru. Coba lagi." };
  }

  await admin
    .from("password_reset_otp")
    .update({ used_at: new Date().toISOString() })
    .eq("id", row.id);

  const email = auth.user?.email || "";
  return { ok: true, login: realEmail(email) || `0${phoneDigits(email.split("@")[0])}` };
}
