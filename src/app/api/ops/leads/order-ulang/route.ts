import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isOpsAdmin, unauthorized } from "@/lib/ops-auth";
import { hitungOrderUlang, leadsBulan, orderTanpaLead } from "@/lib/ai-closing-lead";
import { jakartaMonthBounds } from "@/lib/ops-followup";

/**
 * GET /api/ops/leads/order-ulang?bulan=YYYY-MM → { items: { "<pic huruf kecil>": { count, nominal } } }, hanya membaca.
 * Rumusnya sama dengan bonus di Performa Admin. PIC kosong digabung ke "agent", sama dengan Laporan Leads.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const kunci = (pic: string | null) => String(pic || "").trim().toLowerCase() || "agent";

export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const headers = { "Cache-Control": "no-store, private" };
  try {
    const db = getSupabaseAdmin();
    const month = jakartaMonthBounds(new URL(req.url).searchParams.get("bulan"));
    const [rows, orders] = await Promise.all([leadsBulan(db, month), orderTanpaLead(db, month)]);
    const items: Record<string, { count: number; nominal: number }> = {};
    for (const pic of new Set(rows.map((r) => kunci(r.pic)))) {
      const { count, nominal } = hitungOrderUlang(rows, orders, (p) => kunci(p) === pic);
      if (count) items[pic] = { count, nominal };
    }
    return NextResponse.json({ items }, { headers });
  } catch (error) {
    console.error("[OPS] Gagal menghitung order ulang:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Gagal menghitung order ulang." }, { status: 500, headers });
  }
}
