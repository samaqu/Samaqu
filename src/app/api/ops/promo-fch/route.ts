import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isOpsAdmin, unauthorized } from "@/lib/ops-auth";
import { BIZ_OFFSET_MS, jakartaMonthBounds } from "@/lib/ops-followup";
import { isValidSaleOrder } from "@/lib/best-sellers";
import { normalizeLeadPhone } from "@/lib/ops-lead-sync";
import { OPEN_ORDER_SOURCE_KEY, PROMO_FCH_SOURCE_KEY, orderSourceKey, statusLabel } from "@/lib/transaksi";
import {
  buildPromoFchReport,
  hitungCrossSelling,
  COVER_PRODUCT_IDS,
  perkiraanHariCukup,
  VARIAN_KOKO,
  VARIAN_THOBE,
  type PromoDraft,
  type PromoItem,
  type PromoOrder,
  type PromoOrigin,
} from "@/lib/promo-fch-report";

/**
 * Kartu "Promo Free Cover Hanger" di Laporan Office: berapa cover hanger gratis yang keluar pada satu BULAN (WIB),
 * dipecah per asal (Bot WA / Input admin / Website), per varian, per hari, plus sisa stok dan jumlah draft yang
 * masih menunggu review. HANYA MEMBACA; tidak mengubah data apa pun.
 *
 * - Yang dihitung "keluar" hanya pesanan sah (diproses/dikirim/selesai); batal dan belum bayar tidak masuk.
 * - Aturan gratis vs dibeli = aturan "Rincian Biaya Free Gift" di `/api/ops/laporan` (lihat `lib/promo-fch-report`).
 * - Asal BOT = pesanan yang lahir dari draft bot (`order_drafts.ai_note` "Draft dari chat WA") lalu disetujui admin
 *   (`approved_order_number`). Bot dan input admin sama-sama bersumber "whatsapp" di `orders.source`, jadi
 *   pembedanya jejak draft itu. Website = promo website (FCH-), pesanan website, dan Open Order.
 */

export const dynamic = "force-dynamic";

const CHUNK = 120;

/** Nama PIC dirapikan: "agent" dan "Agent" sama; huruf pertama besar. Kosong = tidak ada PIC. */
function rapikanPic(value: string | null | undefined): string {
  const nama = String(value ?? "").trim().replace(/s+/g, " ");
  if (!nama) return "";
  if (nama.toLowerCase() === "agent") return "Agent (Bot WA)";
  return nama === nama.toLowerCase() ? nama.charAt(0).toUpperCase() + nama.slice(1) : nama;
}
const COVER_PRODUCT_ID = "cover-hanger";
const COVER_SIZE = "ALL SIZE";

type Admin = ReturnType<typeof getSupabaseAdmin>;

async function chunked<T, R>(values: T[], size: number, run: (part: T[]) => Promise<R[]>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < values.length; i += size) out.push(...(await run(values.slice(i, i + size))));
  return out;
}

