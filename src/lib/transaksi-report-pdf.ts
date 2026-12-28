/**
 * Laporan Transaksi → PDF (A4 portrait, vektor, font Inter ter-embed).
 *
 * Dipakai endpoint `GET /api/ops/transaksi/report?bulan=YYYY-MM` (tombol "Export PDF" di menu Transaksi,
 * panel admin dan dashboard office memakai halaman yang sama).
 *
 * Isi: penjualan per hari, rincian per minggu, sumber, produk per series, ukuran per produk, hal yang perlu
 * diperhatikan, lalu kesimpulan di paling bawah. Tanpa daftar pesanan (keputusan Surya 28 Des 2026): ada di menu Transaksi.
 *
 * Aturan hitung SAMA dengan kartu di menu Transaksi (`@/lib/transaksi`): transaksi diakui = status diproses /
 * dikirim / selesai (belum bayar dan dibatalkan tidak dihitung), omset = total − ongkir. Modul ini hanya
 * membaca, tidak menulis apa pun.
 *
 * Gaya mengikuti laporan kerja admin (hitam putih, bagian bernomor). Helper gambar dari `leads-report-pdf.ts`.
 */

import { PDFDocument, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { SALE_STATUSES, orderRevenue } from "@/lib/transaksi";
import { isPaketItem, variantName } from "@/lib/item-label";
import {
  CW,
  FOOTER_TOP,
  FOOTER_Y,
  MARGIN,
  PAGE_H,
  PAGE_W,
  fitSize,
  generatedAtID,
  hex,
  hline,
  loadReportFonts,
  nfmt,
  rrect,
  text,
  textCenter,
  textRight,
  wrap,
  type Ctx,
  type ReportFonts,
} from "@/lib/leads-report-pdf";

/* ────────────────────────────── tipe data ────────────────────────────── */

export interface TxItem {
  product_name?: string | null;
  series?: string | null;
  kain?: string | null;
  color?: string | null;
  size?: string | null;
  quantity?: number | null;
}

export interface TxOrder {
  order_number?: string | null;
  created_at?: string | null;
  date_wib?: string | null;
  customer_name?: string | null;
  status?: string | null;
  total?: number | null;
  shipping_cost?: number | null;
  is_preorder?: boolean | null;
  preorder_dp_amount?: number | null;
  preorder_settled_at?: string | null;
  source_label?: string | null;
  preorder_waiting?: boolean | null;
  /** Sisa tagihan PO yang baru DP (0 kalau lunas). */
  balance_due?: number | null;
  items?: TxItem[] | null;
}

export interface TransaksiReportInput {
  /** YYYY-MM */
  month: string;
  orders: TxOrder[];
  now?: Date;
  fonts?: ReportFonts;
}

export type GroupKind = "series" | "paket" | "jasa";

export interface SoldLine {
  group: string;
  kind: GroupKind;
  product: string;
  kain: string;
  size: string;
  qty: number;
}

export interface ProductRow {
  product: string;
  kain: string;
  sizes: Record<string, number>;
  qty: number;
}

export interface ProductGroup {
  name: string;
  kind: GroupKind;
  qty: number;
  rows: ProductRow[];
}

export interface TransaksiSummary {
  month: string;
  monthLabel: string;
  sold: number;
  unpaid: number;
  cancelled: number;
  revenue: number;
  pcs: number;
  averageOrder: number;
  groups: ProductGroup[];
  sizeTotals: { size: string; qty: number }[];
  sizeColumns: string[];
  sources: { name: string; count: number }[];
}

/* ────────────────────────────── normalisasi item ────────────────────────────── */

const MONTHS_ID = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

const clean = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const escapeRe = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const SIZE_ORDER = ["XS", "S", "M", "L", "XL", "XXL", "3XL", "4XL", "5XL"];
const ALL_SIZE = "ALL SIZE";

/** Data item lama dan baru berbeda format ("Size M" vs "M"), jadi disamakan dulu. */
export function normalizeSize(item: TxItem): string {
  const raw = clean(item.size).replace(/^size\s+/i, "").toUpperCase();
  if (!raw || raw === ALL_SIZE || raw === "ALLSIZE") return ALL_SIZE;
  return raw === "XXXL" ? "3XL" : raw;
}

function kainOf(item: TxItem): string {
  const direct = clean(item.kain).replace(/^kain\s+/i, "");
  if (direct) return direct.toUpperCase();
  const m = /kain\s*[:\-]?\s*([a-z0-9][a-z0-9.-]*)/i.exec(`${clean(item.color)} ${clean(item.product_name)}`);
  return m ? m[1].toUpperCase() : "";
}

/**
 * Satu item pesanan → satu baris "terjual" yang rapi: kelompok (series), nama produk, kain, ukuran, qty.
 *  - Jasa, Kabak, Cover & Hanger punya kelompok sendiri (bukan series).
 *  - Thobe: series dari kolom `series`, atau dibaca dari nama lama ("… Jiharkah Series …", "… — Jiharkah").
 *  - Kandora (tanpa series) jadi kelompok "Kandora".
 */
export function normalizeItem(item: TxItem): SoldLine {
  const qty = Math.max(0, Math.round(Number(item.quantity) || 0));
  const name = clean(item.product_name);
  const size = normalizeSize(item);
  const kain = kainOf(item);

  if (/^jasa\b/i.test(name)) return { group: "Jasa", kind: "jasa", product: name, kain: "", size: ALL_SIZE, qty };

  if (isPaketItem(item)) {
    const isKabak = /kabak/i.test(name) || /kabak/i.test(clean(item.color));
    const variant = variantName(item.color);
    return {
      group: isKabak ? "Kabak" : "Cover & Hanger",
      kind: "paket",
      product: variant || name || "Produk",
      kain: "",
      size: ALL_SIZE,
      qty,
    };
  }

  let series = clean(item.series).replace(/\s*series\s*$/i, "");
  if (!series) {
    const dash = /\s[—–-]\s*([A-Za-z]+)\s*$/.exec(name);
    const word = /\b([A-Za-z]+)\s+Series\b/i.exec(name);
    series = dash?.[1] || word?.[1] || "";
  }

  let product = name
    .replace(/\(\s*kain[^)]*\)/gi, "")
    .replace(/\(\s*tanpa[^)]*\)/gi, "")
    .replace(/\bsize\s*[a-z0-9]+\b/gi, "");
  if (series) {
    product = product
      .replace(new RegExp(`\\s[—–-]\\s*${escapeRe(series)}\\s*$`, "i"), "")
      .replace(new RegExp(`\\b${escapeRe(series)}\\b`, "i"), "")
      .replace(/\bseries\b/i, "");
  }
  product = clean(product) || name || "Produk";

  // Tanpa series: kelompokkan menurut jenis produknya (kata pertama nama), mis. "Kandora …", "Koko …".
  const group = series || /^([A-Za-z]+)\s+\S/.exec(name)?.[1] || "Tanpa series";
  return { group, kind: "series", product, kain, size, qty };
}

