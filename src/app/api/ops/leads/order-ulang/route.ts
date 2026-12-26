import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isOpsAdmin, unauthorized } from "@/lib/ops-auth";
import { leadsBulan, nominalUlang, orderTanpaLead, potongSampai, tanggalBeli, tempelOrderUlang } from "@/lib/ai-closing-lead";
import { jakartaMonthBounds } from "@/lib/ops-followup";

/**
 * GET /api/ops/leads/order-ulang?bulan=YYYY-MM&sampai=YYYY-MM-DD → { items: { "<id lead>": { count, nominal } } }, hanya membaca.
 * Order ulang ditempel ke lead-nya, jadi Laporan Leads bisa menjumlahkannya per PIC, sumber, dan tanggal.
 * `sampai` = bulan pembanding dipotong di tanggal itu (`potongSampai`): `ubah` berisi lead yang closing-nya berubah (null = belum closing
 * di tanggal itu, angka = nominal closing-nya saat itu), dan `penuh` = closing dan nominal bulan itu sebulan penuh.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const headers = { "Cache-Control": "no-store, private" };
  try {
    const params = new URL(req.url).searchParams;
    const sampai = params.get("sampai");
    const db = getSupabaseAdmin();
    const month = jakartaMonthBounds(params.get("bulan"));
    const [rows, orders] = await Promise.all([leadsBulan(db, month), orderTanpaLead(db, month)]);
    const perLead = (leads: typeof rows, pesanan: typeof orders) => {
      const items: Record<string, { count: number; nominal: number }> = {};
      for (const r of tempelOrderUlang(leads, pesanan)) if (r.ulang.length) items[String(r.id)] = { count: r.ulang.length, nominal: nominalUlang(r.ulang) };
      return items;
    };
    const semua = perLead(rows, orders);
    if (!sampai) return NextResponse.json({ items: semua }, { headers });

    const potong = potongSampai(rows, orders, await tanggalBeli(db, rows), sampai);
    const asal = new Map(rows.map((r) => [r.id, r]));
    const ubah: Record<string, number | null> = {};
    for (const r of potong.rows) if (r.status !== asal.get(r.id)?.status || r.order_number !== asal.get(r.id)?.order_number) ubah[String(r.id)] = r.status === "closing" ? Number(r.nominal) || 0 : null;
    const closing = rows.filter((r) => r.status === "closing");
    return NextResponse.json(
      {
        items: perLead(potong.rows, potong.orders),
        ubah,
        penuh: {
          closing: closing.length,
          nominal: closing.reduce((s, r) => s + (Number(r.nominal) || 0), 0) + Object.values(semua).reduce((s, u) => s + u.nominal, 0),
        },
      },
      { headers },
    );
  } catch (error) {
    console.error("[OPS] Gagal menghitung order ulang:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Gagal menghitung order ulang." }, { status: 500, headers });
  }
}
