/**
 * PDF produksi pre-order (A4 portrait, vektor, font Inter ter-embed).
 *  - Biasa  : tiap PO mulai di halaman baru.
 *  - Ringkas (`ringkas: true`): hemat kertas, semua PO dirapatkan. Daftar pesanan per batas selesai, tiap PO punya kotak catatan
 *    dengan kotak centang. Dibaca bapak-bapak di produksi: huruf besar (nomor PO saja yang kecil), kata sehari-hari, tanpa "H-9" atau tahun.
 *
 * Dipakai tombol di detail pesanan dan cetak massal di menu Pre-Order, endpoint
 * `POST /api/ops/preorder/produksi`. Diberikan ke bagian produksi: apa yang harus
 * dibuat (Kain, Produk, Series, Ukuran, Qty) dan kapan batasnya (Tgl Pesanan Masuk, Tgl Deadline).
 *
 * Tanggal pesanan & deadline SEKALI ditampilkan besar di atas (bukan diulang di setiap baris tabel)
 * supaya bagian produksi langsung lihat batas waktunya tanpa harus menyisir tabel — lebih profesional
 * dan gak berantakan dibanding kolom tanggal yang nilainya sama di semua baris.
 *
 * Gaya & helper gambar dipakai bareng laporan Transaksi/Leads/Stok (`leads-report-pdf.ts`) supaya
 * tampilannya satu keluarga. Modul ini hanya membaca data yang dikirim, tidak menulis apa pun.
 */

import { PDFDocument } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { wibDateOf } from "@/lib/leads-repeat";
import {
  CW,
  FAINT,
  FOOTER_TOP,
  GREEN,
  GREEN_SOFT,
  INK,
  LINE,
  MARGIN,
  NAVY,
  ORANGE,
  PAGE_H,
  PAGE_W,
  SOFT,
  SUB,
  TEXT,
  drawBand,
  drawFooters,
  fitSize,
  generatedAtID,
  hline,
  nfmt,
  rrect,
  sectionTitle,
  tanggalID,
  text,
  textCenter,
  textRight,
  todayWib,
  wrap,
  type Ctx,
  type ReportFonts,
  loadReportFonts,
  hex,
} from "@/lib/leads-report-pdf";

export interface ProductionPdfItem {
  product_name?: string | null;
  series?: string | null;
  kain?: string | null;
  color?: string | null;
  size?: string | null;
  quantity?: number | null;
  /**
   * Pesanan campuran (ready + PO dalam satu pesanan): hanya baris `true` yang masuk PDF
   * produksi. Hilang/`undefined` (data lama sebelum kolom ini ada) diperlakukan sebagai PO,
   * supaya PO lama tetap tercetak seluruhnya seperti sebelumnya.
   */
  is_preorder_item?: boolean | null;
}

export interface ProductionPdfOrder {
  order_number: string;
  customer_name?: string | null;
  /** Timestamp dicatat (akan dibaca sebagai tanggal WIB). */
  created_at: string;
  /** "YYYY-MM-DD", wajib. */
  preorder_deadline: string;
  /** Catatan pesanan (`orders.shipping_notes`), mis. request bordir / panjang custom. Opsional. */
  notes?: string | null;
  items: ProductionPdfItem[];
}

const clean = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();

/** Ukuran "Size M" / "ALL SIZE" dirapikan sama seperti laporan Transaksi. */
function normalizeSize(item: ProductionPdfItem): string {
  const raw = clean(item.size).replace(/^size\s+/i, "").toUpperCase();
  if (!raw) return "-";
  return raw === "ALLSIZE" ? "ALL SIZE" : raw;
}

export interface ProductionRow {
  kain: string;
  produk: string;
  series: string;
  ukuran: string;
  qty: number;
}

export function buildProductionRows(items: ProductionPdfItem[]): ProductionRow[] {
  return (items || [])
    // Pesanan campuran: barang ready-stock tidak dicetak di PDF produksi, cuma barang PO.
    .filter((item) => item.is_preorder_item !== false)
    .map((item) => ({
      kain: clean(item.kain) || "-",
      produk: clean(item.product_name) || "Produk",
      series: clean(item.series) || "-",
      ukuran: normalizeSize(item),
      qty: Math.max(0, Math.round(Number(item.quantity) || 0)),
    }))
    .filter((row) => row.qty > 0);
}