const wibMonthOf = (o: TxOrder) => String(o.date_wib || "").slice(0, 7);

/** Hitung seluruh ringkasan bulan dari daftar pesanan (format keluaran `/api/ops/transaksi`). */
export function summarizeTransaksi(month: string, orders: TxOrder[]): TransaksiSummary {
  const m = /^(\d{4})-(\d{2})$/.exec(month || "");
  const monthLabel = m ? `${MONTHS_ID[Number(m[2]) - 1]} ${m[1]}` : month;

  const sold = orders.filter((o) => SALE_STATUSES.includes(String(o.status || "").toLowerCase()));
  const unpaid = orders.filter((o) => String(o.status || "").toLowerCase() === "pending").length;
  const cancelled = orders.filter((o) => String(o.status || "").toLowerCase() === "dibatalkan").length;
  const revenue = sold.reduce((t, o) => t + orderRevenue(o), 0);

  const groups = new Map<string, ProductGroup>();
  const sizeTotals = new Map<string, number>();
  const sources = new Map<string, number>();
  let pcs = 0;

  for (const o of sold) {
    const src = clean(o.source_label) || "Tidak diketahui";
    sources.set(src, (sources.get(src) || 0) + 1);
    for (const item of o.items || []) {
      const line = normalizeItem(item);
      if (line.qty <= 0) continue;
      pcs += line.qty;
      let g = groups.get(line.group);
      if (!g) {
        g = { name: line.group, kind: line.kind, qty: 0, rows: [] };
        groups.set(line.group, g);
      }
      g.qty += line.qty;
      let row = g.rows.find((r) => r.product === line.product && r.kain === line.kain);
      if (!row) {
        row = { product: line.product, kain: line.kain, sizes: {}, qty: 0 };
        g.rows.push(row);
      }
      row.sizes[line.size] = (row.sizes[line.size] || 0) + line.qty;
      row.qty += line.qty;
      if (line.kind === "series") sizeTotals.set(line.size, (sizeTotals.get(line.size) || 0) + line.qty);
    }
  }

  // Urutan kelompok: series/kandora terbanyak dulu, lalu Cover & Hanger, Kabak, Jasa di akhir.
  const rank = (g: ProductGroup) => (g.kind === "series" ? 0 : g.name === "Cover & Hanger" ? 1 : g.name === "Kabak" ? 2 : 3);
  const ordered = [...groups.values()].sort((a, b) => rank(a) - rank(b) || b.qty - a.qty || a.name.localeCompare(b.name));
  ordered.forEach((g) => g.rows.sort((a, b) => b.qty - a.qty || a.product.localeCompare(b.product) || a.kain.localeCompare(b.kain)));

  // Kolom ukuran = ukuran yang benar-benar ada, urut XS→5XL, lalu ukuran lain, ALL SIZE di ujung.
  const present = new Set<string>();
  ordered.forEach((g) => g.rows.forEach((r) => Object.keys(r.sizes).forEach((s) => present.add(s))));
  const sizeColumns = [
    ...SIZE_ORDER.filter((s) => present.has(s)),
    ...[...present].filter((s) => !SIZE_ORDER.includes(s) && s !== ALL_SIZE).sort(),
    ...(present.has(ALL_SIZE) ? [ALL_SIZE] : []),
  ];

  const sizeList = [...sizeTotals.entries()]
    .map(([size, qty]) => ({ size, qty }))
    .sort((a, b) => {
      const ia = SIZE_ORDER.indexOf(a.size);
      const ib = SIZE_ORDER.indexOf(b.size);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.size.localeCompare(b.size);
    });

  return {
    month,
    monthLabel,
    sold: sold.length,
    unpaid,
    cancelled,
    revenue,
    pcs,
    averageOrder: sold.length > 0 ? revenue / sold.length : 0,
    groups: ordered,
    sizeTotals: sizeList,
    sizeColumns,
    sources: [...sources.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
  };
}

export function transaksiReportFileName(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month || "");
  return `Laporan-Transaksi-SAMAQU-${m ? `${MONTHS_ID[Number(m[2]) - 1]}-${m[1]}` : month}.pdf`;
}

