import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { notifyCustomerRestock } from "@/lib/fonnte";
import { inSendWindow, isExpired, pickToNotify, restockMessage, waitlistRest, type WaitRow } from "@/lib/restock-waitlist";
import { seriesByProductId } from "@/lib/restock-series";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Cron kabar restock. GET /api/cron/restock-notify (header `Authorization: Bearer $CRON_SECRET`).
 * Terdaftar harian di vercel.json (Hobby hanya boleh 1x/hari); boleh juga dipanggil penjadwal eksternal tiap 30 menit.
 * Aturan: di luar jam 08.00-21.00 WIB tidak mengirim; yang menunggu > 30 hari kedaluwarsa; stok 2 = 2 pendaftar pertama.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const res = await waitlistRest("?status=eq.menunggu&select=*&order=created_at.asc&limit=500");
  if (!res.ok) return NextResponse.json({ error: res.json?.message || "Gagal membaca daftar tunggu" }, { status: 500 });
  const all = res.json as WaitRow[];

  const expired = all.filter((r) => isExpired(r));
  for (const r of expired) await waitlistRest(`?id=eq.${r.id}&status=eq.menunggu`, { method: "PATCH", body: JSON.stringify({ status: "kedaluwarsa" }) });
  const active = all.filter((r) => !isExpired(r));

  if (!inSendWindow()) return NextResponse.json({ ok: true, skipped: "di luar jam kirim", expired: expired.length });

  const stock = new Map<string, number>();
  const { data } = await getSupabaseAdmin().rpc("samaqu_effective_stock_map");
  for (const r of (data ?? []) as { product_id: string; color: string | null; size: string | null; effective_stock: number | null }[]) {
    stock.set(`${String(r.product_id).trim().toLowerCase()}|${String(r.color ?? "").trim().toLowerCase()}|${String(r.size ?? "").trim().toLowerCase()}`, Number(r.effective_stock) || 0);
  }

  let sent = 0;
  let failed = 0;
  const targets = pickToNotify(active, stock).slice(0, 50);
  const series = await seriesByProductId(targets.map((r) => r.product_id));
  for (const row of targets) {
    const claim = await waitlistRest(`?id=eq.${row.id}&status=eq.menunggu`, {
      method: "PATCH",
      body: JSON.stringify({ status: "dikabari", notified_at: new Date().toISOString() }),
    });
    if (!claim.ok || !claim.json?.length) continue;
    if (await notifyCustomerRestock(row.nomor, restockMessage(row, series.get(row.product_id)))) sent++;
    else {
      failed++;
      await waitlistRest(`?id=eq.${row.id}`, { method: "PATCH", body: JSON.stringify({ status: "menunggu", notified_at: null }) });
    }
  }
  return NextResponse.json({ ok: true, sent, failed, expired: expired.length });
}
