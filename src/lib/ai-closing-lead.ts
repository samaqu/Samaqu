/**
 * Closing AI = closing pada lead yang BUKAN milik admin (PIC "Agent" atau kosong), aturan yang sama dengan
 * Laporan Leads (Agent = total dikurangi admin). Termasuk closing yang diselesaikan manual karena chatnya belum
 * dikembalikan ke bot. Keputusan Surya, 22 Des 2026.
 */
import type { getSupabaseAdmin } from "@/lib/supabase-admin";

const PAGE = 1000;

export interface ClosingAi {
  count: number;
  /** Nominal lead (harga produk, tanpa ongkir). */
  nominal: number;
  /** Nomor order dari closing itu (bahan "Produk terjual lewat AI" dan rincian cover & hanger). */
  orderNumbers: string[];
}

export async function closingAiDariLead(
  admin: ReturnType<typeof getSupabaseAdmin>,
  month: { value: string; daysInMonth: number },
): Promise<ClosingAi> {
  const rows: Array<{ pic: string | null; nominal: number | null; order_number: string | null }> = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from("leads")
      .select("pic, nominal, order_number")
      .eq("status", "closing")
      .gte("tanggal", `${month.value}-01`)
      .lte("tanggal", `${month.value}-${String(month.daysInMonth).padStart(2, "0")}`)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  const milikAi = rows.filter((r) => ["", "agent"].includes(String(r.pic || "").trim().toLowerCase()));
  return {
    count: milikAi.length,
    nominal: milikAi.reduce((sum, r) => sum + (Number(r.nominal) || 0), 0),
    orderNumbers: [...new Set(milikAi.map((r) => r.order_number).filter((n): n is string => Boolean(n)))],
  };
}