/* ────────────────────────────── gambar ────────────────────────────── */

const BLACK = "#000000";
const INK = "#111111";
const TEXT = "#333333";
const SUB = "#777777";
const RULE = "#dddddd";

const rp = (n: number) => `Rp${nfmt(Math.round(n))}`;
const persen = (n: number, total: number) => (total <= 0 ? "-" : n > 0 && n / total < 0.005 ? "<1%" : `${Math.round((n / total) * 100)}%`);
const statusOf = (o: TxOrder) => String(o.status || "").toLowerCase();
const diakui = (o: TxOrder) => SALE_STATUSES.includes(statusOf(o));
const pcsOf = (o: TxOrder) => (o.items || []).reduce((n, it) => n + normalizeItem(it).qty, 0);
const jumlah = <T,>(list: T[], f: (v: T) => number) => list.reduce((n, v) => n + f(v), 0);

const ellipsize = (font: PDFFont, value: string, size: number, max: number): string => {
  const v = clean(value);
  if (font.widthOfTextAtSize(v, size) <= max) return v;
  let out = v;
  while (out.length > 1 && font.widthOfTextAtSize(`${out}…`, size) > max) out = out.slice(0, -1);
  return `${out.trimEnd()}…`;
};

/** Teks kecil berjarak antar huruf (gaya label laporan kerja). */
function spaced(page: PDFPage, font: PDFFont, value: string, o: { x: number; y: number; size: number; gap: number; color: string }) {
  let x = o.x;
  for (const ch of value) {
    text(page, font, ch, { x, y: o.y, size: o.size, color: o.color });
    x += font.widthOfTextAtSize(ch, o.size) + o.gap;
  }
}
const spacedWidth = (font: PDFFont, value: string, size: number, gap: number) => font.widthOfTextAtSize(value, size) + gap * (value.length - 1);

/** Pindah halaman kalau sisa ruang kurang dari `need`. Mengembalikan true kalau halaman baru dibuat. */
function ensure(ctx: Ctx, need: number): boolean {
  if (ctx.y - need >= FOOTER_TOP - 8) return false;
  ctx.page = ctx.doc.addPage([PAGE_W, PAGE_H]);
  ctx.y = PAGE_H - 40;
  return true;
}

let nomorBagian = 0;
/** Judul bagian bernomor + satu baris penjelasan. `need` = tinggi isi minimal yang harus ikut di halaman yang sama. */
function bagian(ctx: Ctx, judul: string, keterangan: string, need: number) {
  const lines = wrap(keterangan, ctx.regular, 7.6, CW);
  const h = 24 + lines.length * 10 + 6;
  if (nomorBagian > 0) ctx.y -= 24;
  ensure(ctx, h + need);
  nomorBagian += 1;
  const cy = ctx.y - 8.5;
  ctx.page.drawCircle({ x: MARGIN + 8.5, y: cy, size: 8.5, color: hex(BLACK) });
  textCenter(ctx.page, ctx.bold, String(nomorBagian), { center: MARGIN + 8.5, y: cy - 2.9, size: 8, color: "#ffffff" });
  text(ctx.page, ctx.bold, judul, { x: MARGIN + 24, y: cy - 4.6, size: 13, color: INK });
  ctx.y -= 24;
  for (const l of lines) {
    text(ctx.page, ctx.regular, l, { x: MARGIN, y: ctx.y - 7.5, size: 7.6, color: SUB });
    ctx.y -= 10;
  }
  ctx.y -= 6;
}

/* ── tabel ── */

interface Kolom {
  judul: string;
  w: number;
  rata?: "kiri" | "kanan" | "tengah";
}
type Sel = string | { t: string; bold?: boolean; color?: string };

const HEAD_H = 17;
const ROW_H = 17;

function sel(ctx: Ctx, k: Kolom, x: number, base: number, v: Sel, size: number, o: { bold?: boolean; color?: string }) {
  const s = typeof v === "string" ? { t: v } : v;
  const font = (s as { bold?: boolean }).bold ?? o.bold ? ctx.bold : ctx.regular;
  const color = (s as { color?: string }).color || o.color || INK;
  const isi = ellipsize(font, s.t, size, k.w - 8);
  if (k.rata === "kanan") textRight(ctx.page, font, isi, { right: x + k.w - 5, y: base, size, color });
  else if (k.rata === "tengah") textCenter(ctx.page, font, isi, { center: x + k.w / 2, y: base, size, color });
  else text(ctx.page, font, isi, { x: x + 5, y: base, size, color });
}

