import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isOpsAdmin, unauthorized } from "@/lib/ops-auth";
import { BIZ_OFFSET_MS, jakartaMonthBounds } from "@/lib/ops-followup";
import { SALE_STATUSES, orderRevenue, statusLabel } from "@/lib/transaksi";
import {
  buildPromoFchReport,
  COVER_PRODUCT_IDS,
  VARIAN_KOKO,
  VARIAN_THOBE,
  type PromoItem,
  type PromoOrder,
} from "@/lib/promo-fch-report";
import { closingAiDariLead } from "@/lib/ai-closing-lead";
import { getAiConversationMetrics, type EscalationRef } from "@/lib/ai-performance-metrics";
import {
  aggregateBestSellers,
  allocateOrderDiscounts,
  isValidSaleOrder,
  type BestSellerCatalogRow,
  type BestSellerItem,
} from "@/lib/best-sellers";
import { OPEN_ORDER_ADDON_TARGET_ID } from "@/lib/open-order-config";

/**
 * AI Performance Center.
 *
 * Sumber angka (bukan mock):
 * - Percakapan & balasan: `wa_inbox` non-grup, non-skipped pada bulan WIB.
 * - Closing AI: closing pada lead ber-PIC Agent/kosong, sama dengan Laporan Leads (lihat `lib/ai-closing-lead.ts`).
 * - Nominal: HARGA PRODUK saja (total setelah diskon, tanpa ongkir, `orderRevenue`). Draft yang belum di-approve:
 *   nominal transfer dikurangi ongkir di draft.
 *
 * "Perlu bantuan admin" = nomor unik yang masuk `wa_escalations` (Pertanyaan AI)
 * atau pernah dibalas admin pada periode itu. "Chat ditangani AI" = total percakapan
 * unik dikurangi angka itu. "Leads dicatat AI" = lead periode itu yang nomornya ada
 * di percakapan WA periode itu. Semua rumusnya di `getAiConversationMetrics`.
 */

const PAGE = 1000;