async function readCoverStock(admin: Admin, color: string): Promise<number | null> {
  try {
    const { data, error } = await admin
      .from("product_variant_stock")
      .select("effective_stock")
      .eq("product_id", COVER_PRODUCT_ID)
      .eq("color", color)
      .eq("size", COVER_SIZE)
      .maybeSingle();
    const value = Number((data as { effective_stock?: unknown } | null)?.effective_stock);
    return !error && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();
  const admin = getSupabaseAdmin();

  try {
    const now = new Date();
    const bounds = jakartaMonthBounds(new URL(req.url).searchParams.get("month"), now);
    const thisMonth = jakartaMonthBounds(null, now);
    const isPartial = bounds.value === thisMonth.value;

    // Hari yang ditampilkan di grafik: bulan berjalan sampai hari ini (WIB), bulan lampau penuh.
    const todayWib = new Date(now.getTime() + BIZ_OFFSET_MS);
    const hariBerjalan = isPartial ? todayWib.getUTCDate() : bounds.daysInMonth;
    const dayKeys = Array.from({ length: hariBerjalan }, (_, i) => `${bounds.value}-${String(i + 1).padStart(2, "0")}`);

    const { data: orderRows, error: orderError } = await admin
      .from("orders")
      .select("id, order_number, status, source, discount, customer_name, customer_whatsapp, created_at")
      .gte("created_at", bounds.startIso)
      .lt("created_at", bounds.endIso)
      .limit(5000);
    if (orderError) throw new Error(orderError.message);
    const orders = ((orderRows || []) as (PromoOrder & { source?: string | null; customer_whatsapp?: string | null })[]).filter((order) =>
      isValidSaleOrder(order.status),
    );

    const items = await chunked(
      orders.map((order) => String(order.id)),
      CHUNK,
      async (part) => {
        const { data, error } = await admin
          .from("order_items")
          .select("*")
          .in("order_id", part)
          .in("product_id", [...COVER_PRODUCT_IDS]);
        if (error) throw new Error(error.message);
        return (data || []) as PromoItem[];
      },
    );

    // Kabak yang dibeli customer (cross-selling): semua produk berkategori Kabak, dibaca sama seperti cover.
    const { data: kabakProducts } = await admin.from("products").select("id").eq("category", "Kabak");
    const kabakIds = ((kabakProducts || []) as { id: string }[]).map((row) => String(row.id));
    const kabakItems = kabakIds.length
      ? await chunked(
          orders.map((order) => String(order.id)),
          CHUNK,
          async (part) => {
            const { data, error } = await admin.from("order_items").select("*").in("order_id", part).in("product_id", kabakIds);
            if (error) throw new Error(error.message);
            return (data || []) as PromoItem[];
          },
        )
      : [];

    // Modal per unit: HPP baris bila ada, kalau tidak HPP produk (id add-on lama memakai HPP produk cover).
    const { data: productRows } = await admin.from("products").select("id, hpp").in("id", [...COVER_PRODUCT_IDS]);
    const productHpp = new Map<string, number>(
      ((productRows || []) as { id: string; hpp?: number | null }[]).map((row) => [String(row.id), Number(row.hpp) || 0]),
    );
    const hppOf = (item: PromoItem) => {
      const line = Number(item.hpp);
      if (Number.isFinite(line) && line > 0) return line;
      return productHpp.get(String(item.product_id)) || productHpp.get(COVER_PRODUCT_ID) || 0;
    };

    // Asal BOT: nomor pesanan yang lahir dari draft bot.
    const idsWithCover = new Set([...items, ...kabakItems].map((item) => String(item.order_id)));
    const numbersWithCover = orders
      .filter((order) => idsWithCover.has(String(order.id)))
      .map((order) => String(order.order_number || ""))
      .filter(Boolean);
    const botRows = await chunked(numbersWithCover, CHUNK, async (part) => {
      const { data, error } = await admin
        .from("order_drafts")
        .select("approved_order_number, ai_note")
        .in("approved_order_number", part)
        .ilike("ai_note", "Draft dari chat WA%");
      if (error) throw new Error(error.message);
      return (data || []) as { approved_order_number?: string | null }[];
    });
    const botNumbers = new Set(botRows.map((row) => String(row.approved_order_number || "")));

    const originOf = (order: PromoOrder & { source?: string | null }): PromoOrigin => {
      const key = orderSourceKey(order);
      if (key === PROMO_FCH_SOURCE_KEY || key === OPEN_ORDER_SOURCE_KEY || key === "website") return "website";
      return botNumbers.has(String(order.order_number || "")) ? "bot" : "admin";
    };

    // Draft yang masih menunggu review (antrean saat ini, bukan per bulan).
    const { data: draftRows } = await admin
      .from("order_drafts")
      .select("id, created_at, payload")
      .eq("status", "pending")
      .limit(500);

    const [stokThobe, stokKoko] = await Promise.all([readCoverStock(admin, VARIAN_THOBE), readCoverStock(admin, VARIAN_KOKO)]);
    const stokMentah = [
      { varian: VARIAN_THOBE, stok: stokThobe },
      { varian: VARIAN_KOKO, stok: stokKoko },
    ];

    const report = buildPromoFchReport({
      orders,
      items,
      originOf,
      hppOf,
      drafts: (draftRows || []) as PromoDraft[],
      dayKeys,
      statusLabel,
    });

    // Perkiraan dihitung PER VARIAN (stok varian itu / rata-rata keluar per hari varian itu), bukan stok gabungan.
    const stok = stokMentah.map((row) => ({
      ...row,
      perkiraanHari: perkiraanHariCukup(
        row.stok,
        report.perVarian.find((item) => item.varian === row.varian)?.gratis ?? 0,
        hariBerjalan,
      ),
    }));
    const hariTerdekat = stok
      .filter((row) => row.perkiraanHari !== null)
      .sort((a, b) => (a.perkiraanHari as number) - (b.perkiraanHari as number))[0];

    // Cross-selling per PENJUAL: PIC lead yang tersambung ke pesanan (leads.order_number / order_id).
    // Tanpa lead: Website untuk pesanan website, Agent untuk draft bot, selain itu "Belum ada PIC".
    const orderIdsCross = new Set([...items, ...kabakItems].map((item) => String(item.order_id)));
    const crossOrders = orders.filter((order) => orderIdsCross.has(String(order.id)));
    const picByOrder = new Map<string, string>();
    const bacaLead = async (kolom: "order_number" | "order_id", nilai: string[]) => {
      const rows = await chunked(nilai, CHUNK, async (part) => {
        const { data, error } = await admin.from("leads").select("order_number, order_id, pic, created_at").in(kolom, part);
        if (error) throw new Error(error.message);
        return (data || []) as { order_number?: string | null; order_id?: string | null; pic?: string | null; created_at?: string | null }[];
      });
      return rows;
    };
    const leadRows = [
      ...(await bacaLead("order_number", crossOrders.map((order) => String(order.order_number || "")).filter(Boolean))),
      ...(await bacaLead("order_id", crossOrders.map((order) => String(order.id)))),
    ].sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || ""))); // lead terbaru menang
    const picOrderNumber = new Map<string, string>();
    const picOrderId = new Map<string, string>();
    for (const lead of leadRows) {
      const pic = rapikanPic(lead.pic);
      if (!pic) continue;
      if (lead.order_number) picOrderNumber.set(String(lead.order_number), pic);
      if (lead.order_id) picOrderId.set(String(lead.order_id), pic);
    }
    for (const order of crossOrders) {
      const pic = picOrderNumber.get(String(order.order_number || "")) || picOrderId.get(String(order.id));
      if (pic) picByOrder.set(String(order.id), pic);
    }
    // Repeat order: lead cuma menyimpan 1 nomor pesanan, jadi sisanya dicari lewat nomor WA (lead terbaru menang).
    const tanpaPic = crossOrders.filter((order) => !picByOrder.has(String(order.id)) && originOf(order) !== "website");
    const hpOf = (order: (typeof crossOrders)[number]) => normalizeLeadPhone(order.customer_whatsapp);
    const kontakVarian = [...new Set(tanpaPic.map(hpOf).filter(Boolean))].flatMap((hp) => [hp, `0${hp}`, `62${hp}`, `+62${hp}`]);
    const leadByHp = await chunked(kontakVarian, CHUNK, async (part) => {
      const { data, error } = await admin.from("leads").select("kontak, pic, created_at").in("kontak", part);
      if (error) throw new Error(error.message);
      return (data || []) as { kontak?: string | null; pic?: string | null; created_at?: string | null }[];
    });
    const picHp = new Map<string, string>();
    for (const lead of leadByHp.sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")))) {
      const pic = rapikanPic(lead.pic);
      if (pic) picHp.set(normalizeLeadPhone(lead.kontak), pic);
    }
    for (const order of tanpaPic) {
      const pic = picHp.get(hpOf(order));
      if (pic) picByOrder.set(String(order.id), pic);
    }
    const crossSelling = hitungCrossSelling({
      orders,
      coverItems: items,
      kabakItems,
      labelOf: (order) => {
        if (originOf(order) === "website") return "Website";
        const pic = picByOrder.get(String(order.id));
        if (pic) return pic;
        return originOf(order) === "bot" ? "Agent (Bot WA)" : "Belum ada PIC";
      },
    });

    return NextResponse.json({
      period: { month: bounds.value, label: bounds.label, isPartial, hariBerjalan },
      ...report,
      crossSelling,
      stok,
      // Varian yang paling cepat habis (kira-kira), untuk peringatan di kartu.
      terdekat: hariTerdekat ? { varian: hariTerdekat.varian, hari: hariTerdekat.perkiraanHari } : null,
    });
  } catch (error) {
    console.error("[OPS] promo-fch GET:", error);
    return NextResponse.json({ error: "Gagal memuat promo free cover hanger" }, { status: 500 });
  }
}