function kepalaTabel(ctx: Ctx, kolom: Kolom[]) {
  rrect(ctx.page, { x: MARGIN, y: ctx.y - HEAD_H, w: CW, h: HEAD_H, fill: BLACK });
  let x = MARGIN;
  for (const k of kolom) {
    const v = k.judul.toUpperCase();
    const w = spacedWidth(ctx.bold, v, 6, 0.6);
    const sx = k.rata === "kanan" ? x + k.w - 5 - w : k.rata === "tengah" ? x + (k.w - w) / 2 : x + 5;
    spaced(ctx.page, ctx.bold, v, { x: sx, y: ctx.y - 10.7, size: 6, gap: 0.6, color: "#ffffff" });
    x += k.w;
  }
  ctx.y -= HEAD_H;
}

function barisTabel(ctx: Ctx, kolom: Kolom[], isi: Sel[], o: { bold?: boolean; color?: string; fill?: string; garis?: string; tebal?: number; h?: number } = {}) {
  const h = o.h ?? ROW_H;
  if (o.fill) rrect(ctx.page, { x: MARGIN, y: ctx.y - h, w: CW, h, fill: o.fill });
  const base = ctx.y - h / 2 - 2.8;
  let x = MARGIN;
  kolom.forEach((k, i) => {
    sel(ctx, k, x, base, isi[i] ?? "", 8, o);
    x += k.w;
  });
  ctx.y -= h;
  hline(ctx.page, ctx.y, MARGIN, MARGIN + CW, o.garis || RULE, o.tebal || 0.6);
}

function barisTotal(ctx: Ctx, kolom: Kolom[], isi: Sel[]) {
  hline(ctx.page, ctx.y, MARGIN, MARGIN + CW, BLACK, 1.2);
  barisTabel(ctx, kolom, isi, { bold: true, garis: "#ffffff" });
}

/** Tabel sederhana: kepala diulang di halaman lanjutan, baris total tidak pernah sendirian di halaman baru. */
function tabel(ctx: Ctx, kolom: Kolom[], baris: Sel[][], total?: Sel[]) {
  kepalaTabel(ctx, kolom);
  baris.forEach((b, i) => {
    if (ensure(ctx, ROW_H * (total && i === baris.length - 1 ? 2 : 1))) kepalaTabel(ctx, kolom);
    barisTabel(ctx, kolom, b);
  });
  if (total) barisTotal(ctx, kolom, total);
}

/* ── kepala laporan ── */

function drawHeader(ctx: Ctx, s: TransaksiSummary, dibuat: string, berjalan: boolean) {
  const page = ctx.page;
  const H = 196;
  rrect(page, { x: 0, y: PAGE_H - H, w: PAGE_W, h: H, fill: BLACK });
  spaced(page, ctx.bold, "SAMAQU", { x: MARGIN, y: PAGE_H - 36, size: 10, gap: 4, color: "#ffffff" });
  const pil = berjalan ? "BULAN BERJALAN" : "LAPORAN BULANAN";
  const pw = spacedWidth(ctx.bold, pil, 6.4, 1.5) + 18;
  rrect(page, { x: MARGIN + CW - pw, y: PAGE_H - 40, w: pw, h: 15, r: 7.5, border: "#ffffff", borderWidth: 0.9 });
  spaced(page, ctx.bold, pil, { x: MARGIN + CW - pw + 9, y: PAGE_H - 34.8, size: 6.4, gap: 1.5, color: "#ffffff" });
  spaced(page, ctx.bold, "MENU TRANSAKSI · SEMUA SUMBER", { x: MARGIN, y: PAGE_H - 64, size: 6.2, gap: 1.8, color: "#8a8a8a" });
  text(page, ctx.bold, "Laporan Transaksi", { x: MARGIN, y: PAGE_H - 90, size: 24, color: "#ffffff" });
  text(page, ctx.bold, s.monthLabel, { x: MARGIN, y: PAGE_H - 116, size: 24, color: "#9a9a9a" });
  text(page, ctx.regular, "Omset = harga produk tanpa ongkir. Pre-Order yang baru DP dihitung sebesar uang yang sudah masuk.", { x: MARGIN, y: PAGE_H - 137, size: 8.8, color: "#ffffff" });
  text(page, ctx.regular, `Belum bayar dan dibatalkan tidak dihitung · Dibuat ${dibuat}`, { x: MARGIN, y: PAGE_H - 151, size: 7.2, color: "#9a9a9a" });

  const kartu = [
    { v: `${nfmt(s.sold)} transaksi`, n: `${nfmt(s.cancelled)} dibatalkan · ${nfmt(s.unpaid)} belum bayar` },
    { v: rp(s.revenue), n: "omset, harga produk tanpa ongkir" },
    { v: `${nfmt(s.pcs)} pcs`, n: "terjual, termasuk cover, kabak, dan jasa" },
    { v: rp(s.averageOrder), n: "rata-rata per transaksi" },
  ];
  const gap = 9;
  const w = (CW - gap * 3) / 4;
  const h = 54;
  const y = PAGE_H - H - 36;
  kartu.forEach((k, i) => {
    const x = MARGIN + (w + gap) * i;
    const hitam = i === 0;
    rrect(page, { x, y, w, h, r: 7, fill: hitam ? BLACK : "#ffffff", border: BLACK, borderWidth: 1.1 });
    text(page, ctx.bold, k.v, { x: x + 9, y: y + h - 20, size: fitSize(ctx.bold, k.v, w - 18, 13, 9), color: hitam ? "#ffffff" : INK });
    wrap(k.n, ctx.regular, 6.8, w - 14).slice(0, 2).forEach((l, j) => {
      text(page, ctx.regular, l, { x: x + 9, y: y + h - 32 - j * 8.5, size: 6.8, color: hitam ? "#c4c4c4" : SUB });
    });
  });
  ctx.y = y - 20;
}

