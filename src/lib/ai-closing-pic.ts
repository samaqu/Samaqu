/**
 * Pemilik closing = PIC lead-nya. AI Performance hanya menghitung closing yang lead-nya ber-PIC "Agent";
 * lead milik admin (atau closing tanpa lead) masuk hitungan admin, bukan AI, supaya tidak terhitung dua kali.
 * Keputusan Surya, 22 Des 2026.
 */
import type { getSupabaseAdmin } from "@/lib/supabase-admin";
import { normalizeLeadPhone } from "@/lib/ops-lead-sync";

const AI_PIC = "agent";
/** Lead boleh dicatat sampai 24 jam sesudah closing (toleransi yang sama dengan sinkron order). */
const LATE_MS = 24 * 3600e3;
const WINDOW_MS = 90 * 86400e3;
const PAGE = 1000;

type Lead = { kontak: string | null; pic: string | null; order_number: string | null; created_at: string };

/** `true` = closing ini milik AI. Lead dicari lewat nomor order dulu, lalu lewat nomor HP (lead terbaru). */
export type PemilikAi = (closing: { sender: string; createdAt: string }, orderNumber?: string | null) => boolean;

export async function loadPemilikAi(
  admin: ReturnType<typeof getSupabaseAdmin>,
  startIso: string,
  endIso: string,
): Promise<PemilikAi> {
  const dari = new Date(Date.parse(startIso) - WINDOW_MS).toISOString();
  const sampai = new Date(Date.parse(endIso) + 31 * 86400e3).toISOString();
  const byOrder = new Map<string, Lead>();
  const byPhone = new Map<string, Lead[]>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from("leads")
      .select("kontak, pic, order_number, created_at")
      .gte("created_at", dari)
      .lt("created_at", sampai)
      .order("created_at", { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    for (const lead of (data || []) as Lead[]) {
      if (lead.order_number) byOrder.set(lead.order_number, lead);
      const phone = normalizeLeadPhone(lead.kontak);
      if (!phone) continue;
      const list = byPhone.get(phone);
      if (list) list.push(lead);
      else byPhone.set(phone, [lead]);
    }
    if (!data || data.length < PAGE) break;
  }

  return (closing, orderNumber) => {
    const batas = Date.parse(closing.createdAt) + LATE_MS;
    const lead =
      (orderNumber ? byOrder.get(orderNumber) : undefined) ??
      byPhone.get(normalizeLeadPhone(closing.sender) || "")?.find((l) => Date.parse(l.created_at) <= batas);
    return String(lead?.pic || "").toLowerCase() === AI_PIC;
  };
}
