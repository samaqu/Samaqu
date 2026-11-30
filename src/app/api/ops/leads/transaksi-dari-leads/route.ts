import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isOpsAdmin, unauthorized } from "@/lib/ops-auth";
import { loadLeadTransaksi } from "@/lib/leads-transaksi";

/** GET /api/ops/leads/transaksi-dari-leads?bulan=YYYY-MM — hanya membaca (bulan = bulan lead masuk). */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();

  const raw = new URL(req.url).searchParams.get("bulan") || "";
  const now = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 7);
  const bulan = /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : now;

  try {
    const report = await loadLeadTransaksi(getSupabaseAdmin(), bulan);
    return NextResponse.json(report, { headers: { "Cache-Control": "no-store, private, max-age=0" } });
  } catch (err: any) {
    console.error("[OPS] Gagal memuat transaksi dari leads:", err);
    return NextResponse.json(
      { error: err?.message || "Gagal memuat transaksi dari leads" },
      { status: 500, headers: { "Cache-Control": "no-store, private, max-age=0" } }
    );
  }
}