/* ── 1 & 2: per hari dan per minggu ── */

const HARI = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
export interface HariTx {
  tgl: number;
  hari: string;
  transaksi: number;
  pcs: number;
  omset: number;
  batal: number;
}

/** Satu baris per tanggal; untuk bulan berjalan berhenti di hari ini (`sampai` = tanggal terakhir yang dihitung). */
export function perHari(month: string, orders: TxOrder[], sampai: number): HariTx[] {
  const [y, m] = month.split("-").map(Number);
  const out: HariTx[] = Array.from({ length: sampai }, (_, i) => ({
    tgl: i + 1, hari: HARI[new Date(Date.UTC(y, m - 1, i + 1)).getUTCDay()], transaksi: 0, pcs: 0, omset: 0, batal: 0,
  }));
  for (const o of orders) {
    const h = out[Number(String(o.date_wib || "").slice(8, 10)) - 1];
    if (!h) continue;
    if (statusOf(o) === "dibatalkan") h.batal += 1;
    if (!diakui(o)) continue;
    h.transaksi += 1;
    h.pcs += pcsOf(o);
    h.omset += orderRevenue(o);
  }
  return out;
}

const terbesar = <T,>(list: T[], f: (v: T) => number): T | undefined => list.reduce<T | undefined>((a, b) => (a === undefined || f(b) > f(a) ? b : a), undefined);

function drawHarian(ctx: Ctx, hari: HariTx[], bulan: string) {
  const page = ctx.page;
  const H = 128;
  const y0 = ctx.y - H;
  rrect(page, { x: MARGIN, y: y0, w: CW, h: H, fill: "#fafafa" });
  const slot = (CW - 8) / hari.length;
  const bw = Math.min(44, slot * 0.76);
  const max = Math.max(1, ...hari.map((h) => h.omset));
  const dasar = y0 + 28;
  hari.forEach((h, i) => {
    const cx = MARGIN + 4 + slot * i + slot / 2;
    const bh = h.omset > 0 ? Math.max(2, (h.omset / max) * (H - 28 - 16)) : 1.5;
    rrect(page, { x: cx - bw / 2, y: dasar, w: bw, h: bh, fill: h.omset > 0 ? BLACK : "#cccccc" });
    if (h.transaksi > 0) textCenter(page, ctx.bold, nfmt(h.transaksi), { center: cx, y: dasar + bh + 3.5, size: 7.4, color: INK });
    textCenter(page, ctx.bold, String(h.tgl), { center: cx, y: dasar - 10, size: 7.2, color: INK });
    textCenter(page, ctx.regular, h.hari, { center: cx, y: dasar - 19, size: 5.8, color: h.hari === "Min" ? INK : SUB });
  });
  hline(page, y0, MARGIN, MARGIN + CW, "#cccccc", 0.8);
  ctx.y = y0 - 13;
  const omset = terbesar(hari, (h) => h.omset);
  const ramai = terbesar(hari, (h) => h.transaksi);
  if (omset && ramai && omset.omset > 0) {
    text(page, ctx.regular, `Omset tertinggi: ${omset.tgl} ${bulan} (${rp(omset.omset)}, ${omset.transaksi} transaksi). Transaksi terbanyak: ${ramai.tgl} ${bulan} (${ramai.transaksi} transaksi, ${rp(ramai.omset)}).`, { x: MARGIN, y: ctx.y, size: 7.6, color: TEXT });
  }
}

function drawMingguan(ctx: Ctx, hari: HariTx[], bulan: string) {
  const kolom: Kolom[] = [
    { judul: "Tanggal", w: 107 },
    { judul: "Transaksi", w: 74, rata: "kanan" },
    { judul: "Pcs", w: 60, rata: "kanan" },
    { judul: "Omset", w: 96, rata: "kanan" },
    { judul: "Rata-rata per hari", w: 102, rata: "kanan" },
    { judul: "Dibatalkan", w: CW - 439, rata: "kanan" },
  ];
  const blok: HariTx[][] = [];
  for (let i = 0; i < hari.length; i += 7) blok.push(hari.slice(i, i + 7));
  const isi = (nama: string, b: HariTx[]): Sel[] => {
    const omset = jumlah(b, (h) => h.omset);
    return [{ t: nama, bold: true }, nfmt(jumlah(b, (h) => h.transaksi)), nfmt(jumlah(b, (h) => h.pcs)), { t: rp(omset), bold: true }, rp(b.length ? omset / b.length : 0), nfmt(jumlah(b, (h) => h.batal))];
  };
  tabel(ctx, kolom, blok.map((b) => isi(b.length > 1 ? `${b[0].tgl}–${b[b.length - 1].tgl} ${bulan}` : `${b[0].tgl} ${bulan}`, b)), isi(`Total ${hari.length} hari`, hari));
}

/* ── 3: sumber ── */