/** "H-5" (masih ada waktu), "HARI INI", atau "TERLAMBAT 2 HARI" — dibanding tanggal WIB sekarang. */
export function deadlineBadge(deadline: string, now: Date = new Date()): { label: string; tone: "ok" | "today" | "late" } {
  const today = todayWib(now);
  const daysLeft = Math.round((new Date(`${deadline}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86400000);
  if (daysLeft > 0) return { label: `H-${daysLeft}`, tone: "ok" };
  if (daysLeft === 0) return { label: "HARI INI", tone: "today" };
  return { label: `TERLAMBAT ${Math.abs(daysLeft)} HARI`, tone: "late" };
}

export function productionPdfFileName(orderNumbers: string[], now: Date = new Date()): string {
  return `PO-Produksi-${orderNumbers.length === 1 ? orderNumbers[0] : `${orderNumbers.length}-pesanan-${todayWib(now)}`}.pdf`;
}

/* ────────────────────────────── gambar ────────────────────────────── */

function drawOrderMeta(ctx: Ctx, order: ProductionPdfOrder) {
  const page = ctx.page;
  text(page, ctx.bold, order.order_number, { x: MARGIN, y: ctx.y, size: 13, color: INK });
  const custLabel = clean(order.customer_name) || "-";
  textRight(page, ctx.regular, `Pelanggan: ${custLabel}`, { right: MARGIN + CW, y: ctx.y + 1, size: 9, color: SUB });
  ctx.y -= 24;
}

/** Dua kartu besar: tanggal pesanan masuk (netral) dan deadline produksi (menonjol, dengan badge H-). */
function drawDeadlineHero(ctx: Ctx, order: ProductionPdfOrder, now: Date) {
  const page = ctx.page;
  const gap = 10;
  const h = 78;
  const wL = (CW - gap) * 0.42;
  const wR = CW - gap - wL;
  const y = ctx.y - h;

  // — kiri: tanggal pesanan masuk —
  rrect(page, { x: MARGIN, y, w: wL, h, r: 12, fill: SOFT, border: LINE });
  text(page, ctx.regular, "TGL PESANAN MASUK", { x: MARGIN + 14, y: y + h - 22, size: 9, color: SUB });
  text(page, ctx.bold, tanggalID(wibDateOf(order.created_at)), {
    x: MARGIN + 14,
    y: y + h - 44,
    size: fitSize(ctx.bold, tanggalID(wibDateOf(order.created_at)), wL - 28, 17, 11),
    color: INK,
  });
  text(page, ctx.regular, "Saat PO dicatat admin", { x: MARGIN + 14, y: y + 12, size: 8.5, color: FAINT });

  // — kanan: deadline, menonjol (orange) + badge H- —
  const xR = MARGIN + wL + gap;
  rrect(page, { x: xR, y, w: wR, h, r: 12, fill: ORANGE });
  text(page, ctx.bold, "DEADLINE PRODUKSI", { x: xR + 14, y: y + h - 22, size: 9, color: "#ffedd5" });
  const deadlineLabel = tanggalID(order.preorder_deadline);
  text(page, ctx.bold, deadlineLabel, {
    x: xR + 14,
    y: y + h - 49,
    size: fitSize(ctx.bold, deadlineLabel, wR - 28, 19, 12),
    color: "#ffffff",
  });

  const badge = deadlineBadge(order.preorder_deadline, now);
  const badgeFill = badge.tone === "late" ? "#7f1d1d" : badge.tone === "today" ? "#ffffff" : "#ffffff";
  const badgeInk = badge.tone === "late" ? "#ffffff" : badge.tone === "today" ? "#c2410c" : ORANGE;
  const bw = ctx.bold.widthOfTextAtSize(badge.label, 9) + 18;
  rrect(page, { x: xR + wR - 14 - bw, y: y + h - 28, w: bw, h: 20, r: 10, fill: badgeFill });
  textCenter(page, ctx.bold, badge.label, { center: xR + wR - 14 - bw / 2, y: y + h - 21.5, size: 9, color: badgeInk });
  text(page, ctx.regular, "Barang harus siap sebelum tanggal ini", { x: xR + 14, y: y + 12, size: 8.5, color: "#ffedd5" });

  ctx.y = y;
}

const ROW_H = 30;
const NAME_W = 150;
const KAIN_W = 86;
const SERIES_W = 110;

function tableCols() {
  const kain = MARGIN;
  const produk = kain + KAIN_W;
  const series = produk + NAME_W;
  const ukuran = series + SERIES_W;
  const qtyRight = MARGIN + CW - 6;
  return { kain, produk, series, ukuran, qtyRight };
}

function drawTableHeader(ctx: Ctx) {
  const page = ctx.page;
  const cols = tableCols();
  const h = 26;
  const y = ctx.y - h;
  rrect(page, { x: MARGIN, y, w: CW, h, r: 8, fill: NAVY });
  const base = y + h / 2 - 3;
  const o = { size: 9.5, color: "#e2e8f0" };
  text(page, ctx.bold, "KAIN", { x: cols.kain + 10, y: base, ...o });
  text(page, ctx.bold, "PRODUK", { x: cols.produk + 10, y: base, ...o });
  text(page, ctx.bold, "SERIES", { x: cols.series + 10, y: base, ...o });
  text(page, ctx.bold, "UKURAN", { x: cols.ukuran + 10, y: base, ...o });
  textRight(page, ctx.bold, "QTY", { right: cols.qtyRight, y: base, ...o });
  ctx.y = y;
}

function ellipsize(font: { widthOfTextAtSize: (v: string, s: number) => number }, value: string, size: number, max: number): string {
  const v = clean(value);
  if (font.widthOfTextAtSize(v, size) <= max) return v;
  let out = v;
  while (out.length > 1 && font.widthOfTextAtSize(`${out}…`, size) > max) out = out.slice(0, -1);
  return `${out.trimEnd()}…`;
}

function drawTableRow(ctx: Ctx, row: ProductionRow, index: number) {
  const page = ctx.page;
  const cols = tableCols();
  const rowH = ROW_H;
  const y = ctx.y - rowH;
  if (index % 2 === 1) rrect(page, { x: MARGIN, y, w: CW, h: rowH, fill: "#fafbfc" });
  const base = y + rowH / 2 - 3.4;
  text(page, ctx.regular, ellipsize(ctx.regular, row.kain, 11.5, KAIN_W - 18), { x: cols.kain + 10, y: base, size: 11.5, color: TEXT });
  // Nama panjang turun ke baris kedua: warnanya ada di ujung nama ("Koko Tahsin Series Warm Taupe"), jadi tidak boleh terpotong.
  const nama = wrap(row.produk, ctx.bold, 11.5, NAME_W - 18);
  if (nama.length === 1) text(page, ctx.bold, nama[0], { x: cols.produk + 10, y: base, size: 11.5, color: INK });
  else
    [nama[0], nama.slice(1).join(" ")].forEach((baris, i) =>
      text(page, ctx.bold, ellipsize(ctx.bold, baris, 11, NAME_W - 14), { x: cols.produk + 10, y: base + 6 - i * 12.5, size: 11, color: INK }),
    );
  text(page, ctx.regular, ellipsize(ctx.regular, row.series, 11.5, SERIES_W - 18), { x: cols.series + 10, y: base, size: 11.5, color: TEXT });

  const sizePillW = Math.max(40, ctx.bold.widthOfTextAtSize(row.ukuran, 10) + 18);
  rrect(page, { x: cols.ukuran + 10, y: y + rowH / 2 - 9, w: sizePillW, h: 18, r: 9, fill: "#e0f2fe" });
  textCenter(page, ctx.bold, row.ukuran, { center: cols.ukuran + 10 + sizePillW / 2, y: base + 0.3, size: 10, color: "#0369a1" });

  textRight(page, ctx.bold, nfmt(row.qty), { right: cols.qtyRight, y: base, size: 12.5, color: INK });
  ctx.y = y;
  hline(page, ctx.y, MARGIN, MARGIN + CW, "#f1f5f9", 0.6);
}

function newPage(ctx: Ctx, order: ProductionPdfOrder, generatedAt: string, withTable = true) {
  ctx.page = ctx.doc.addPage([PAGE_W, PAGE_H]);
  drawBand(ctx.page, ctx.regular, ctx.bold, {
    title: "PO Produksi (lanjutan)",
    line: `${order.order_number} · lanjutan daftar produksi`,
    generatedAt,
  });
  ctx.y = PAGE_H - 96 - 22;
  if (withTable) drawTableHeader(ctx);
}

/** Kotak catatan pesanan, besar, di bawah tabel; tidak digambar kalau catatan kosong. */
function drawOrderNotes(ctx: Ctx, order: ProductionPdfOrder, generatedAt: string) {
  const value = clean(order.notes);
  if (!value) return;
  const size = 14;
  const lineH = 20;
  const maxLines = 15; // shortcut: catatan lebih panjang dipotong di PDF, selengkapnya ada di detail pesanan
  const innerW = CW - 32;
  let lines = wrap(value, ctx.bold, size, innerW);
  if (lines.length > maxLines) lines = [...lines.slice(0, maxLines - 1), ellipsize(ctx.bold, `${lines[maxLines - 1]} …`, size, innerW)];
  const h = 46 + lines.length * lineH;
  ctx.y -= 18;
  if (ctx.y - h < FOOTER_TOP) newPage(ctx, order, generatedAt, false);
  const y = ctx.y - h;
  rrect(ctx.page, { x: MARGIN, y, w: CW, h, r: 10, fill: "#fff7ed", border: "#fdba74" });
  text(ctx.page, ctx.bold, "CATATAN PESANAN", { x: MARGIN + 16, y: y + h - 24, size: 11, color: "#c2410c" });
  lines.forEach((line, i) => text(ctx.page, ctx.bold, line, { x: MARGIN + 16, y: y + h - 48 - i * lineH, size, color: INK }));
  ctx.y = y;
}

/* ────────────────────────────── perakit ────────────────────────────── */

export interface BuiltProductionPdf {
  bytes: Uint8Array;
  totalQty: number;
  pageCount: number;
}

export async function buildPreorderProductionPdf(
  orders: ProductionPdfOrder[],
  { now = new Date(), fonts = loadReportFonts(), ringkas = false }: { now?: Date; fonts?: ReportFonts; ringkas?: boolean } = {},
): Promise<BuiltProductionPdf> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const regular = await doc.embedFont(fonts.regular, { subset: false, features: { calt: false, ccmp: false } });
  const bold = await doc.embedFont(fonts.bold, { subset: false, features: { calt: false, ccmp: false } });
  let totalQty = 0;
  if (ringkas) totalQty = drawRingkas({ doc, regular, bold }, orders, now);
  else for (const order of orders) totalQty += drawOrder({ doc, regular, bold }, order, now);
  drawFooters(doc, regular, bold);
  return { bytes: await doc.save(), totalQty, pageCount: doc.getPageCount() };
}

/** Gambar satu PO mulai di halaman baru; mengembalikan jumlah pcs yang harus diproduksi. */
function drawOrder({ doc, regular, bold }: Pick<Ctx, "doc" | "regular" | "bold">, input: ProductionPdfOrder, now: Date): number {
  const rows = buildProductionRows(input.items);
  const totalQty = rows.reduce((sum, row) => sum + row.qty, 0);
  const generatedAt = generatedAtID(now);
  const ctx: Ctx = { doc, regular, bold, page: doc.addPage([PAGE_W, PAGE_H]), y: PAGE_H };
  drawBand(ctx.page, regular, bold, {
    title: "PO Produksi",
    line: `Pre-order ${input.order_number} · ${nfmt(rows.length)} item · ${nfmt(totalQty)} pcs`,
    generatedAt,
    pill: "UNTUK PRODUKSI",
  });
  ctx.y = PAGE_H - 96 - 22;

  drawOrderMeta(ctx, input);
  drawDeadlineHero(ctx, input, now);

  ctx.y -= 22;
  sectionTitle(ctx, "Daftar produksi", `${nfmt(rows.length)} item · ${nfmt(totalQty)} pcs`);

  if (rows.length === 0) {
    text(ctx.page, regular, "Tidak ada barang yang perlu diproduksi di pesanan ini.", { x: MARGIN + 4, y: ctx.y - 4, size: 10, color: SUB });
    ctx.y -= 24;
  } else {
    drawTableHeader(ctx);
    rows.forEach((row, index) => {
      if (ctx.y - ROW_H < FOOTER_TOP) newPage(ctx, input, generatedAt);
      drawTableRow(ctx, row, index);
    });

    // Total baris, menyatu dengan tabel.
    if (ctx.y - 26 < FOOTER_TOP) newPage(ctx, input, generatedAt);
    const totalH = 26;
    const ty = ctx.y - totalH;
    rrect(ctx.page, { x: MARGIN, y: ty, w: CW, h: totalH, r: 8, fill: GREEN_SOFT });
    const tbase = ty + totalH / 2 - 3.4;
    text(ctx.page, ctx.bold, "Total yang harus diproduksi", { x: MARGIN + 10, y: tbase, size: 11.5, color: GREEN });
    textRight(ctx.page, ctx.bold, `${nfmt(totalQty)} pcs`, { right: MARGIN + CW - 6, y: tbase, size: 13, color: GREEN });
    ctx.y = ty;
  }

  drawOrderNotes(ctx, input, generatedAt);

  ctx.y -= 16;
  if (ctx.y > FOOTER_TOP) {
    text(ctx.page, regular, "Cocokkan kain, series, dan ukuran sebelum mulai produksi. Hubungi admin kalau ada yang tidak sesuai.", {
      x: MARGIN,
      y: ctx.y,
      size: 9,
      color: SUB,
    });
  }

  return totalQty;
}

/* ────────────────────────────── versi ringkas ────────────────────────────── */

const namaLengkap = (row: ProductionRow) => (row.series === "-" ? row.produk : `${row.produk} ${row.series}`);

const GARIS = "#475569";
const ABU = "#e2e8f0";
const KANAN = MARGIN + CW;
const KOL = { cek: MARGIN + 136, kain: MARGIN + 158, nama: MARGIN + 198, ukuran: MARGIN + 448, qty: KANAN - 6 };
/** Batas kolom daftar pesanan: pemesan | centang + kain | barang | ukuran | pcs. */
const BATAS = [MARGIN, KOL.cek - 6, KOL.nama - 6, KOL.ukuran - 28, KOL.ukuran + 28, KANAN];
const NAMA_W = BATAS[3] - KOL.nama - 4;
const BARIS_H = 25;
const PO_MIN_H = 31;
/** Tinggi minimum kotak catatan: selalu ada, kalau kosong untuk ditulis tangan. */
const CATATAN_MIN_H = 42;
/** Jarak kosong antar kelompok tanggal, supaya tiap tanggal terbaca sebagai tabel sendiri. */
const JARAK_TANGGAL = 16;

const HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const hariTanggal = (iso: string) => `${HARI[new Date(`${iso}T00:00:00Z`).getUTCDay()]}, ${tanggalID(iso).replace(/ \d{4}$/, "")}`;

function sisaHari(deadline: string, now: Date): string {
  const { label, tone } = deadlineBadge(deadline, now);
  return tone === "ok" ? `${label.slice(2)} hari lagi` : label.replace("TERLAMBAT", "TELAT");
}

function halamanRingkas(ctx: Ctx, judul: string, info: string) {
  ctx.page = ctx.doc.addPage([PAGE_W, PAGE_H]);
  text(ctx.page, ctx.bold, judul, { x: MARGIN, y: PAGE_H - 50, size: 22, color: INK });
  textRight(ctx.page, ctx.regular, info, { right: KANAN, y: PAGE_H - 48, size: 11, color: INK });
  hline(ctx.page, PAGE_H - 60, MARGIN, KANAN, INK, 1.8);
  ctx.y = PAGE_H - 68;
}

/** Garis tegak pembatas kolom setinggi `h` ke bawah dari `atas`. */
function garisTegak(ctx: Ctx, atas: number, h: number, xs: number[]) {
  for (const x of xs) ctx.page.drawLine({ start: { x, y: atas }, end: { x, y: atas - h }, thickness: 0.8, color: hex(GARIS) });
}

/** Barang, kain, dan ukuran yang sama dalam satu PO dijadikan satu baris. */
function gabungBaris(rows: ProductionRow[]): ProductionRow[] {
  const peta = new Map<string, ProductionRow>();
  for (const row of rows) {
    const kunci = [row.kain, namaLengkap(row), row.ukuran].join("|");
    const ada = peta.get(kunci);
    if (ada) ada.qty += row.qty;
    else peta.set(kunci, { ...row });
  }
  return [...peta.values()];
}

function kepalaBatas(ctx: Ctx, deadline: string, now: Date, sambungan = false) {
  const telat = deadlineBadge(deadline, now).tone === "late";
  const y = ctx.y - 25;
  // Hanya yang telat dibuat hitam, supaya langsung kelihatan juga di printer hitam putih.
  rrect(ctx.page, { x: MARGIN, y, w: CW, h: 25, fill: telat ? INK : ABU });
  const color = telat ? "#ffffff" : INK;
  text(ctx.page, ctx.bold, `Selesai sebelum ${hariTanggal(deadline)}${sambungan ? " (lanjutan)" : ""}`, { x: MARGIN + 6, y: y + 7.5, size: 14, color });
  textRight(ctx.page, ctx.bold, sisaHari(deadline, now), { right: KOL.qty, y: y + 7.5, size: 14, color });
  for (const garis of [ctx.y, y]) hline(ctx.page, garis, MARGIN, KANAN, INK, 1.4);
  garisTegak(ctx, ctx.y, 25, [MARGIN, KANAN]);
  ctx.y = y;
}

function ukurPo(ctx: Ctx, order: ProductionPdfOrder) {
  const rows = gabungBaris(buildProductionRows(order.items));
  const catatan = wrap(`Catatan: ${clean(order.notes)}`.trim(), ctx.bold, 13, KANAN - KOL.cek - 8);
  const tinggiCatatan = Math.max(CATATAN_MIN_H, catatan.length * 17 + 8);
  // Nama panjang turun ke baris kedua, bukan dipotong.
  const lebarNama = KOL.cek - MARGIN - 8;
  const semua = wrap(clean(order.customer_name) || "-", ctx.bold, 11.5, lebarNama);
  const nama = (semua.length > 2 ? [semua[0], semua.slice(1).join(" ")] : semua).map((b) => ellipsize(ctx.bold, b, 11.5, lebarNama));
  const tinggiLabel = PO_MIN_H + (nama.length - 1) * 13;
  return { rows, catatan, tinggiCatatan, nama, tinggiLabel, tinggi: Math.max(tinggiLabel, rows.length * BARIS_H) + tinggiCatatan };
}

function gambarPoRingkas(ctx: Ctx, order: ProductionPdfOrder, halamanBaru: () => void) {
  const { rows, catatan, tinggiCatatan, nama: pemesan, tinggiLabel, tinggi } = ukurPo(ctx, order);
  // Satu PO tidak dibelah halaman, kecuali memang lebih panjang dari satu halaman.
  if (ctx.y - tinggi < FOOTER_TOP && tinggi < PAGE_H - 100 - FOOTER_TOP) halamanBaru();

  const label = () => {
    pemesan.forEach((baris, i) => text(ctx.page, ctx.bold, baris, { x: MARGIN + 6, y: ctx.y - 14 - i * 13, size: 11.5, color: INK }));
    text(ctx.page, ctx.regular, order.order_number, { x: MARGIN + 6, y: ctx.y - 13 - pemesan.length * 13, size: 9, color: INK });
  };
  const siapkan = (h: number) => {
    if (ctx.y - h >= FOOTER_TOP) return;
    halamanBaru();
    label();
  };

  label();
  // Pesanan satu barang ikut setinggi kolom pemesan, supaya kotaknya penuh.
  const h = Math.max(BARIS_H, tinggiLabel / Math.max(1, rows.length));
  rows.forEach((row, i) => {
    siapkan(h);
    if (i > 0) hline(ctx.page, ctx.y, BATAS[1], KANAN, GARIS, 0.8);
    const y = ctx.y - h / 2 - 5.5;
    rrect(ctx.page, { x: KOL.cek, y: y - 1.5, w: 14, h: 14, border: INK, borderWidth: 1.2 });
    if (row.kain !== "-") text(ctx.page, ctx.regular, row.kain, { x: KOL.kain, y, size: fitSize(ctx.regular, row.kain, 32, 13, 8), color: INK });
    const nama = namaLengkap(row);
    text(ctx.page, ctx.bold, nama, { x: KOL.nama, y, size: fitSize(ctx.bold, nama, NAMA_W, 14, 10), color: INK });
    if (row.ukuran !== "ALL SIZE") textCenter(ctx.page, ctx.bold, row.ukuran, { center: KOL.ukuran, y: y - 1, size: fitSize(ctx.bold, row.ukuran, 50, 17, 9), color: INK });
    textCenter(ctx.page, ctx.bold, nfmt(row.qty), { center: (BATAS[4] + KANAN) / 2, y: y - 1, size: 17, color: INK });
    garisTegak(ctx, ctx.y, h, BATAS);
    ctx.y -= h;
  });
  siapkan(tinggiCatatan);
  // Abu hanya kalau ada isinya, supaya permintaan khusus kelihatan dan kotak kosong enak ditulisi.
  if (clean(order.notes)) rrect(ctx.page, { x: BATAS[1], y: ctx.y - tinggiCatatan, w: KANAN - BATAS[1], h: tinggiCatatan - 0.5, fill: "#f1f5f9" });
  hline(ctx.page, ctx.y, BATAS[1], KANAN, GARIS, 0.8);
  catatan.forEach((baris, i) => text(ctx.page, ctx.bold, baris, { x: KOL.cek, y: ctx.y - 16 - i * 17, size: 13, color: INK }));
  garisTegak(ctx, ctx.y, tinggiCatatan, [BATAS[0], BATAS[1], KANAN]);
  ctx.y -= tinggiCatatan;
  // Garis antar pesanan lebih tebal daripada garis antar barang.
  hline(ctx.page, ctx.y, MARGIN, KANAN, INK, 1.4);
}

function drawRingkas({ doc, regular, bold }: Pick<Ctx, "doc" | "regular" | "bold">, orders: ProductionPdfOrder[], now: Date): number {
  const urut = [...orders].sort(
    (a, b) => a.preorder_deadline.localeCompare(b.preorder_deadline) || a.created_at.localeCompare(b.created_at) || a.order_number.localeCompare(b.order_number),
  );
  const ctx = { doc, regular, bold } as Ctx;
  const info = `${nfmt(urut.length)} pesanan, dicetak ${tanggalID(todayWib(now))}`;

  const halamanDaftar = () => {
    halamanRingkas(ctx, "Daftar pesanan", info);
    const o = { y: ctx.y - 13, size: 11, color: INK };
    text(ctx.page, bold, "Pemesan", { x: MARGIN + 6, ...o });
    text(ctx.page, bold, "Kain", { x: KOL.kain, ...o });
    text(ctx.page, bold, "Barang", { x: KOL.nama, ...o });
    textCenter(ctx.page, bold, "Ukuran", { center: KOL.ukuran, ...o });
    textCenter(ctx.page, bold, "Pcs", { center: (BATAS[4] + KANAN) / 2, ...o });
    ctx.y -= 20;
  };
  halamanDaftar();
  let batas = "";
  for (const order of urut) {
    if (order.preorder_deadline !== batas) {
      if (batas) ctx.y -= JARAK_TANGGAL;
      batas = order.preorder_deadline;
      // Judul tanggal tidak boleh tertinggal sendirian di bawah halaman.
      const { tinggi } = ukurPo(ctx, order);
      if (ctx.y - 25 - Math.min(tinggi, 300) < FOOTER_TOP) halamanDaftar();
      kepalaBatas(ctx, batas, now);
    }
    gambarPoRingkas(ctx, order, () => {
      halamanDaftar();
      kepalaBatas(ctx, order.preorder_deadline, now, true);
    });
  }
  return urut.reduce((n, o) => n + buildProductionRows(o.items).reduce((m, r) => m + r.qty, 0), 0);
}
