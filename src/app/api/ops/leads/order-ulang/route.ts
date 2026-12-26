import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isOpsAdmin, unauthorized } from "@/lib/ops-auth";
import { leadsBulan, nominalUlang, orderTanpaLead, tanggalWib, tempelOrderUlang } from "@/lib/ai-closing-lead";
import { jakartaMonthBounds } from "@/lib/ops-followup";

/**
 * GET /api/ops/leads/order-ulang?bulan=YYYY-MM&sampai=YYYY-MM-DD → { items: { "<id lead>": { count, nominal } } }, hanya membaca.
 * Order ulang ditempel ke lead-nya, jadi Laporan Leads bisa menjumlahkannya per PIC, sumber, dan tanggal.
 * `sampai` (boleh kosong) memotong bulan pembanding di tanggal yang sama.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const headers = { "Cache-Control": "no-store, private" };
  try {
    const params = new URL(req.url).searchParams;
    const sampai = params.get("sampai") || "9999";
    const db = getSupabaseAdmin();
    const month = jakartaMonthBounds(params.get("bulan"));
    const [rows, orders] = await Promise.all([leadsBulan(db, month), orderTanpaLead(db, month)]);
    const items: Record<string, { count: number; nominal: number }> = {};
    for (const r of tempelOrderUlang(rows, orders.filter((o) => tanggalWib(o.created_at) <= sampai))) {
      if (r.ulang.length) items[String(r.id)] = { count: r.ulang.length, nominal: nominalUlang(r.ulang) };
    }
    return NextResponse.json({ items }, { headers });
  } catch (error) {
    console.error("[OPS] Gagal menghitung order ulang:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Gagal menghitung order ulang." }, { status: 500, headers });
  }
}