function sumberTx(orders: TxOrder[]) {
  const map = new Map<string, { nama: string; n: number; omset: number }>();
  for (const o of orders.filter(diakui)) {
    const nama = clean(o.source_label) || "Tidak diketahui";
    const v = map.get(nama) || { nama, n: 0, omset: 0 };
    v.n += 1;
    v.omset += orderRevenue(o);
    map.set(nama, v);
  }
  return [...map.values()].sort((a, b) => b.omset - a.omset || b.n - a.n);
}

function drawSumber(ctx: Ctx, s: TransaksiSummary, sumber: ReturnType<typeof sumberTx>) {
  const kolom: Kolom[] = [
    { judul: "Sumber", w: 177 },
    { judul: "Transaksi", w: 76, rata: "kanan" },
    { judul: "Omset", w: 96, rata: "kanan" },
    { judul: "Rata-rata", w: 88, rata: "kanan" },
    { judul: "Bagian omset", w: CW - 437, rata: "kanan" },
  ];
  tabel(ctx, kolom,
    sumber.map((v) => [{ t: v.nama, bold: true }, nfmt(v.n), { t: rp(v.omset), bold: true }, rp(v.omset / v.n), persen(v.omset, s.revenue)]),
    ["Total", nfmt(s.sold), rp(s.revenue), rp(s.averageOrder), "100%"]);
}

/* ── 4 & 5: produk ── */

export interface SizeInsight {
  /** Qty per ukuran untuk satu kelompok (semua baris dijumlah). */
  totals: Record<string, number>;
  /** Ukuran terlaris (lebih dari satu bila seri). Kosong bila tidak ada ukuran yang bisa dibandingkan. */
  top: string[];
  topQty: number;
}

/** Ukuran terlaris satu kelompok. "ALL SIZE" tidak dibandingkan. */
export function seriesSizeInsight(g: ProductGroup): SizeInsight {
  const totals: Record<string, number> = {};
  for (const r of g.rows) for (const [z, v] of Object.entries(r.sizes)) totals[z] = (totals[z] || 0) + v;
  const pool = Object.keys(totals).filter((z) => z !== ALL_SIZE && totals[z] > 0);
  const topQty = pool.length ? Math.max(...pool.map((z) => totals[z])) : 0;
  return { totals, top: pool.filter((z) => totals[z] === topQty).sort((a, b) => SIZE_ORDER.indexOf(a) - SIZE_ORDER.indexOf(b)), topQty };
}

function drawSeries(ctx: Ctx, s: TransaksiSummary) {
  const kolom: Kolom[] = [
    { judul: "Series", w: 102 },
    { judul: "Terjual", w: 62, rata: "kanan" },
    { judul: "Bagian", w: 54, rata: "kanan" },
    { judul: "", w: 18 },
    { judul: "Ukuran terlaris", w: 104 },
    { judul: "Produk terlaris", w: CW - 340 },
  ];
  tabel(ctx, kolom,
    s.groups.map((g) => {
      const ins = seriesSizeInsight(g);
      const r = g.rows[0];
      return [
        { t: g.name, bold: true }, { t: `${nfmt(g.qty)} pcs`, bold: true }, persen(g.qty, s.pcs), "",
        ins.top.length ? `${ins.top.join(" & ")} (${nfmt(ins.topQty)} pcs)` : { t: "-", color: SUB },
        r ? `${r.product}${r.kain && !r.product.includes(r.kain) ? ` ${r.kain}` : ""} (${nfmt(r.qty)} pcs)` : "-",
      ];
    }),
    ["Total", `${nfmt(s.pcs)} pcs`, "100%"]);
}

function drawUkuran(ctx: Ctx, s: TransaksiSummary) {
  const n = Math.max(1, s.sizeColumns.length);
  const wNama = 172;
  const wKain = 40;
  const wQty = 46;
  const wSize = (CW - wNama - wKain - wQty) / n;
  const kolom: Kolom[] = [
    { judul: "Produk", w: wNama },
    { judul: "Kain", w: wKain },
    ...s.sizeColumns.map((z): Kolom => ({ judul: z === ALL_SIZE ? "All" : z, w: wSize, rata: "tengah" })),
    { judul: "Total", w: wQty, rata: "kanan" },
  ];
  const angka = (v: number | undefined, bold: boolean): Sel => (v ? { t: nfmt(v), bold } : { t: "-", color: "#bbbbbb", bold: false });
  const h = 13.4;
  kepalaTabel(ctx, kolom);
  s.groups.forEach((g) => {
    const ins = seriesSizeInsight(g);
    const pita = (lanjutan: boolean) =>
      barisTabel(ctx, kolom, [`${g.name}${lanjutan ? " (lanjutan)" : ""}`, "", ...s.sizeColumns.map((z) => angka(ins.totals[z], true)), nfmt(g.qty)], { bold: true, fill: "#e9e9e9", h: 16 });
    // Nama series selalu ditemani minimal dua produknya.
    if (ensure(ctx, 16 + h * Math.min(2, g.rows.length))) kepalaTabel(ctx, kolom);
    pita(false);
    g.rows.forEach((r) => {
      if (ensure(ctx, h)) {
        kepalaTabel(ctx, kolom);
        pita(true);
      }
      const max = Math.max(...Object.values(r.sizes));
      barisTabel(ctx, kolom, [r.product, { t: r.kain || "-", color: SUB }, ...s.sizeColumns.map((z) => angka(r.sizes[z], r.sizes[z] === max)), { t: nfmt(r.qty), bold: true }], { h });
    });
  });
  if (ensure(ctx, ROW_H)) kepalaTabel(ctx, kolom);
  barisTotal(ctx, kolom, ["Total semua produk", "", ...s.sizeColumns.map((z) => angka(jumlah(s.groups, (g) => seriesSizeInsight(g).totals[z] || 0), true)), nfmt(s.pcs)]);
}

