/**
 * Closing AI = closing pada lead yang BUKAN milik admin (PIC "Agent" atau kosong), aturan yang sama dengan
 * Laporan Leads (Agent = total dikurangi admin). Termasuk closing yang diselesaikan manual karena chatnya belum
 * dikembalikan ke bot. Keputusan Surya, 22 Des 2026.
 */
import type { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  aggregateBestSellers,
  allocateOrderDiscounts,
  isValidSaleOrder,
  type BestSellerCatalogRow,
  type BestSellerItem,
} from "@/lib/best-sellers";
import { OPEN_ORDER_ADDON_TARGET_ID } from "@/lib/open-order-config";

const PAGE = 1000;

export interface ClosingAi {
  count: number;
  /** Nominal lead (harga produk, tanpa ongkir). */
  nominal: number;
  /** Nomor order dari closing itu (bahan "Produk terjual lewat AI" dan rincian cover & hanger). */
  orderNumbers: string[];
}

export interface LeadBulan {
  status: string | null;
  pic: string | null;
  nominal: number | null;
  order_number: string | null;
}

/** Semua lead bertanggal di bulan itu (WIB). */
export async function leadsBulan(
  admin: ReturnType<typeof getSupabaseAdmin>,
  month: { value: string; daysInMonth: number },
): Promise<LeadBulan[]> {
  const rows: LeadBulan[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from("leads")
      .select("status, pic, nominal, order_number")
      .gte("tanggal", `${month.value}-01`)
      .lte("tanggal", `${month.value}-${String(month.daysInMonth).padStart(2, "0")}`)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

/** Jumlah closing dan nominalnya untuk lead yang PIC-nya lolos `milik`. Satu rumus untuk bot dan admin. */
export function hitungClosing(rows: LeadBulan[], milik: (pic: string | null) => boolean): ClosingAi {
  const closing = rows.filter((r) => r.status === "closing" && milik(r.pic));
  return {
    count: closing.length,
    nominal: closing.reduce((sum, r) => sum + (Number(r.nominal) || 0), 0),
    orderNumbers: [...new Set(closing.map((r) => r.order_number).filter((n): n is string => Boolean(n)))],
  };
}

export async function closingAiDariLead(
  admin: ReturnType<typeof getSupabaseAdmin>,
  month: { value: string; daysInMonth: number },
): Promise<ClosingAi> {
  return hitungClosing(await leadsBulan(admin, month), (pic) => ["", "agent"].includes(String(pic || "").trim().toLowerCase()));
}

export function previousMonth(value: string): string {
  const [year, month] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function growth(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? null : 0;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/**
 * Produk yang terjual: barang di order dari closing yang dihitung (order sah saja), dipakai bot dan per admin.
 * Pakai agregator yang sama dengan Produk Terlaris (semua series satu baris; cover & layanan tidak
 * ikut peringkat kecuali `semua`), omzet sudah dipotong porsi diskon pesanan. Hanya membaca.
 */
export async function productsSold(admin: ReturnType<typeof getSupabaseAdmin>, orderNumbers: string[], semua = false) {
  const numbers = [...new Set(orderNumbers)];
  const CHUNK = 100;

  const orderIds: string[] = [];
  const discountByOrder = new Map<string, number>();
  for (let i = 0; i < numbers.length; i += CHUNK) {
    const { data, error } = await admin
      .from("orders")
      .select("id, status, discount")
      .in("order_number", numbers.slice(i, i + CHUNK));
    if (error) throw new Error(error.message);
    for (const row of data || []) {
      if (!isValidSaleOrder(row.status)) continue;
      orderIds.push(String(row.id));
      discountByOrder.set(String(row.id), Number(row.discount) || 0);
    }
  }

  const items: BestSellerItem[] = [];
  for (let i = 0; i < orderIds.length; i += CHUNK) {
    const { data, error } = await admin
      .from("order_items")
      .select("order_id, product_id, product_name, color, size, kain, series, quantity, price, customer_price")
      .in("order_id", orderIds.slice(i, i + CHUNK));
    if (error) throw new Error(error.message);
    items.push(...((data || []) as BestSellerItem[]));
  }
  allocateOrderDiscounts(items, discountByOrder);

  const productIds = [
    ...new Set([...items.map((item) => String(item.product_id || "")), OPEN_ORDER_ADDON_TARGET_ID].filter(Boolean)),
  ];
  const catalog: BestSellerCatalogRow[] = [];
  for (let i = 0; i < productIds.length; i += CHUNK) {
    const { data, error } = await admin
      .from("products")
      .select("id, name, category, series, kain, jenis_kain(name)")
      .in("id", productIds.slice(i, i + CHUNK));
    if (error) throw new Error(error.message);
    catalog.push(...((data || []) as unknown as BestSellerCatalogRow[]));
  }

  const aggregate = aggregateBestSellers(items, catalog, semua);

  // Dua mode seperti Produk Terlaris di Laporan: per series (default) dan per produk (semua series digabung).
  const shape = <T extends { key: string; name: string; subname: string; units: number; revenue: number; fallback: boolean; addonUnits: number; sizes: { label: string; units: number }[] }>(
    mode: { rows: T[]; totals: { units: number; revenue: number; products: number } },
  ) => ({
    totals: { units: mode.totals.units, revenue: mode.totals.revenue, products: mode.totals.products },
    rows: mode.rows.map((row) => ({
      key: row.key,
      name: row.name,
      subname: row.subname,
      units: row.units,
      revenue: row.revenue,
      share: mode.totals.units > 0 ? (row.units / mode.totals.units) * 100 : 0,
      fallback: row.fallback,
      addonUnits: row.addonUnits,
      sizes: row.sizes,
      // Hanya mode produk yang punya rincian per series.
      seriesBreakdown: (row as unknown as { seriesBreakdown?: unknown[] }).seriesBreakdown ?? [],
    })),
  });

  return {
    orders: orderIds.length,
    modes: { series: shape(aggregate.series), product: shape(aggregate.product) },
  };
}
