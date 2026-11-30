import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Laporan "Transaksi dari Leads" per bulan LEAD MASUK.
 *
 * Satu sumber untuk tab di Laporan Leads, CSV, dan halaman ringkasan PDF. Hanya membaca.
 * - Bulan = bulan `leads.tanggal` (sama dengan halaman Laporan Leads; sebagian lead diimpor, jadi
 *   `created_at` tidak dipakai).
 * - Transaksi = lead `closing` yang tertaut ke order (`leads.order_id`).
 * - Jeda = selisih HARI KALENDER (WIB) dari tanggal lead ke tanggal order dibuat. Lead yang dicatat
 *   setelah ordernya (toleransi 24 jam di ops-lead-sync) dihitung 0.
 * - Closing tanpa order tertaut tetap dihitung closing, tapi jedanya kosong dan tidak masuk rata-rata.
 */

export interface LeadTransaksiRow {
  tanggal: string;
  jam: string | null;
  kontak: string | null;
  sumber: string | null;
  pic: string | null;
  nominal: number;
  orderNumber: string | null;
  tanggalOrder: string | null;
  /** Hari kalender lead → order; null = belum ada data (tidak tertaut / order tak terbaca). */
  jeda: number | null;
}

export interface LeadTransaksiBucket {
  key: "sama" | "1-3" | "4-7" | "8+";
  label: string;
  count: number;
}

export interface LeadTransaksiReport {
  bulan: string;
  leads: number;
  closing: number;
  tertaut: number;
  tanpaTautan: number;
  batal: number;
  nominal: number;
  jedaRata: number | null;
  jedaMedian: number | null;
  sebaran: LeadTransaksiBucket[];
  rows: LeadTransaksiRow[];
}

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const PAGE_SIZE = 1000;
const MAX_ROWS = 20000;
const ID_CHUNK = 150;

const wibDate = (iso: string) => new Date(new Date(iso).getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);
const dayDiff = (from: string, to: string) =>
  Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000));

export function bucketOf(jeda: number): LeadTransaksiBucket["key"] {
  if (jeda <= 0) return "sama";
  if (jeda <= 3) return "1-3";
  if (jeda <= 7) return "4-7";
  return "8+";
}

const BUCKET_LABEL: Record<LeadTransaksiBucket["key"], string> = {
  sama: "Hari yang sama",
  "1-3": "1–3 hari",
  "4-7": "4–7 hari",
  "8+": "Lebih dari 7 hari",
};

interface LeadDb {
  tanggal: string;
  jam: string | null;
  kontak: string | null;
  sumber: string | null;
  pic: string | null;
  status: string | null;
  nominal: number | null;
  order_id: string | null;
  order_number: string | null;
}
interface OrderDb {
  id: string;
  order_number: string | null;
  created_at: string;
  status: string | null;
}

/** Murni (tanpa database) supaya mudah diuji. */
export function buildLeadTransaksi(bulan: string, leads: LeadDb[], orders: OrderDb[]): LeadTransaksiReport {
  const orderById = new Map(orders.map((o) => [String(o.id), o]));
  const closingLeads = leads.filter((l) => l.status === "closing");

  const rows: LeadTransaksiRow[] = closingLeads.map((l) => {
    const order = l.order_id ? orderById.get(String(l.order_id)) : undefined;
    const tanggalOrder = order ? wibDate(order.created_at) : null;
    return {
      tanggal: l.tanggal,
      jam: l.jam,
      kontak: l.kontak,
      sumber: l.sumber,
      pic: l.pic,
      nominal: Math.round(Number(l.nominal) || 0),
      orderNumber: order?.order_number || l.order_number || null,
      tanggalOrder,
      jeda: tanggalOrder ? dayDiff(l.tanggal, tanggalOrder) : null,
    };
  });
  rows.sort((a, b) => b.tanggal.localeCompare(a.tanggal) || String(b.jam || "").localeCompare(String(a.jam || "")));

  const jedas = rows.map((r) => r.jeda).filter((j): j is number => j !== null).sort((a, b) => a - b);
  const mid = Math.floor(jedas.length / 2);
  const median = jedas.length === 0 ? null : jedas.length % 2 ? jedas[mid] : (jedas[mid - 1] + jedas[mid]) / 2;

  const counts: Record<LeadTransaksiBucket["key"], number> = { sama: 0, "1-3": 0, "4-7": 0, "8+": 0 };
  jedas.forEach((j) => (counts[bucketOf(j)] += 1));

  return {
    bulan,
    leads: leads.length,
    closing: rows.length,
    tertaut: jedas.length,
    tanpaTautan: rows.length - jedas.length,
    batal: leads.filter((l) => l.status === "batal").length,
    nominal: rows.reduce((s, r) => s + r.nominal, 0),
    jedaRata: jedas.length ? jedas.reduce((s, j) => s + j, 0) / jedas.length : null,
    jedaMedian: median,
    sebaran: (Object.keys(counts) as LeadTransaksiBucket["key"][]).map((key) => ({ key, label: BUCKET_LABEL[key], count: counts[key] })),
    rows,
  };
}

export async function loadLeadTransaksi(admin: SupabaseClient, bulan: string): Promise<LeadTransaksiReport> {
  const [y, m] = bulan.split("-").map(Number);
  const start = `${bulan}-01`;
  const end = `${bulan}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;

  const leads: LeadDb[] = [];
  for (let offset = 0; offset < MAX_ROWS; offset += PAGE_SIZE) {
    const { data, error } = await admin
      .from("leads")
      .select("tanggal, jam, kontak, sumber, pic, status, nominal, order_id, order_number")
      .gte("tanggal", start)
      .lte("tanggal", end)
      .order("tanggal", { ascending: true })
      .order("jam", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const batch = (data as LeadDb[]) || [];
    leads.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }

  const ids = [...new Set(leads.filter((l) => l.status === "closing" && l.order_id).map((l) => String(l.order_id)))];
  const orders: OrderDb[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const { data, error } = await admin
      .from("orders")
      .select("id, order_number, created_at, status")
      .in("id", ids.slice(i, i + ID_CHUNK));
    if (error) throw new Error(error.message);
    orders.push(...((data as OrderDb[]) || []));
  }

  return buildLeadTransaksi(bulan, leads, orders);
}
