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
import { jakartaMonthBounds } from "@/lib/ops-followup";
import { normalizeLeadPhone } from "@/lib/ops-lead-sync";
import { COVER_PRODUCT_IDS } from "@/lib/promo-fch-report";
import { orderRevenue } from "@/lib/transaksi";

const PAGE = 1000;

export interface ClosingAi {
  count: number;
  /** Nominal lead (harga produk, tanpa ongkir). */
  nominal: number;
  /** Nomor order dari closing itu (bahan "Produk terjual lewat AI" dan rincian cover & hanger). */
  orderNumbers: string[];
}

export interface LeadBulan {
  id?: string;
  status: string | null;
  pic: string | null;
  nominal: number | null;
  order_number: string | null;
  kontak?: string | null;
  tanggal?: string | null;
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
      .select("id, status, pic, nominal, order_number, kontak, tanggal")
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

export interface OrderBulan {
  order_number: string;
  customer_whatsapp: string | null;
  created_at: string;
  status: string | null;
  total: number | null;
  shipping_cost: number | null;
}

/** Pesanan bulan itu yang tidak tersambung ke lead mana pun (calon order ulang). Pesanan reseller tidak ikut. */
export async function orderTanpaLead(
  admin: ReturnType<typeof getSupabaseAdmin>,
  month: { startIso: string; endIso: string },
): Promise<OrderBulan[]> {
  const orders: OrderBulan[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from("orders")
      .select("order_number, customer_whatsapp, created_at, status, total, shipping_cost")
      .is("reseller_id", null)
      .gte("created_at", month.startIso)
      .lt("created_at", month.endIso)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    orders.push(...((data || []) as OrderBulan[]));
    if (!data || data.length < PAGE) break;
  }
  const terpakai = new Set<string>();
  const nomor = orders.map((o) => o.order_number);
  for (let i = 0; i < nomor.length; i += 100) {
    const { data, error } = await admin.from("leads").select("order_number").in("order_number", nomor.slice(i, i + 100));
    if (error) throw new Error(error.message);
    for (const l of data || []) terpakai.add(String(l.order_number));
  }
  return orders.filter((o) => isValidSaleOrder(o.status) && !terpakai.has(o.order_number));
}

export const tanggalWib = (iso: string) => new Date(Date.parse(iso) + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);

type LeadDasar = Pick<LeadBulan, "status" | "kontak" | "tanggal" | "order_number" | "nominal">;

/**
 * Order ulang: customer yang lead-nya masuk dan closing di bulan itu, lalu beli lagi di bulan yang sama (satu lead hanya
 * tersambung ke satu pesanan, jadi pesanan berikutnya ditempel ke lead itu di sini). SATU rumus untuk Performa Admin,
 * Laporan Leads (layar dan PDF), dan AI Performance, supaya angkanya selalu sama (Surya, 26 Des 2026).
 */
export function tempelOrderUlang<T extends LeadDasar>(rows: T[], orders: OrderBulan[]): (T & { ulang: OrderBulan[] })[] {
  const hasil = rows.map((r) => ({ ...r, ulang: [] as OrderBulan[] }));
  const pemilik = new Map<string, (typeof hasil)[number]>();
  // Closing yang belum tersambung ke pesanan: pesanan pertamanya sudah terwakili nominal lead, jangan dihitung dua kali.
  const belumTersambung = new Map<string, number>();
  for (const r of hasil) {
    const hp = normalizeLeadPhone(r.kontak);
    if (r.status !== "closing" || hp.length < 8 || !r.tanggal) continue;
    const kini = pemilik.get(hp);
    if (!kini || r.tanggal < kini.tanggal!) pemilik.set(hp, r);
    if (!r.order_number) belumTersambung.set(hp, (belumTersambung.get(hp) || 0) + 1);
  }
  for (const o of [...orders].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const hp = normalizeLeadPhone(o.customer_whatsapp);
    const lead = pemilik.get(hp);
    if (!lead || tanggalWib(o.created_at) < lead.tanggal!) continue;
    const sisa = belumTersambung.get(hp) || 0;
    if (sisa > 0) belumTersambung.set(hp, sisa - 1);
    else lead.ulang.push(o);
  }
  return hasil;
}

/** Harga produk tanpa ongkir, sama dengan nominal lead. */
export const nominalUlang = (ulang: OrderBulan[]) =>
  ulang.reduce((sum, o) => sum + orderRevenue({ total: o.total, shipping_cost: o.shipping_cost }), 0);

export function hitungOrderUlang(rows: LeadBulan[], orders: OrderBulan[], milik: (pic: string | null) => boolean): ClosingAi {
  const ulang = tempelOrderUlang(rows, orders).filter((r) => milik(r.pic)).flatMap((r) => r.ulang);
  return { count: ulang.length, nominal: nominalUlang(ulang), orderNumbers: ulang.map((o) => o.order_number) };
}

/* ── Pembanding bulan lalu ── */

const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

/**
 * Rentang pembanding untuk satu bulan (YYYY-MM). Bulan berjalan dibandingkan dengan TANGGAL YANG SAMA bulan lalu, bulan yang
 * sudah selesai dengan bulan lalu sebulan penuh (Surya, 26 Des 2026). `sampai` = tanggal terakhir yang dihitung.
 */
export function bandingBulanLalu(bulan: string, nowMs = Date.now()) {
  const lalu = previousMonth(bulan);
  const [tahun, bln] = lalu.split("-").map(Number);
  const akhir = new Date(Date.UTC(tahun, bln, 0)).getUTCDate();
  const hariIni = tanggalWib(new Date(nowMs).toISOString());
  const berjalan = bulan === hariIni.slice(0, 7);
  const hari = berjalan ? Math.min(Number(hariIni.slice(8)), akhir) : akhir;
  return {
    bulan: lalu,
    berjalan,
    hari,
    sampai: `${lalu}-${String(hari).padStart(2, "0")}`,
    label: berjalan ? `1 sampai ${hari} ${BULAN[bln - 1].slice(0, 3)}` : `${BULAN[bln - 1]} ${tahun}`,
    namaPenuh: `${BULAN[bln - 1]} ${tahun}`,
  };
}

/**
 * Potong data bulan lalu di `sampai`: lead dan pesanan sesudah tanggal itu dibuang, dan lead yang BARU BELI sesudah tanggal itu
 * dianggap belum closing. Tanpa ini bulan lalu terlihat lebih besar karena lead-nya punya waktu lebih lama untuk membeli.
 * Kalau customer itu ternyata sudah punya pesanan lain (tanpa lead) sebelum tanggal itu, pesanan itulah closing-nya.
 * `beli` = nomor order → tanggal order (WIB). Closing tanpa nomor order tanggal belinya tidak diketahui, jadi tetap dihitung.
 */
export function potongSampai<T extends LeadDasar>(rows: T[], orders: OrderBulan[], beli: Map<string, string>, sampai: string): { rows: T[]; orders: OrderBulan[] } {
  const sisa = orders.filter((o) => tanggalWib(o.created_at) <= sampai).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const hasil = rows
    .filter((r) => String(r.tanggal || "") <= sampai)
    .map((r) => {
      if (r.status !== "closing" || !r.order_number || (beli.get(r.order_number) || "") <= sampai) return r;
      const hp = normalizeLeadPhone(r.kontak);
      const n = hp.length < 8 ? -1 : sisa.findIndex((o) => normalizeLeadPhone(o.customer_whatsapp) === hp && tanggalWib(o.created_at) >= String(r.tanggal));
      if (n < 0) return { ...r, status: "belum_closing", nominal: 0 };
      const [o] = sisa.splice(n, 1);
      return { ...r, nominal: nominalUlang([o]), order_number: o.order_number };
    });
  return { rows: hasil, orders: sisa };
}

/** Nomor order → tanggal order (WIB) untuk closing yang tersambung. */
export async function tanggalBeli(admin: ReturnType<typeof getSupabaseAdmin>, rows: LeadDasar[]): Promise<Map<string, string>> {
  const nomor = [...new Set(rows.filter((r) => r.status === "closing").map((r) => r.order_number).filter((n): n is string => Boolean(n)))];
  const beli = new Map<string, string>();
  for (let i = 0; i < nomor.length; i += 100) {
    const { data, error } = await admin.from("orders").select("order_number, created_at").in("order_number", nomor.slice(i, i + 100));
    if (error) throw new Error(error.message);
    for (const o of data || []) beli.set(String(o.order_number), tanggalWib(String(o.created_at)));
  }
  return beli;
}

/** Lead dan pesanan tanpa lead bulan lalu: versi `penuh` dan versi yang dipotong di tanggal pembanding. */
export async function dataBulanLalu(admin: ReturnType<typeof getSupabaseAdmin>, banding: ReturnType<typeof bandingBulanLalu>) {
  const month = jakartaMonthBounds(banding.bulan);
  const [rows, orders] = await Promise.all([leadsBulan(admin, month), orderTanpaLead(admin, month)]);
  const penuh = { rows, orders };
  if (!banding.berjalan) return { ...penuh, penuh };
  return { ...potongSampai(rows, orders, await tanggalBeli(admin, rows), banding.sampai), penuh };
}

const bot = (pic: string | null) => ["", "agent"].includes(String(pic || "").trim().toLowerCase());

/** Closing bot dari data yang sudah dimuat. `nominal` dan `orderNumbers` sudah termasuk order ulang; `count` hanya closing dari lead. */
export function closingAi(rows: LeadBulan[], orders: OrderBulan[]): ClosingAi & { ulang: { count: number; nominal: number } } {
  const closing = hitungClosing(rows, bot);
  const ulang = hitungOrderUlang(rows, orders, bot);
  return {
    count: closing.count,
    nominal: closing.nominal + ulang.nominal,
    orderNumbers: [...closing.orderNumbers, ...ulang.orderNumbers],
    ulang: { count: ulang.count, nominal: ulang.nominal },
  };
}

export async function closingAiDariLead(
  admin: ReturnType<typeof getSupabaseAdmin>,
  month: { value: string; daysInMonth: number; startIso: string; endIso: string },
) {
  const [rows, orders] = await Promise.all([leadsBulan(admin, month), orderTanpaLead(admin, month)]);
  return closingAi(rows, orders);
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
 * Buang unit cover gratis (harga Rp0, atau seharga penuh tertutup diskon pesanan) beserta diskon yang menggratiskannya, jadi total
 * rupiah pesanan tidak berubah. Mengubah `items` dan `discountByOrder` di tempat; hasil = jumlah unit gratis.
 */
export function buangCoverGratis(items: BestSellerItem[], discountByOrder: Map<string, number>): number {
  let gratis = 0;
  for (const [orderId, discount] of discountByOrder) {
    let sisa = discount;
    for (const item of items) {
      if (String(item.order_id) !== orderId || !(COVER_PRODUCT_IDS as readonly string[]).includes(String(item.product_id))) continue;
      const qty = Number(item.quantity) || 0;
      const harga = Number(item.price) || 0;
      const free = harga > 0 ? Math.min(qty, Math.floor(sisa / harga)) : qty;
      gratis += free;
      sisa -= free * harga;
      item.quantity = qty - free;
    }
    discountByOrder.set(orderId, sisa);
  }
  return gratis;
}

/**
 * Produk yang terjual: barang di order dari closing yang dihitung (order sah saja), dipakai bot dan per admin.
 * Pakai agregator yang sama dengan Produk Terlaris (semua series satu baris; cover & layanan tidak
 * ikut peringkat), omzet sudah dipotong porsi diskon pesanan. Hanya membaca.
 * `semua` (Performa Admin): cover yang dibayar dan jasa ikut jadi barang, cover gratis dihitung di `gratis`.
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
  const gratis = semua ? buangCoverGratis(items, discountByOrder) : 0;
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
    ...(semua ? { gratis } : {}),
    modes: { series: shape(aggregate.series), product: shape(aggregate.product) },
  };
}
