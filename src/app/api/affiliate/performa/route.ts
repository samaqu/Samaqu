import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { affiliateSession, affiliateUnauthorized } from "@/lib/affiliate/auth";
import { syncCommissionsForAffiliate } from "@/lib/affiliate/commission";
import { getAffiliateSettings } from "@/lib/affiliate/settings";
import { groupPerforma } from "@/lib/affiliate/performa-group";
import { loadAffiliateLinks, loadAffiliateOrders } from "@/lib/affiliate/queries";

/**
 * Data performa affiliate (grafik & tabel performa).
 * Semuanya dihitung dari data nyata: klik, pesanan, penjualan, komisi.
 */

const DAY_NAMES = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];

const DAY_MS = 86_400_000;

/** Waktu WIB dibaca lewat getter UTC, supaya hasilnya tidak bergantung zona waktu server. */
function wib(value: string | Date): Date {
  return new Date(new Date(value).getTime() + 7 * 3_600_000);
}

function dayKey(value: string | Date): string {
  return wib(value).toISOString().slice(0, 10);
}

function buildDays(from: Date, to: Date): { key: string; label: string }[] {
  const days: { key: string; label: string }[] = [];
  for (let t = from.getTime(); t <= to.getTime(); t += DAY_MS) {
    const day = wib(new Date(t));
    days.push({
      key: dayKey(new Date(t)),
      label: `${day.getUTCDate()} ${DAY_NAMES[day.getUTCDay()]}`,
    });
  }
  return days;
}

export async function GET(req: NextRequest) {
  const session = await affiliateSession(req);
  if (!session) return affiliateUnauthorized();

  const supabase = getSupabaseAdmin();
  const settings = await getAffiliateSettings(supabase);
  await syncCommissionsForAffiliate(supabase, session.affiliate.id, { settings });

  const days = Number(req.nextUrl.searchParams.get("days") || 30);
  const safeDays = [7, 30, 90].includes(days) ? days : 30;

  const to = new Date(`${dayKey(new Date())}T23:59:59.999+07:00`);
  const from = new Date(to.getTime() + 1 - safeDays * DAY_MS);

  const [{ data: clickRows }, orders, links] = await Promise.all([
    supabase
      .from("affiliate_clicks")
      .select("created_at, link_id")
      .eq("affiliate_id", session.affiliate.id)
      .gte("created_at", from.toISOString()),
    loadAffiliateOrders(supabase, session.affiliate.id),
    loadAffiliateLinks(supabase, session.affiliate.id),
  ]);

  const clicks = (clickRows || []) as { created_at: string; link_id: string | null }[];

  // Rentang opsional untuk tabel pengelompokan (produk/tautan/kampanye/sumber).
  // Grafik tetap memakai jendela `days` (7/30/90) supaya series-nya utuh.
  const fromParam = req.nextUrl.searchParams.get("from");
  const toParam = req.nextUrl.searchParams.get("to");
  const rangeFrom = fromParam ? new Date(fromParam) : null;
  const rangeTo = toParam ? new Date(toParam) : null;
  const hasRange =
    rangeFrom !== null &&
    rangeTo !== null &&
    !Number.isNaN(rangeFrom.getTime()) &&
    !Number.isNaN(rangeTo.getTime());
  const inRange = (value: string) => {
    if (!hasRange) return true;
    const d = new Date(value);
    return !Number.isNaN(d.getTime()) && d >= rangeFrom! && d <= rangeTo!;
  };
  const rangeOrders = orders.filter((o) => inRange(o.created_at));
  const rangeClicks = clicks.filter((c) => inRange(c.created_at));

  const series = buildDays(from, to).map((day) => {
    const dayOrders = orders.filter((o) => dayKey(o.created_at) === day.key);
    const dayClicks = clicks.filter((c) => dayKey(c.created_at) === day.key);
    const sales = dayOrders
      .filter((o) => !["dibatalkan", "pending"].includes(o.status))
      .reduce((sum, o) => sum + Number(o.subtotal || 0), 0);
    const commission = dayOrders
      .filter((o) => o.commission && o.commission.status !== "ditolak")
      .reduce((sum, o) => sum + Number(o.commission?.amount || 0), 0);

    return {
      key: day.key,
      label: day.label,
      clicks: dayClicks.length,
      orders: dayOrders.length,
      sales,
      commission,
    };
  });

  return NextResponse.json({
    days: safeDays,
    series,
    ...groupPerforma(links, rangeClicks, rangeOrders),
    totals: {
      clicks: clicks.length,
      orders: orders.length,
      sales: orders
        .filter((o) => !["dibatalkan", "pending"].includes(o.status))
        .reduce((sum, o) => sum + Number(o.subtotal || 0), 0),
      commission: orders
        .filter((o) => o.commission && o.commission.status !== "ditolak")
        .reduce((sum, o) => sum + Number(o.commission?.amount || 0), 0),
    },
  });
}