/* ── 6: perlu diperhatikan ── */

function perhatian(orders: TxOrder[]) {
  const total = (list: TxOrder[]) => jumlah(list, (o) => Number(o.total) || 0);
  const belum = orders.filter((o) => statusOf(o) === "pending");
  const sisaDp = orders.filter((o) => diakui(o) && Number(o.balance_due) > 0);
  const tunggu = orders.filter((o) => diakui(o) && o.preorder_waiting);
  const batal = orders.filter((o) => statusOf(o) === "dibatalkan");
  return {
    belum: { n: belum.length, nilai: total(belum) },
    sisaDp: { n: sisaDp.length, nilai: jumlah(sisaDp, (o) => Number(o.balance_due) || 0) },
    tunggu: { n: tunggu.length, nilai: total(tunggu) },
    batal: { n: batal.length, nilai: total(batal) },
  };
}

function drawPerhatian(ctx: Ctx, p: ReturnType<typeof perhatian>) {
  const kolom: Kolom[] = [
    { judul: "Hal", w: 150 },
    { judul: "Pesanan", w: 58, rata: "kanan" },
    { judul: "Nilai", w: 90, rata: "kanan" },
    { judul: "", w: 18 },
    { judul: "Keterangan", w: CW - 316 },
  ];
  const b = (nama: string, v: { n: number; nilai: number }, ket: string): Sel[] => [{ t: nama, bold: true }, nfmt(v.n), { t: v.n ? rp(v.nilai) : "-", bold: true }, "", { t: ket, color: TEXT }];
  tabel(ctx, kolom, [
    b("Belum bayar", p.belum, "Total tagihan, belum masuk omset"),
    b("Pre-Order belum lunas", p.sisaDp, "Sisa yang harus ditagih"),
    b("Pre-Order menunggu barang", p.tunggu, "Total pesanan yang barangnya belum datang"),
    b("Dibatalkan", p.batal, "Total pesanan batal, tidak masuk omset"),
  ]);
}

interface Potongan {
  t: string;
  font: PDFFont;
  color: string;
}

/** Bungkus beberapa potongan teks beda gaya dalam satu paragraf. */
function bungkus(potongan: Potongan[], size: number, max: number): Potongan[][] {
  const out: Potongan[][] = [[]];
  let w = 0;
  for (const p of potongan) {
    for (const kata of p.t.split(" ").filter(Boolean)) {
      const kw = p.font.widthOfTextAtSize(`${kata} `, size);
      if (w > 0 && w + kw > max) {
        out.push([]);
        w = 0;
      }
      out[out.length - 1].push({ ...p, t: `${kata} ` });
      w += kw;
    }
  }
  return out;
}

/* ── 7: kesimpulan ── */

function kesimpulan(s: TransaksiSummary, hari: HariTx[], sumber: ReturnType<typeof sumberTx>, p: ReturnType<typeof perhatian>, bulan: string): { judul: string; isi: string }[] {
  const out: { judul: string; isi: string }[] = [];
  out.push({ judul: "Penjualan", isi: `${nfmt(s.sold)} transaksi dengan omset ${rp(s.revenue)} dalam ${hari.length} hari, rata-rata ${rp(s.revenue / Math.max(1, hari.length))} per hari.` });
  const top = terbesar(hari, (h) => h.omset);
  const sepi = hari.filter((h) => h.transaksi === 0).length;
  if (top && top.omset > 0) out.push({ judul: "Hari terbaik", isi: `${top.tgl} ${bulan} (${top.hari}) dengan ${rp(top.omset)} dari ${nfmt(top.transaksi)} transaksi.${sepi ? ` Ada ${sepi} hari tanpa transaksi.` : ""}` });
  const g = s.groups.find((x) => x.kind === "series");
  const z = terbesar(s.sizeTotals.filter((x) => x.size !== ALL_SIZE), (x) => x.qty);
  if (g && z) out.push({ judul: "Paling laku", isi: `series ${g.name} (${nfmt(g.qty)} pcs, ${persen(g.qty, s.pcs)} dari semua barang), terbanyak ${g.rows[0].product}. Ukuran yang paling dicari ${z.size} (${nfmt(z.qty)} pcs).` });
  if (sumber[0]) out.push({ judul: "Sumber utama", isi: `${sumber[0].nama}, ${nfmt(sumber[0].n)} transaksi atau ${persen(sumber[0].omset, s.revenue)} dari omset.` });
  const tagih: string[] = [];
  if (p.sisaDp.n) tagih.push(`${nfmt(p.sisaDp.n)} Pre-Order dengan sisa ${rp(p.sisaDp.nilai)}`);
  if (p.belum.n) tagih.push(`${nfmt(p.belum.n)} pesanan belum bayar senilai ${rp(p.belum.nilai)}`);
  if (tagih.length) out.push({ judul: "Belum lunas", isi: `${tagih.join(" dan ")}.` });
  if (p.batal.n) out.push({ judul: "Dibatalkan", isi: `${nfmt(p.batal.n)} pesanan senilai ${rp(p.batal.nilai)}.` });
  return out;
}