function previousMonth(value: string): string {
  const [year, month] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function growth(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? null : 0;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

async function inboxRows(
  admin: ReturnType<typeof getSupabaseAdmin>,
  startIso: string,
  endIso: string,
) {
  const rows: any[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from("wa_inbox")
      .select("sender, sender_name, message, reply_text, status, created_at")
      .gte("created_at", startIso)
      .lt("created_at", endIso)
      .eq("is_group", false)
      .order("created_at", { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const page = (data || []).filter((row) => row.status !== "skipped");
    rows.push(...page);
    if ((data || []).length < PAGE) break;
  }
  return rows;
}

/**
 * Nomor yang masuk "Pertanyaan AI" (handover) atau pernah dibalas admin pada periode.
 * Dua query terpisah karena nilai ISO tidak aman ditaruh mentah di filter `or`.
 */
async function escalationRows(
  admin: ReturnType<typeof getSupabaseAdmin>,
  startIso: string,
  endIso: string,
): Promise<EscalationRef[]> {
  const [created, replied] = await Promise.all([
    admin
      .from("wa_escalations")
      .select("sender")
      .gte("created_at", startIso)
      .lt("created_at", endIso)
      .limit(5000),
    admin
      .from("wa_escalations")
      .select("sender")
      .gte("replied_at", startIso)
      .lt("replied_at", endIso)
      .limit(5000),
  ]);
  if (created.error) throw new Error(created.error.message);
  if (replied.error) throw new Error(replied.error.message);
  return [...(created.data || []), ...(replied.data || [])];
}

/**
 * Produk yang terjual lewat AI: barang di order dari closing bot yang dihitung (order sah saja).
 * Pakai agregator yang sama dengan Produk Terlaris (semua series satu baris; cover & layanan tidak
 * ikut peringkat), omzet sudah dipotong porsi diskon pesanan. Hanya membaca.
 */
async function productsSold(admin: ReturnType<typeof getSupabaseAdmin>, orderNumbers: string[]) {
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

  const aggregate = aggregateBestSellers(items, catalog);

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

/**
 * Cover & Hanger khusus AI: kartu "Rincian Biaya Free Gift" versi AI. Bahannya order closing AI yang dihitung
 * (`orderNumbers`, sama dengan angka closing dan "Produk terjual lewat AI"), DIPERSEMPIT ke order Bot WA saja
 * (draft bertanda "Draft dari chat WA"), jadi cover gratisnya sama dengan potongan "Bot WA" di Laporan Office.
 * Aturan gratis vs dibeli = `buildPromoFchReport` (fungsi yang sama dengan kartu di Laporan Office); "dibeli" =
 * cover yang dibayar customer (bukti bot berhasil cross-selling). Kabak yang dibeli (harga > Rp0) dari order yang
 * sama ikut dihitung sebagai `kabak`. Bentuk keluarannya sama dengan `/api/ops/promo-fch` supaya komponen kartu
 * bisa dipakai ulang. Hanya membaca.
 */
async function coverFromClosings(
  admin: ReturnType<typeof getSupabaseAdmin>,
  orderNumbers: string[],
  month: ReturnType<typeof jakartaMonthBounds>,
) {
  const numbers = [...new Set(orderNumbers)];
  const CHUNK = 100;

  const orders: PromoOrder[] = [];
  for (let i = 0; i < numbers.length; i += CHUNK) {
    const { data, error } = await admin
      .from("orders")
      .select("id, order_number, status, discount, customer_name, created_at")
      .in("order_number", numbers.slice(i, i + CHUNK));
    if (error) throw new Error(error.message);
    for (const row of data || []) {
      if (isValidSaleOrder(row.status)) orders.push(row as PromoOrder);
    }
  }

  // KHUSUS AI = order Bot WA, definisi yang sama dengan potongan "Bot WA" di Laporan Office: order yang lahir dari
  // draft bot (`order_drafts.ai_note` "Draft dari chat WA"). Closing AI yang ordernya dicatat/diperbaiki admin
  // (draft backfill, draft manual, order manual yang cocok) tidak ikut kartu ini.
  const botNumbers = new Set<string>();
  const orderNumbersAll = orders.map((order) => String(order.order_number || "")).filter(Boolean);
  for (let i = 0; i < orderNumbersAll.length; i += CHUNK) {
    const { data, error } = await admin
      .from("order_drafts")
      .select("approved_order_number")
      .in("approved_order_number", orderNumbersAll.slice(i, i + CHUNK))
      .ilike("ai_note", "Draft dari chat WA%");
    if (error) throw new Error(error.message);
    for (const row of data || []) botNumbers.add(String(row.approved_order_number || ""));
  }
  const botOrders = orders.filter((order) => botNumbers.has(String(order.order_number || "")));

  const items: PromoItem[] = [];
  for (let i = 0; i < botOrders.length; i += CHUNK) {
    const { data, error } = await admin
      .from("order_items")
      .select("*")
      .in("order_id", botOrders.slice(i, i + CHUNK).map((order) => String(order.id)))
      .in("product_id", [...COVER_PRODUCT_IDS]);
    if (error) throw new Error(error.message);
    items.push(...((data || []) as PromoItem[]));
  }

  // Kabak (kategori produk "Kabak") yang DIBELI customer = cross-selling bot. Hanya order Bot WA yang sama dengan
  // cover di atas; baris berharga Rp0 (digratiskan) tidak dihitung. Varian ada di kolom `color` (mis. "Kabak 01").
  const kabakVarian = new Map<string, { units: number; revenue: number }>();
  const kabakOrders = new Set<string>();
  let kabakUnits = 0;
  let kabakRevenue = 0;
  const { data: kabakProducts, error: kabakProductError } = await admin.from("products").select("id").eq("category", "Kabak");
  if (kabakProductError) throw new Error(kabakProductError.message);
  const kabakIds = (kabakProducts || []).map((row) => String(row.id));
  for (let i = 0; kabakIds.length > 0 && i < botOrders.length; i += CHUNK) {
    const { data, error } = await admin
      .from("order_items")
      .select("order_id, product_name, color, quantity, price")
      .in("order_id", botOrders.slice(i, i + CHUNK).map((order) => String(order.id)))
      .in("product_id", kabakIds);
    if (error) throw new Error(error.message);
    for (const row of data || []) {
      const qty = Math.max(0, Number(row.quantity) || 0);
      const price = Math.max(0, Number(row.price) || 0);
      if (qty <= 0 || price <= 0) continue;
      const label = String(row.color || row.product_name || "Kabak").trim() || "Kabak";
      const entry = kabakVarian.get(label) || { units: 0, revenue: 0 };
      entry.units += qty;
      entry.revenue += price * qty;
      kabakVarian.set(label, entry);
      kabakUnits += qty;
      kabakRevenue += price * qty;
      kabakOrders.add(String(row.order_id));
    }
  }

  // Modal per unit: HPP baris bila ada, kalau tidak HPP produk (sama seperti `/api/ops/promo-fch`).
  const { data: productRows } = await admin.from("products").select("id, hpp").in("id", [...COVER_PRODUCT_IDS]);
  const productHpp = new Map<string, number>(
    ((productRows || []) as { id: string; hpp?: number | null }[]).map((row) => [String(row.id), Number(row.hpp) || 0]),
  );
  const hppOf = (item: PromoItem) => {
    const line = Number(item.hpp);
    if (Number.isFinite(line) && line > 0) return line;
    return productHpp.get(String(item.product_id)) || productHpp.get("cover-hanger") || 0;
  };

  // Hari di grafik: bulan berjalan sampai hari ini (WIB), bulan lampau penuh.
  const todayWib = new Date(Date.now() + BIZ_OFFSET_MS);
  const isPartial = month.value === todayWib.toISOString().slice(0, 7);
  const hariBerjalan = isPartial ? todayWib.getUTCDate() : month.daysInMonth;
  const dayKeys = Array.from({ length: hariBerjalan }, (_, i) => `${month.value}-${String(i + 1).padStart(2, "0")}`);

  const report = buildPromoFchReport({
    orders: botOrders,
    items,
    originOf: () => "bot",
    hppOf,
    dayKeys,
    statusLabel,
  });

  // Sisa stok = stok cover seluruh toko yang sama dengan Laporan (stok memang tidak dibedakan per AI). "Perkiraan hari
  // cukup" sengaja null: laju keluar versi AI hanya sebagian kecil pemakaian toko, jadi perkiraannya akan menyesatkan.
  const stok = await Promise.all(
    [VARIAN_THOBE, VARIAN_KOKO].map(async (varian) => {
      try {
        const { data, error } = await admin
          .from("product_variant_stock")
          .select("effective_stock")
          .eq("product_id", "cover-hanger")
          .eq("color", varian)
          .eq("size", "ALL SIZE")
          .maybeSingle();
        const value = Number((data as { effective_stock?: unknown } | null)?.effective_stock);
        return { varian, stok: !error && Number.isFinite(value) ? value : null, perkiraanHari: null as number | null };
      } catch {
        return { varian, stok: null as number | null, perkiraanHari: null as number | null };
      }
    }),
  );

  return {
    period: { month: month.value, label: month.label, isPartial, hariBerjalan },
    ...report,
    stok,
    kabak: {
      units: kabakUnits,
      revenue: kabakRevenue,
      orders: kabakOrders.size,
      perVarian: [...kabakVarian.entries()]
        .map(([varian, value]) => ({ varian, ...value }))
        .sort((a, b) => b.units - a.units || a.varian.localeCompare(b.varian)),
    },
  };
}

/**
 * Kapan WhatsApp paling ramai: TOTAL pesan masuk customer selama bulan itu, per jam (0-23, WIB) dan per hari
 * dalam seminggu (indeks 0 = Minggu). Bahannya baris `wa_inbox` yang sama dengan angka percakapan
 * (bukan grup, bukan yang dilewati bot). Hanya menghitung, tidak mengubah data.
 */
function chatRamai(rows: { created_at?: string | null }[]) {
  const perJam = Array<number>(24).fill(0);
  const perHari = Array<number>(7).fill(0);
  let total = 0;
  for (const row of rows) {
    const time = Date.parse(String(row.created_at || ""));
    if (!Number.isFinite(time)) continue;
    const wib = new Date(time + BIZ_OFFSET_MS);
    perJam[wib.getUTCHours()] += 1;
    perHari[wib.getUTCDay()] += 1;
    total += 1;
  }
  return { perJam, perHari, total };
}

async function periodStats(
  admin: ReturnType<typeof getSupabaseAdmin>,
  month: ReturnType<typeof jakartaMonthBounds>,
  withProducts = false,
) {
  const [rows, closingAi, leadsResult, escalations] = await Promise.all([
    inboxRows(admin, month.startIso, month.endIso),
    closingAiDariLead(admin, month),
    // Leads memakai tanggal bisnis (`leads.tanggal`), sama seperti menu Leads —
    // bukan `created_at`, karena import/paste bisa memasukkan lead bertanggal bulan lalu.
    admin
      .from("leads")
      .select("kontak", { count: "exact" })
      .gte("tanggal", `${month.value}-01`)
      .lte("tanggal", `${month.value}-${String(month.daysInMonth).padStart(2, "0")}`)
      .limit(5000),
    escalationRows(admin, month.startIso, month.endIso),
  ]);
  if (leadsResult.error) throw new Error(leadsResult.error.message);
  const leads = leadsResult.count || 0;

  // Satu rumus untuk semua card: total percakapan unik, AI vs perlu admin, dan
  // lead yang benar-benar berasal dari percakapan WA periode ini.
  const metrics = getAiConversationMetrics({
    senders: rows.map((row) => row.sender as string | null),
    messages: rows.length,
    escalations,
    leadContacts: (leadsResult.data || []).map((row) => row.kontak as string | null),
  });

  const handledSenders = new Set(
    rows
      .filter((row) => String(row.reply_text || "").trim())
      .map((row) => String(row.sender || ""))
      .filter(Boolean),
  );

  const { count: closing, nominal, orderNumbers: closingOrderNumbers } = closingAi;

  // Daftar produk dan rincian cover & hanger hanya untuk bulan yang dipilih (bulan pembanding tidak perlu).
  // Keduanya bergantung pada nomor order closing yang sama tapi tidak saling bergantung: dijalankan bersamaan.
  // Gagal = bagian itu kosong (null), angka lain tetap tampil.
  const [produkTerjual, promoCover] = withProducts
    ? await Promise.all([
        productsSold(admin, closingOrderNumbers).catch((error) => {
          console.error("[AI-PERFORMANCE] Gagal menghitung produk terjual:", error instanceof Error ? error.message : error);
          return null;
        }),
        coverFromClosings(admin, closingOrderNumbers, month).catch((error) => {
          console.error("[AI-PERFORMANCE] Gagal menghitung cover & hanger:", error instanceof Error ? error.message : error);
          return null;
        }),
      ])
    : [null, null];

  const conversations = metrics.conversations;
  const handled = handledSenders.size;
  return {
    conversations,
    messages: metrics.messages,
    handled,
    needsAdmin: metrics.needsAdmin,
    aiHandled: metrics.aiHandled,
    aiShare: metrics.aiShare,
    needsAdminShare: metrics.needsAdminShare,
    leads,
    leadsFromChat: metrics.leadsFromChat,
    leadsFromChatShare: metrics.leadsFromChatShare,
    closing,
    nominal,
    /** Total pesan masuk per jam (WIB) dan per hari dalam seminggu, untuk grafik "Waktu Pelanggan Paling Ramai Menghubungi". */
    chatRamai: chatRamai(rows),
    handledRate: conversations > 0 ? Math.round((handled / conversations) * 1000) / 10 : 0,
    closingRate: conversations > 0 ? Math.round((closing / conversations) * 1000) / 10 : 0,
    /** Produk dari order closing bot yang dihitung (hanya bulan terpilih); null = tidak dimuat/gagal. */
    produkTerjual,
    /** Rincian cover & hanger dari order closing yang dihitung (hanya bulan terpilih); null = tidak dimuat/gagal. */
    promoCover,
  };
}

export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();

  try {
    const admin = getSupabaseAdmin();
    const month = jakartaMonthBounds(new URL(req.url).searchParams.get("month"));
    const previous = jakartaMonthBounds(previousMonth(month.value));
    const [currentStats, previousStats] = await Promise.all([
      periodStats(admin, month, true),
      periodStats(admin, previous),
    ]);

    return NextResponse.json({
      period: { value: month.value, label: month.label },
      previousPeriod: { value: previous.value, label: previous.label },
      stats: {
        ...currentStats,
        growth: {
          conversations: growth(currentStats.conversations, previousStats.conversations),
          handled: growth(currentStats.handled, previousStats.handled),
          leads: growth(currentStats.leads, previousStats.leads),
          closing: growth(currentStats.closing, previousStats.closing),
          nominal: growth(currentStats.nominal, previousStats.nominal),
        },
      },
      previous: previousStats,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Gagal memuat performa AI.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
