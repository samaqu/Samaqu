/**
 * Jam kerja admin WhatsApp (MURNI, tanpa dependensi server, aman dipakai tampilan dan server).
 *
 * Senin–Sabtu, JAM BAWAAN 08.00–16.30 WIB (+ penyangga 10 menit) = jam ADMIN (bot tidak membalas, pesannya dilewati
 * pengaman wa-agent). Selain itu (sore sampai pagi, dan Minggu penuh) = jam BOT: PIC chat adalah bot.
 *
 * Angka bawaan diambil dari `wa-bot-schedule.ts` (satu sumber, diatur di kartu "Bot WhatsApp"). Fungsi di sini dipakai
 * untuk label PIC/AI Performance dan memakai jam BAWAAN; jam yang diubah admin atau mode libur belum ikut dihitung di sini.
 */
import { ADMIN_BUFFER_MIN, DEFAULT_ADMIN_END, DEFAULT_ADMIN_START, parseHm } from "@/lib/wa-bot-schedule";

export const ADMIN_START_MIN = parseHm(DEFAULT_ADMIN_START) ?? 8 * 60;
export const ADMIN_HANDOFF_MIN = (parseHm(DEFAULT_ADMIN_END) ?? 16 * 60 + 30) + ADMIN_BUFFER_MIN;
const WIB_MS = 7 * 3600_000;

/** Apakah waktu `ms` (epoch) jatuh di jam kerja admin bawaan (WIB, Senin-Sabtu 08.00-16.40 termasuk penyangga)? */
export function isAdminHours(ms: number): boolean {
  const w = new Date(ms + WIB_MS);
  if (w.getUTCDay() === 0) return false; // Minggu: admin libur
  const minutes = w.getUTCHours() * 60 + w.getUTCMinutes();
  return minutes >= ADMIN_START_MIN && minutes < ADMIN_HANDOFF_MIN;
}