function drawKesimpulan(ctx: Ctx, list: { judul: string; isi: string }[]) {
  const size = 8.8;
  const baris = list.map((k) => bungkus([{ t: `${k.judul}:`, font: ctx.bold, color: INK }, { t: k.isi, font: ctx.regular, color: INK }], size, CW - 46));
  const h = jumlah(baris, (b) => b.length * 13 + 3) + 18;
  rrect(ctx.page, { x: MARGIN, y: ctx.y - h, w: CW, h, r: 8, fill: "#ffffff", border: BLACK, borderWidth: 1.1 });
  let y = ctx.y - 18;
  for (const b of baris) {
    ctx.page.drawCircle({ x: MARGIN + 15, y: y + 3, size: 1.6, color: hex(INK) });
    for (const l of b) {
      let x = MARGIN + 24;
      for (const p of l) {
        text(ctx.page, p.font, p.t, { x, y, size, color: p.color });
        x += p.font.widthOfTextAtSize(p.t, size);
      }
      y -= 13;
    }
    y -= 3;
  }
  ctx.y -= h;
}

/* ────────────────────────────── perakit ────────────────────────────── */

export interface BuiltTransaksiReport {
  bytes: Uint8Array;
  summary: TransaksiSummary;
  pageCount: number;
}

export async function buildTransaksiReportPdf(input: TransaksiReportInput): Promise<BuiltTransaksiReport> {
  const now = input.now ?? new Date();
  // Dihitung dari SEMUA pesanan bulan itu, termasuk pre-order yang menunggu barang (sama dengan kartu di menu Transaksi).
  const orders = input.orders || [];
  const summary = summarizeTransaksi(input.month, orders);
  const [thn, bln] = input.month.split("-").map(Number);
  const bulan = MONTHS_SHORT[bln - 1] || "";
  const wib = new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
  const berjalan = wib.startsWith(input.month);
  const akhir = new Date(Date.UTC(thn, bln, 0)).getUTCDate();
  const hari = perHari(input.month, orders, berjalan ? Number(wib.slice(8, 10)) : akhir);
  const sumber = sumberTx(orders);
  const p = perhatian(orders);

  const fonts = input.fonts ?? loadReportFonts();
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  // Font di-embed utuh (tanpa subset) — subset pdf-lib memutus sebagian glyph Inter. Fitur kontekstual dimatikan
  // supaya spasi di sekitar tanda kurung/strip/angka tidak janggal.
  const regular = await doc.embedFont(fonts.regular, { subset: false, features: { calt: false, ccmp: false } });
  const bold = await doc.embedFont(fonts.bold, { subset: false, features: { calt: false, ccmp: false } });
  const ctx: Ctx = { doc, regular, bold, page: doc.addPage([PAGE_W, PAGE_H]), y: PAGE_H };
  nomorBagian = 0;

  drawHeader(ctx, summary, generatedAtID(now), berjalan);
  if (orders.length === 0) {
    text(ctx.page, regular, "Belum ada transaksi pada bulan ini.", { x: MARGIN, y: ctx.y - 16, size: 10, color: SUB });
  } else {
    bagian(ctx, "Penjualan per hari", "Tinggi batang = omset hari itu. Angka di atas batang = jumlah transaksi.", 150);
    drawHarian(ctx, hari, bulan);
    bagian(ctx, "Rincian per minggu", "Dibagi per 7 tanggal supaya terlihat minggu mana yang naik atau turun.", HEAD_H + ROW_H * 6);
    drawMingguan(ctx, hari, bulan);
    bagian(ctx, "Sumber transaksi", "Dari mana pesanan masuk, urut omset terbesar.", HEAD_H + ROW_H * (Math.min(6, sumber.length) + 1));
    drawSumber(ctx, summary, sumber);
    bagian(ctx, "Produk per series", "Jumlah barang terjual, ukuran yang paling banyak dibeli, dan warna terlaris di tiap series.", HEAD_H + ROW_H * Math.min(14, summary.groups.length + 1));
    drawSeries(ctx, summary);
    bagian(ctx, "Perlu diperhatikan", "Uang yang belum masuk dan pesanan yang belum selesai.", HEAD_H + ROW_H * 4);
    drawPerhatian(ctx, p);
    bagian(ctx, "Ukuran per produk", "Baris abu-abu = total series. Angka tebal = ukuran terbanyak di produk itu.", 120);
    drawUkuran(ctx, summary);
    const poin = kesimpulan(summary, hari, sumber, p, bulan);
    bagian(ctx, "Kesimpulan", "Ringkasan otomatis dari angka di atas.", poin.length * 18 + 18);
    drawKesimpulan(ctx, poin);
  }

  const pages = doc.getPages();
  pages.forEach((page, i) => {
    text(page, regular, `SAMAQU · Laporan Transaksi · ${summary.monthLabel}`, { x: MARGIN, y: FOOTER_Y - 6, size: 7, color: "#999999" });
    textRight(page, regular, `${i + 1} / ${pages.length}`, { right: MARGIN + CW, y: FOOTER_Y - 6, size: 7, color: "#999999" });
  });

  const bytes = await doc.save();
  return { bytes, summary, pageCount: doc.getPageCount() };
}
