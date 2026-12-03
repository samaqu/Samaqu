/**
 * Laporan Leads & Closing → PDF (A4 portrait, vektor, font Inter ter-embed).
 *
 * Dipakai endpoint `GET /api/ops/leads/report?bulan=YYYY-MM`.
 *
 * Gaya: modern, selaras halaman /ops/leads/laporan — header band navy dengan aksen sky + orange,
 * kartu KPI berwarna, bar sumber leads, grafik batang tren harian (leads vs closing), tabel mingguan
 * dengan bar mini, dan tabel harian bergaris lembut. Semua vektor (tanpa gambar), jadi tetap tajam saat dicetak.
 *
 * Pustaka: pdf-lib + @pdf-lib/fontkit (murni JS → aman di Vercel serverless). Font Inter
 * di-embed dari src/assets/fonts. Sudut membulat digambar lewat drawSvgPath.
 *
 * Angka & definisi: agregasi memakai definisi yang sama persis dengan halaman
 * /ops/leads/laporan (buildDailyRows/buildTotals). Modul ini tidak menulis apa pun.
 */

import fs from "node:fs";
import path from "node:path";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import type { LeadTransaksiReport } from "@/lib/leads-transaksi";

/* ────────────────────────────── data & agregasi (tidak berubah) ────────────────────────────── */

export interface LeadRow {
  tanggal: string;
  sumber?: string | null;
  status?: string | null;
  nominal?: number | null;
  /** Penanggung jawab lead (kolom `leads.pic`); dipakai seksi Agent / Admin / dibantu Surya. */
  pic?: string | null;
}

export interface DailyLeadRow {
  tanggal: string;
  perSumber: Record<string, number>;
  perSumberClosing: Record<string, number>;
  total: number;
  closing: number;
  closingMetaAds: number;
  /** Jumlah nominal closing pada hari itu (rekap harian). */
  nominal?: number;
}

export interface LeadsTotals {
  perSumber: Record<string, number>;
  total: number;
  closing: number;
  closingMetaAds: number;
}

export interface LeadsSummary {
  month: string;
  monthLabel: string;
  periodLabel: string;
  running: boolean;
  periodStart: string;
  periodEnd: string;
  dayCount: number;
  totals: LeadsTotals;
  conversion: number;
  averagePerDay: number;
  sources: { name: string; count: number; pct: number }[];
  topSource: string;
  highlights: string[];
  peakLeadsDate: string | null;
  peakClosingDate: string | null;
  peakLeads: number;
  peakClosing: number;
}

export const REPORT_SOURCES = ["Meta ads", "WA", "IG", "Website"] as const;

/** Nama tampilan sumber untuk laporan formal. */
const SOURCE_LABEL: Record<string, string> = {
  "Meta ads": "Meta Ads",
  WA: "WhatsApp",
  IG: "Instagram",
  Website: "Website",
};

const MONTHS_ID = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];
const MONTHS_ID_SHORT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const DAY_SHORT = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];

const pad = (n: number) => String(n).padStart(2, "0");
export const nfmt = (n: number) => n.toLocaleString("id-ID");

export function tanggalID(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (!m) return iso || "-";
  return `${Number(m[3])} ${MONTHS_ID[Number(m[2]) - 1] || m[2]} ${m[1]}`;
}

export function todayWib(now: Date = new Date()): string {
  const wib = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return `${wib.getUTCFullYear()}-${pad(wib.getUTCMonth() + 1)}-${pad(wib.getUTCDate())}`;
}

/** "14 Oktober 2026, 16.04 WIB" */
export function generatedAtID(now: Date): string {
  const wib = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return `${wib.getUTCDate()} ${MONTHS_ID[wib.getUTCMonth()]} ${wib.getUTCFullYear()}, ${pad(wib.getUTCHours())}.${pad(wib.getUTCMinutes())} WIB`;
}

export function buildDailyRows(leads: LeadRow[]): DailyLeadRow[] {
  const map: Record<string, DailyLeadRow> = {};
  for (const lead of leads) {
    const tanggal = String(lead?.tanggal || "");
    if (!tanggal) continue;
    if (!map[tanggal]) {
      map[tanggal] = { tanggal, perSumber: {}, perSumberClosing: {}, total: 0, closing: 0, closingMetaAds: 0 };
    }
    const row = map[tanggal];
    const sumber = String(lead.sumber ?? "");
    row.perSumber[sumber] = (row.perSumber[sumber] || 0) + 1;
    row.total += 1;
    if (lead.status === "closing") {
      row.closing += 1;
      row.perSumberClosing[sumber] = (row.perSumberClosing[sumber] || 0) + 1;
      if (sumber === "Meta ads") row.closingMetaAds += 1;
      row.nominal = (row.nominal || 0) + (Number(lead.nominal) || 0);
    }
  }
  return Object.values(map).sort((a, b) => a.tanggal.localeCompare(b.tanggal));
}

export function buildTotals(rows: DailyLeadRow[]): LeadsTotals {
  const totals: LeadsTotals = { perSumber: {}, total: 0, closing: 0, closingMetaAds: 0 };
  for (const row of rows) {
    for (const s of REPORT_SOURCES) {
      totals.perSumber[s] = (totals.perSumber[s] || 0) + (row.perSumber[s] || 0);
    }
    totals.total += row.total;
    totals.closing += row.closing;
    totals.closingMetaAds += row.closingMetaAds;
  }
  return totals;
}

export interface LeadsReportInput {
  month: string;
  leads: LeadRow[];
  now?: Date;
}

export function summarizeLeadsReport({ month, leads, now = new Date() }: LeadsReportInput): LeadsSummary {
  const m = /^(\d{4})-(\d{2})$/.exec(month || "");
  const year = m ? Number(m[1]) : now.getFullYear();
  const monthIdx = m ? Number(m[2]) - 1 : now.getMonth();
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
  const monthLabel = `${MONTHS_ID[monthIdx]} ${year}`;
  const first = `${year}-${pad(monthIdx + 1)}-01`;
  const last = `${year}-${pad(monthIdx + 1)}-${pad(daysInMonth)}`;

  const today = todayWib(now);
  const currentMonth = today.slice(0, 7) === `${year}-${pad(monthIdx + 1)}`;
  const inMonth = (leads || []).filter((l) => String(l?.tanggal || "").slice(0, 7) === `${year}-${pad(monthIdx + 1)}`);
  const dailyRows = buildDailyRows(inMonth);

  let periodEnd = last;
  let running = false;
  if (currentMonth) {
    running = true;
    const lastDataDate = dailyRows.length > 0 ? dailyRows[dailyRows.length - 1].tanggal : null;
    periodEnd = lastDataDate ? (lastDataDate < today ? lastDataDate : today) : today;
  }

  const dayCount = Number(periodEnd.slice(8, 10));
  const rowsInPeriod = dailyRows.filter((r) => r.tanggal >= first && r.tanggal <= periodEnd);
  const totals = buildTotals(rowsInPeriod);

  const conversion = totals.total > 0 ? (totals.closing / totals.total) * 100 : 0;
  const averagePerDay = dayCount > 0 ? totals.total / dayCount : 0;

  const sources = REPORT_SOURCES.map((name) => ({
    name,
    count: totals.perSumber[name] || 0,
    pct: totals.total > 0 ? ((totals.perSumber[name] || 0) / totals.total) * 100 : 0,
  })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  const topSource = sources[0]?.name || "-";
  const peakLeads = rowsInPeriod.reduce<DailyLeadRow | null>((best, r) => (!best || r.total > best.total ? r : best), null);
  const peakClosing = rowsInPeriod.reduce<DailyLeadRow | null>((best, r) => (!best || r.closing > best.closing ? r : best), null);
  const peakLeadsDate = peakLeads && peakLeads.total > 0 ? peakLeads.tanggal : null;
  const peakClosingDate = peakClosing && peakClosing.closing > 0 ? peakClosing.tanggal : null;

  const highlights: string[] = [];
  highlights.push(
    peakLeadsDate
      ? `Leads terbanyak: ${tanggalID(peakLeadsDate)} dengan ${nfmt(peakLeads!.total)} leads.`
      : "Belum ada leads pada periode ini."
  );
  highlights.push(
    peakClosingDate
      ? `Closing terbanyak: ${tanggalID(peakClosingDate)} dengan ${nfmt(peakClosing!.closing)} closing.`
      : "Belum ada closing pada periode ini."
  );
  highlights.push(
    (sources[0]?.count || 0) > 0
      ? `Sumber terbesar: ${SOURCE_LABEL[topSource] || topSource} dengan ${nfmt(sources[0].count)} leads (${sources[0].pct.toFixed(1)}%).`
      : "Sumber leads belum ada datanya pada periode ini."
  );

  const periodLabel = running
    ? `${Number(first.slice(8, 10))} sampai ${Number(periodEnd.slice(8, 10))} ${MONTHS_ID[monthIdx]} ${year}`
    : monthLabel;

  return {
    month: `${year}-${pad(monthIdx + 1)}`,
    monthLabel,
    periodLabel,
    running,
    periodStart: first,
    periodEnd,
    dayCount,
    totals,
    conversion,
    averagePerDay,
    sources,
    topSource,
    highlights,
    peakLeadsDate,
    peakClosingDate,
    peakLeads: peakLeads?.total || 0,
    peakClosing: peakClosing?.closing || 0,
  };
}

export function summaryText(summary: LeadsSummary): string {
  return [
    `Laporan Leads SAMAQU — ${summary.monthLabel}`,
    `Total leads: ${nfmt(summary.totals.total)}`,
    `Total closing: ${nfmt(summary.totals.closing)}`,
    `Konversi: ${summary.conversion.toFixed(1)}%`,
    `Sumber terbesar: ${SOURCE_LABEL[summary.topSource] || summary.topSource} (${nfmt(summary.sources[0]?.count || 0)})`,
  ].join("\n");
}

export function reportFileName(summary: LeadsSummary): string {
  const [y, mm] = summary.month.split("-");
  return `Laporan-Leads-SAMAQU-${MONTHS_ID[Number(mm) - 1]}-${y}.pdf`;
}

/* ────────────────────────────── tipografi & palet ────────────────────────────── */

export const PAGE_W = 595.28;
export const PAGE_H = 841.89;
export const MARGIN = 44;
export const CW = PAGE_W - MARGIN * 2; // 507.28
export const FOOTER_Y = 30;
export const FOOTER_TOP = FOOTER_Y + 32; // batas bawah konten

// Palet selaras halaman web /ops/leads/laporan: sky (leads) + orange (closing) di atas slate.
export const NAVY = "#0f172a";
export const INK = "#0f172a";
export const TEXT = "#334155";
export const SUB = "#64748b";
export const FAINT = "#94a3b8";
export const LINE = "#e2e8f0";
export const SOFT = "#f8fafc";
export const TRACK = "#eef2f6";
export const SKY = "#0ea5e9";
export const SKY_SOFT = "#e0f2fe";
export const ORANGE = "#f97316";
export const ORANGE_SOFT = "#ffedd5";
export const GREEN = "#16a34a";
export const GREEN_SOFT = "#dcfce7";

/** Warna per sumber leads (dipakai di bar sumber). */
const SOURCE_COLOR: Record<string, string> = {
  "Meta ads": "#3b82f6",
  WA: "#10b981",
  IG: "#ec4899",
  Website: "#6366f1",
};

export const hex = (h: string) => {
  const s = h.replace("#", "");
  return rgb(parseInt(s.slice(0, 2), 16) / 255, parseInt(s.slice(2, 4), 16) / 255, parseInt(s.slice(4, 6), 16) / 255);
};

export interface ReportFonts {
  regular: Uint8Array | ArrayBuffer;
  bold: Uint8Array | ArrayBuffer;
}

/** Font Inter di-embed dari repo (bukan font bawaan PDF viewer). */
export function loadReportFonts(): ReportFonts {
  const dir = path.join(process.cwd(), "src", "assets", "fonts");
  return {
    regular: fs.readFileSync(path.join(dir, "Inter-Regular.ttf")),
    bold: fs.readFileSync(path.join(dir, "Inter-SemiBold.ttf")),
  };
}

export interface Ctx {
  doc: PDFDocument;
  regular: PDFFont;
  bold: PDFFont;
  page: PDFPage;
  y: number;
}

/** Persegi panjang sudut membulat (r = radius). `y` = sisi BAWAH, seperti drawRectangle. */
export function rrect(
  page: PDFPage,
  o: { x: number; y: number; w: number; h: number; r?: number; fill?: string; border?: string; borderWidth?: number }
) {
  const r = Math.max(0, Math.min(o.r ?? 0, o.w / 2, o.h / 2));
  const bw = o.border ? o.borderWidth ?? 0.7 : 0;
  if (r === 0) {
    page.drawRectangle({
      x: o.x,
      y: o.y,
      width: o.w,
      height: o.h,
      color: o.fill ? hex(o.fill) : undefined,
      borderColor: o.border ? hex(o.border) : undefined,
      borderWidth: bw,
    });
    return;
  }
  const { w, h } = o;
  // drawSvgPath: titik asal di kiri-ATAS, sumbu y ke bawah → y yang dikirim = sisi atas.
  const d =
    `M ${r} 0 H ${w - r} A ${r} ${r} 0 0 1 ${w} ${r} V ${h - r} A ${r} ${r} 0 0 1 ${w - r} ${h} ` +
    `H ${r} A ${r} ${r} 0 0 1 0 ${h - r} V ${r} A ${r} ${r} 0 0 1 ${r} 0 Z`;
  page.drawSvgPath(d, {
    x: o.x,
    y: o.y + o.h,
    color: o.fill ? hex(o.fill) : undefined,
    borderColor: o.border ? hex(o.border) : undefined,
    borderWidth: bw,
  });
}

export function hline(page: PDFPage, y: number, x1 = MARGIN, x2 = MARGIN + CW, color = LINE, thickness = 0.6) {
  page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness, color: hex(color) });
}

export function text(page: PDFPage, font: PDFFont, value: string, o: { x: number; y: number; size?: number; color?: string }) {
  page.drawText(value, { x: o.x, y: o.y, size: o.size ?? 10, font, color: hex(o.color ?? INK) });
}

export function textRight(page: PDFPage, font: PDFFont, value: string, o: { right: number; y: number; size?: number; color?: string }) {
  const size = o.size ?? 10;
  page.drawText(value, { x: o.right - font.widthOfTextAtSize(value, size), y: o.y, size, font, color: hex(o.color ?? INK) });
}

export function textCenter(page: PDFPage, font: PDFFont, value: string, o: { center: number; y: number; size?: number; color?: string }) {
  const size = o.size ?? 10;
  page.drawText(value, { x: o.center - font.widthOfTextAtSize(value, size) / 2, y: o.y, size, font, color: hex(o.color ?? INK) });
}

/** Perkecil ukuran huruf sampai teks muat di lebar `max`. */
export function fitSize(font: PDFFont, value: string, max: number, start: number, min = 6): number {
  let size = start;
  while (size > min && font.widthOfTextAtSize(value, size) > max) size -= 0.25;
  return size;
}

export function wrap(value: string, font: PDFFont, size: number, maxWidth: number): string[] {
  // Normalisasi spasi tak biasa (NBSP / narrow no-break space dari toLocaleString).
  const clean = String(value).replace(/[    ⁠]/g, " ").replace(/\s+/g, " ").trim();
  // Batas aman 6%: sebagian glyph (tanda hubung panjang / tanda kurung) diukur lebih kecil
  // oleh fontkit daripada lebar gambar sebenarnya, jadi jangan pas-pasan.
  const limit = maxWidth * 0.94;
  const words = clean.split(" ");
  const out: string[] = [];
  let line = "";
  for (const w of words) {
    const candidate = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(candidate, size) <= limit) {
      line = candidate;
      continue;
    }
    if (line) out.push(line);
    if (font.widthOfTextAtSize(w, size) > limit) {
      let chunk = "";
      for (const ch of w) {
        if (font.widthOfTextAtSize(chunk + ch, size) <= limit) chunk += ch;
        else {
          out.push(chunk);
          chunk = ch;
        }
      }
      line = chunk;
    } else {
      line = w;
    }
  }
  if (line) out.push(line);
  return out;
}

/** Judul bagian: balok aksen sky di kiri + teks tebal. */
export function sectionTitle(ctx: Ctx, title: string, sub?: string) {
  rrect(ctx.page, { x: MARGIN, y: ctx.y - 3, w: 3, h: 13, r: 1.5, fill: SKY });
  text(ctx.page, ctx.bold, title, { x: MARGIN + 10, y: ctx.y, size: 11.5, color: INK });
  if (sub) textRight(ctx.page, ctx.regular, sub, { right: MARGIN + CW, y: ctx.y + 0.5, size: 8, color: FAINT });
  ctx.y -= 20;
}

const BAND_H = 96;

export function drawBand(page: PDFPage, regular: PDFFont, bold: PDFFont, o: { title: string; line: string; generatedAt: string; pill?: string }) {
  const top = PAGE_H;
  const bottom = PAGE_H - BAND_H;
  rrect(page, { x: 0, y: bottom, w: PAGE_W, h: BAND_H, fill: NAVY });
  // garis aksen di tepi bawah band
  rrect(page, { x: 0, y: bottom, w: PAGE_W, h: 3, fill: SKY });
  rrect(page, { x: 0, y: bottom, w: MARGIN + 46, h: 3, fill: ORANGE });

  text(page, bold, "SAMAQU", { x: MARGIN, y: top - 30, size: 12, color: "#ffffff" });
  const wm = bold.widthOfTextAtSize("SAMAQU", 12);
  text(page, regular, "LAPORAN INTERNAL", { x: MARGIN + wm + 9, y: top - 29.5, size: 7, color: "#7dd3fc" });
  textRight(page, regular, `Dibuat ${o.generatedAt}`, { right: MARGIN + CW, y: top - 29.5, size: 7.5, color: FAINT });

  text(page, bold, o.title, { x: MARGIN, y: top - 62, size: 23, color: "#ffffff" });
  text(page, regular, o.line, { x: MARGIN, y: top - 80, size: 9.5, color: "#cbd5e1" });

  if (o.pill) {
    const size = 7;
    const w = bold.widthOfTextAtSize(o.pill, size) + 18;
    rrect(page, { x: MARGIN + CW - w, y: top - 66, w, h: 17, r: 8.5, fill: ORANGE });
    textCenter(page, bold, o.pill, { center: MARGIN + CW - w / 2, y: top - 61, size, color: "#ffffff" });
  }
}

/* ────────────────────────────── blok halaman 1: ringkasan untuk pimpinan ────────────────────────────── */

export interface MonthFigures {
  leads: number;
  closing: number;
  /** Omzet dari lead yang closing (jumlah `leads.nominal`). */
  omzet: number;
  conversion: number;
}

export interface SourceFigures extends MonthFigures {
  name: string;
}

export function figuresOf(leads: LeadRow[]): MonthFigures {
  const closed = leads.filter((l) => l.status === "closing");
  return {
    leads: leads.length,
    closing: closed.length,
    omzet: closed.reduce((t, l) => t + (Number(l.nominal) || 0), 0),
    conversion: leads.length ? (closed.length / leads.length) * 100 : 0,
  };
}

export function sourceFigures(leads: LeadRow[]): SourceFigures[] {
  return REPORT_SOURCES.map((name) => ({ name, ...figuresOf(leads.filter((l) => l.sumber === name)) })).sort(
    (a, b) => b.omzet - a.omzet || b.leads - a.leads
  );
}

const juta = (n: number) => (n >= 1_000_000 ? `Rp${(n / 1_000_000).toLocaleString("id-ID", { maximumFractionDigits: 1 })} juta` : `Rp${nfmt(Math.round(n))}`);
const persen = (n: number) => `${n.toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`;

/** "naik 12% dari Oktober 2026"; konversi dibandingkan dalam poin. null = tidak ada pembanding. */
export function deltaText(now: number, before: number, label: string, poin = false): { text: string; up: boolean } | null {
  if (!before) return null;
  const diff = poin ? now - before : ((now - before) / before) * 100;
  const besar = Math.abs(diff).toLocaleString("id-ID", { maximumFractionDigits: 1 });
  return { text: `${diff >= 0 ? "naik" : "turun"} ${besar}${poin ? " poin" : "%"} dari ${label}`, up: diff >= 0 };
}

/** Tiga kalimat inti. Hanya fakta dari angka yang sama; tidak menebak penyebab. */
export function keyPoints(now: MonthFigures, before: MonthFigures | null, beforeLabel: string, sources: SourceFigures[]): string[] {
  if (!now.leads) return ["Belum ada leads pada periode ini."];
  const out: string[] = [];
  const d = before ? deltaText(now.omzet, before.omzet, beforeLabel) : null;
  out.push(`Omzet dari leads ${juta(now.omzet)} dari ${nfmt(now.closing)} closing${d ? `, ${d.text}` : ""}.`);
  const top = sources[0];
  if (top && top.omzet > 0) out.push(`${SOURCE_LABEL[top.name]} penyumbang omzet terbesar: ${juta(top.omzet)} (${persen((top.omzet / now.omzet) * 100)} dari total).`);
  const weak = sources.filter((x) => x.leads >= 20 && x.conversion < now.conversion).sort((a, b) => a.conversion - b.conversion)[0];
  if (weak) out.push(`Perlu perhatian: ${SOURCE_LABEL[weak.name]} membawa ${nfmt(weak.leads)} leads tetapi hanya ${nfmt(weak.closing)} closing (${persen(weak.conversion)}).`);
  return out;
}

function drawHeadline(ctx: Ctx, now: MonthFigures, before: MonthFigures | null, beforeLabel: string) {
  const { page, regular, bold } = ctx;
  // Omzet satu baris penuh (angka terpenting), tiga angka pendukung di bawahnya.
  const heroH = 86;
  rrect(page, { x: MARGIN, y: ctx.y - heroH, w: CW, h: heroH, r: 14, fill: NAVY });
  text(page, regular, "Omzet dari leads", { x: MARGIN + 20, y: ctx.y - 24, size: 10, color: "#cbd5e1" });
  text(page, bold, `Rp${nfmt(Math.round(now.omzet))}`, { x: MARGIN + 20, y: ctx.y - 56, size: 30, color: "#ffffff" });
  const d = before ? deltaText(now.omzet, before.omzet, beforeLabel) : null;
  if (d) text(page, bold, d.text, { x: MARGIN + 20, y: ctx.y - 74, size: 9, color: d.up ? "#86efac" : "#fca5a5" });
  ctx.y -= heroH + 10;

  const cards = [
    { label: "Closing", value: nfmt(now.closing), d: before && deltaText(now.closing, before.closing, beforeLabel) },
    { label: "Leads masuk", value: nfmt(now.leads), d: before && deltaText(now.leads, before.leads, beforeLabel) },
    { label: "Konversi", value: persen(now.conversion), d: before && deltaText(now.conversion, before.conversion, beforeLabel, true) },
  ];
  const gap = 10;
  const w = (CW - gap * 2) / 3;
  const h = 70;
  cards.forEach((c, i) => {
    const x = MARGIN + i * (w + gap);
    rrect(page, { x, y: ctx.y - h, w, h, r: 12, fill: SOFT, border: LINE });
    text(page, regular, c.label, { x: x + 14, y: ctx.y - 19, size: 9, color: SUB });
    text(page, bold, c.value, { x: x + 14, y: ctx.y - 45, size: 23, color: INK });
    if (c.d) text(page, regular, c.d.text, { x: x + 14, y: ctx.y - 60, size: fitSize(regular, c.d.text, w - 28, 8, 6), color: c.d.up ? GREEN : "#dc2626" });
  });
  ctx.y -= h;
}

function drawKeyPoints(ctx: Ctx, points: string[]) {
  const { page, regular, bold } = ctx;
  points.forEach((p, i) => {
    const lines = wrap(p, regular, 10.5, CW - 34);
    page.drawCircle({ x: MARGIN + 9, y: ctx.y + 3.5, size: 8.5, color: hex(NAVY) });
    textCenter(page, bold, String(i + 1), { center: MARGIN + 9, y: ctx.y + 0.5, size: 8.5, color: "#ffffff" });
    lines.forEach((l) => {
      text(page, regular, l, { x: MARGIN + 26, y: ctx.y, size: 10.5, color: INK });
      ctx.y -= 14;
    });
    ctx.y -= 6;
  });
}

/** Tabel ringkas: kolom pertama rata kiri, angka rata kanan. */
function drawSimpleTable(ctx: Ctx, head: string[], rows: string[][], totalRow?: string[]) {
  const { page, regular, bold } = ctx;
  const rights = [0, MARGIN + 210, MARGIN + 290, MARGIN + 380, MARGIN + CW - 8];
  const cell = (font: PDFFont, v: string, i: number, y: number, size: number, color: string) =>
    i === 0 ? text(page, font, v, { x: MARGIN + 8, y, size, color }) : textRight(page, font, v, { right: rights[i], y, size, color });
  head.forEach((v, i) => cell(regular, v, i, ctx.y, 8.5, SUB));
  ctx.y -= 8;
  hline(page, ctx.y, MARGIN, MARGIN + CW, LINE, 0.8);
  rows.forEach((r) => {
    r.forEach((v, i) => cell(i === 0 || i === 4 ? bold : regular, v, i, ctx.y - 15, 10, INK));
    ctx.y -= 22;
    hline(page, ctx.y, MARGIN, MARGIN + CW, "#f1f5f9", 0.6);
  });
  if (totalRow) {
    rrect(page, { x: MARGIN, y: ctx.y - 24, w: CW, h: 22, r: 6, fill: "#f1f5f9" });
    totalRow.forEach((v, i) => cell(bold, v, i, ctx.y - 17, 10, INK));
    ctx.y -= 24;
  }
}

function weeklyBlocks(rows: DailyLeadRow[]) {
  const out: { label: string; total: number; closing: number; omzet: number }[] = [];
  for (let i = 0; i < rows.length; i += 7) {
    const chunk = rows.slice(i, i + 7);
    const a = Number(chunk[0].tanggal.slice(8, 10));
    const b = Number(chunk[chunk.length - 1].tanggal.slice(8, 10));
    const month = MONTHS_ID_SHORT[Number(chunk[0].tanggal.slice(5, 7)) - 1];
    out.push({
      label: `${a === b ? a : `${a}-${b}`} ${month}${chunk.length < 7 ? ` (${chunk.length} hari)` : ""}`,
      total: chunk.reduce((s, r) => s + r.total, 0),
      closing: chunk.reduce((s, r) => s + r.closing, 0),
      omzet: chunk.reduce((s, r) => s + (r.nominal || 0), 0),
    });
  }
  return out;
}

/* ────────────────────────────── halaman 2: tabel harian ────────────────────────────── */

/** Titik warna judul kolom sumber di rekap harian (sama dengan tabel di halaman web). */
const DAILY_DOT: Record<string, string> = { "Meta ads": "#8b5cf6", WA: "#22c55e", IG: "#ec4899", Website: "#3b82f6" };
const DAILY_LABEL: Record<string, string> = { "Meta ads": "META ADS", WA: "WA", IG: "IG", Website: "WEBSITE" };

const COL_TANGGAL = 96;
const COL_SOURCE = 48;
const COL_TOTAL = 60;
const COL_CLOSING = 50;

function tableColumns() {
  const tanggal = MARGIN;
  const sources = REPORT_SOURCES.map((_, i) => tanggal + COL_TANGGAL + i * COL_SOURCE);
  const total = tanggal + COL_TANGGAL + REPORT_SOURCES.length * COL_SOURCE;
  const closing = total + COL_TOTAL;
  return { tanggal, sources, total, closing, nominalRight: MARGIN + CW - 12 };
}

const rpPenuh = (n: number) => `Rp${nfmt(Math.round(n))}`;

/** Judul kolom ringan (huruf besar abu-abu, titik warna di sumber), seperti tabel Rekap harian di halaman web. */
function drawTableHeader(ctx: Ctx, h: number) {
  const page = ctx.page;
  const cols = tableColumns();
  const base = ctx.y - h / 2 - 2.4;
  const o = { size: 7.2, color: SUB };
  text(page, ctx.bold, "TANGGAL", { x: cols.tanggal + 12, y: base, ...o });
  REPORT_SOURCES.forEach((s, i) => {
    const right = cols.sources[i] + COL_SOURCE - 8;
    const label = DAILY_LABEL[s];
    const w = ctx.bold.widthOfTextAtSize(label, o.size);
    page.drawCircle({ x: right - w - 7, y: base + 2.6, size: 2.4, color: hex(DAILY_DOT[s]) });
    textRight(page, ctx.bold, label, { right, y: base, ...o });
  });
  textRight(page, ctx.bold, "TOTAL LEADS", { right: cols.total + COL_TOTAL - 4, y: base, ...o });
  textRight(page, ctx.bold, "CLOSING", { right: cols.closing + COL_CLOSING - 4, y: base, ...o });
  textRight(page, ctx.bold, "NOMINAL", { right: cols.nominalRight, y: base, ...o });
  hline(page, ctx.y - h, MARGIN, MARGIN + CW, LINE, 0.8);
  ctx.y -= h;
}

function drawTableRow(ctx: Ctx, row: DailyLeadRow, o: { rowH: number; total?: boolean; today?: boolean }) {
  const page = ctx.page;
  const cols = tableColumns();
  const y = ctx.y - o.rowH;
  const size = o.rowH < 20 ? 8.8 : 9.8;
  const baseline = y + (o.rowH - size * 0.72) / 2;

  if (o.total) {
    rrect(page, { x: MARGIN, y, w: CW, h: o.rowH, r: 8, fill: "#f1f5f9" });
  } else if (o.today) {
    rrect(page, { x: MARGIN, y, w: CW, h: o.rowH, r: 6, fill: "#fff7ed" });
  }

  const num = (v: number, rightX: number, strong = false) =>
    textRight(page, strong || o.total ? ctx.bold : ctx.regular, nfmt(v), {
      right: rightX,
      y: baseline,
      size,
      color: !o.total && v === 0 ? "#cbd5e1" : INK,
    });

  if (o.total) {
    text(page, ctx.bold, "Total", { x: cols.tanggal + 12, y: baseline, size, color: INK });
  } else {
    const day = Number(row.tanggal.slice(8, 10));
    const label = `${day} ${MONTHS_ID_SHORT[Number(row.tanggal.slice(5, 7)) - 1]}`;
    text(page, ctx.bold, label, { x: cols.tanggal + 12, y: baseline, size, color: INK });
    if (o.today) {
      const lw = ctx.bold.widthOfTextAtSize(label, size);
      const tag = "HARI INI";
      const tw = ctx.bold.widthOfTextAtSize(tag, 6.3) + 12;
      rrect(page, { x: cols.tanggal + 12 + lw + 7, y: y + o.rowH / 2 - 6, w: tw, h: 12, r: 6, fill: ORANGE_SOFT });
      textCenter(page, ctx.bold, tag, { center: cols.tanggal + 12 + lw + 7 + tw / 2, y: y + o.rowH / 2 - 2.2, size: 6.3, color: "#c2410c" });
    }
  }
  REPORT_SOURCES.forEach((s, i) => num(row.perSumber[s] || 0, cols.sources[i] + COL_SOURCE - 8));
  num(row.total, cols.total + COL_TOTAL - 4, true);
  num(row.closing, cols.closing + COL_CLOSING - 4, true);
  const nominal = row.nominal || 0;
  textRight(page, o.total ? ctx.bold : ctx.regular, rpPenuh(nominal), {
    right: cols.nominalRight,
    y: baseline,
    size,
    color: !o.total && nominal === 0 ? "#cbd5e1" : INK,
  });

  ctx.y = y;
  if (!o.total) hline(page, ctx.y, MARGIN, MARGIN + CW, "#f1f5f9", 0.6);
}

/* ────────────────────────────── halaman Agent / Admin / dibantu Surya ────────────────────────────── */

/** Angka Agent dari AI Performance Center (`/api/ops/ai-performance` → `stats`), satu sumber dengan dashboard itu. */
export interface AgentStats {
  leadsFromChat?: number | null;
  closing?: number | null;
  nominal?: number | null;
}

export interface GroupStat {
  key: "agent" | "admin" | "helper";
  name: string;
  caption: string;
  color: string;
  leads: number;
  closing: number;
  nominal: number;
  shareClosing: number;
  shareNominal: number;
  /** Kelompok sisa: leads, konversi, dan rata-rata tidak punya pembagi yang adil, jadi tidak ditampilkan. */
  noLeads: boolean;
}

const AGENT_COLOR = SKY;
const HELPER_COLOR = "#475569";
/** Warna tiap admin (urut nominal). Admin baru otomatis kebagian warna berikutnya. */
const ADMIN_PALETTE = ["#f97316", "#14b8a6", "#e11d48", "#8b5cf6", "#eab308", "#22c55e", "#ec4899", "#6366f1"];
/** Nama orang yang menyelesaikan closing di luar Agent dan admin ber-PIC (sisa). Sama dengan halaman laporan. */
const HELPER_NAME = "Surya";

/**
 * Logika SAMA dengan `buildAgentAdminHelper` di halaman /ops/leads/laporan: Agent = AI Performance Center;
 * Admin = tiap nama PIC selain "Agent" (kolom `leads.pic`); Dibantu Surya = SISA closing dan nominal
 * (total dikurangi Agent dan semua admin).
 */
export function buildGroupStats(
  totals: { closing: number; nominal: number },
  ai: AgentStats,
  leads: LeadRow[]
): GroupStat[] {
  const agent = {
    leads: Number(ai?.leadsFromChat) || 0,
    closing: Number(ai?.closing) || 0,
    nominal: Number(ai?.nominal) || 0,
  };

  const byName = new Map<string, { name: string; leads: number; closing: number; nominal: number }>();
  for (const l of leads || []) {
    const name = String(l.pic ?? "").trim();
    if (!name || name.toLowerCase() === "agent") continue;
    const key = name.toLowerCase();
    if (!byName.has(key)) byName.set(key, { name, leads: 0, closing: 0, nominal: 0 });
    const row = byName.get(key)!;
    row.leads += 1;
    if (l.status === "closing") {
      row.closing += 1;
      row.nominal += Number(l.nominal) || 0;
    }
  }
  const admins = [...byName.values()].sort((a, b) => b.nominal - a.nominal || b.leads - a.leads);

  const adminClosing = admins.reduce((s, a) => s + a.closing, 0);
  const adminNominal = admins.reduce((s, a) => s + a.nominal, 0);
  const helper = {
    closing: Math.max(0, (Number(totals.closing) || 0) - agent.closing - adminClosing),
    nominal: Math.max(0, (Number(totals.nominal) || 0) - agent.nominal - adminNominal),
  };

  const totalClosing = agent.closing + adminClosing + helper.closing;
  const totalNominal = agent.nominal + adminNominal + helper.nominal;
  const share = (v: number, t: number) => (t > 0 ? (v / t) * 100 : 0);

  const out: GroupStat[] = [
    {
      key: "agent",
      name: "Agent",
      caption: "AI agent WhatsApp",
      color: AGENT_COLOR,
      ...agent,
      shareClosing: share(agent.closing, totalClosing),
      shareNominal: share(agent.nominal, totalNominal),
      noLeads: false,
    },
  ];
  admins.forEach((a, i) => {
    out.push({
      key: "admin",
      name: a.name,
      caption: "Admin · lead ber-PIC",
      color: ADMIN_PALETTE[i % ADMIN_PALETTE.length],
      leads: a.leads,
      closing: a.closing,
      nominal: a.nominal,
      shareClosing: share(a.closing, totalClosing),
      shareNominal: share(a.nominal, totalNominal),
      noLeads: false,
    });
  });
  out.push({
    key: "helper",
    name: `Dibantu ${HELPER_NAME}`,
    caption: "Sisa closing manual",
    color: HELPER_COLOR,
    leads: 0,
    closing: helper.closing,
    nominal: helper.nominal,
    shareClosing: share(helper.closing, totalClosing),
    shareNominal: share(helper.nominal, totalNominal),
    noLeads: true,
  });
  return out;
}

const rp = (n: number) => `Rp ${nfmt(Math.round(n))}`;
const pctText = (n: number) => `${n.toFixed(1)}%`;

const GROUP_CARD_H = 224;

/** Satu kartu kelompok: ikon inisial + nama, blok warna (closing + nominal penuh), bar share nominal, tiga baris info. */
function drawGroupCard(ctx: Ctx, g: GroupStat, x: number, top: number, w: number) {
  const page = ctx.page;
  const y = top - GROUP_CARD_H;
  const pad = 12;
  rrect(page, { x, y, w, h: GROUP_CARD_H, r: 12, fill: "#ffffff", border: LINE });

  // kepala: lingkaran inisial + nama + keterangan
  page.drawCircle({ x: x + pad + 12, y: top - pad - 12, size: 12, color: hex(g.color) });
  textCenter(page, ctx.bold, (g.key === "helper" ? HELPER_NAME : g.name).charAt(0).toUpperCase(), {
    center: x + pad + 12,
    y: top - pad - 15.5,
    size: 10,
    color: "#ffffff",
  });
  const nameX = x + pad + 30;
  const nameMax = w - pad * 2 - 30;
  text(page, ctx.bold, g.name, { x: nameX, y: top - pad - 9, size: fitSize(ctx.bold, g.name, nameMax, 10.5, 7), color: INK });
  text(page, ctx.regular, g.caption, { x: nameX, y: top - pad - 20, size: fitSize(ctx.regular, g.caption, nameMax, 7.5, 6), color: SUB });

  // blok warna
  const heroH = 74;
  const heroTop = top - pad - 34;
  const heroY = heroTop - heroH;
  rrect(page, { x: x + pad, y: heroY, w: w - pad * 2, h: heroH, r: 9, fill: g.color });
  text(page, ctx.bold, g.key === "helper" ? "CLOSING · ANGKA SISA" : "CLOSING", {
    x: x + pad + 10,
    y: heroTop - 15,
    size: fitSize(ctx.bold, "CLOSING · ANGKA SISA", w - pad * 2 - 62, 6.8, 5.5),
    color: "#ffffff",
  });
  // persen porsi closing (pil putih)
  const pill = pctText(g.shareClosing);
  const pw = ctx.bold.widthOfTextAtSize(pill, 7.5) + 12;
  rrect(page, { x: x + w - pad - 8 - pw, y: heroTop - 21, w: pw, h: 14, r: 7, fill: "#ffffff" });
  textCenter(page, ctx.bold, pill, { center: x + w - pad - 8 - pw / 2, y: heroTop - 17, size: 7.5, color: g.color });
  text(page, ctx.bold, nfmt(g.closing), { x: x + pad + 10, y: heroTop - 44, size: 26, color: "#ffffff" });
  const nom = rp(g.nominal);
  text(page, ctx.bold, nom, { x: x + pad + 10, y: heroTop - 62, size: fitSize(ctx.bold, nom, w - pad * 2 - 20, 11.5, 7.5), color: "#ffffff" });

  // share nominal
  let cy = heroY - 18;
  text(page, ctx.bold, "SHARE NOMINAL", { x: x + pad, y: cy, size: 6.5, color: SUB });
  textRight(page, ctx.bold, pctText(g.shareNominal), { right: x + w - pad, y: cy, size: 8, color: INK });
  cy -= 10;
  rrect(page, { x: x + pad, y: cy - 6, w: w - pad * 2, h: 6, r: 3, fill: TRACK });
  const fw = ((w - pad * 2) * Math.max(0, Math.min(100, g.shareNominal))) / 100;
  if (fw > 0) rrect(page, { x: x + pad, y: cy - 6, w: Math.max(fw, 6), h: 6, r: 3, fill: g.color });

  // tiga baris info
  const avg = g.closing > 0 ? g.nominal / g.closing : 0;
  const rows: [string, string][] = [
    ["Leads", g.noLeads ? "—" : nfmt(g.leads)],
    ["Konversi", g.noLeads ? "—" : pctText(g.leads > 0 ? (g.closing / g.leads) * 100 : 0)],
    ["Rata-rata", g.noLeads ? "—" : g.closing > 0 ? rp(avg) : "—"],
  ];
  cy -= 14;
  rows.forEach(([label, value], i) => {
    hline(page, cy + 4, x + pad, x + w - pad, "#f1f5f9", 0.6);
    text(page, ctx.regular, label, { x: x + pad, y: cy - 8, size: 8, color: SUB });
    textRight(page, ctx.bold, value, { right: x + w - pad, y: cy - 8, size: fitSize(ctx.bold, value, w - pad * 2 - 44, 9, 6.5), color: INK });
    cy -= 20;
    void i;
  });
}

/** Gambar seluruh halaman kelompok (judul band sudah digambar pemanggil). */
function drawGroupsPage(ctx: Ctx, groups: GroupStat[]) {
  const page = ctx.page;
  const totalClosing = groups.reduce((s, g) => s + g.closing, 0);
  const totalNominal = groups.reduce((s, g) => s + g.nominal, 0);

  // 1) bar porsi closing (bertumpuk) + legenda
  sectionTitle(ctx, "Porsi closing", `${nfmt(totalClosing)} closing · ${rp(totalNominal)}`);
  const barH = 14;
  const gapW = 2;
  const active = groups.filter((g) => g.closing > 0);
  const usable = CW - gapW * Math.max(0, active.length - 1);
  rrect(page, { x: MARGIN, y: ctx.y - barH, w: CW, h: barH, r: 7, fill: TRACK });
  let bx = MARGIN;
  active.forEach((g) => {
    const w = (g.closing / Math.max(1, totalClosing)) * usable;
    if (w > 0) rrect(page, { x: bx, y: ctx.y - barH, w, h: barH, r: Math.min(5, w / 2), fill: g.color });
    bx += w + gapW;
  });
  ctx.y -= barH + 16;
  let lx = MARGIN;
  groups.forEach((g) => {
    const label = `${g.name}  ${pctText(g.shareClosing)}`;
    const lw = ctx.regular.widthOfTextAtSize(label, 8.5) + 22;
    if (lx + lw > MARGIN + CW) return; // legenda tidak boleh melebar keluar halaman
    page.drawCircle({ x: lx + 3.5, y: ctx.y + 3, size: 3.2, color: hex(g.color) });
    text(page, ctx.regular, label, { x: lx + 12, y: ctx.y, size: 8.5, color: TEXT });
    lx += lw + 6;
  });
  ctx.y -= 26;

  // 2) kartu kelompok (maks 4 per baris)
  sectionTitle(ctx, "Rincian per kelompok");
  const perRow = Math.min(4, Math.max(1, groups.length));
  const gap = 10;
  const w = (CW - gap * (perRow - 1)) / perRow;
  for (let i = 0; i < groups.length; i += perRow) {
    groups.slice(i, i + perRow).forEach((g, j) => drawGroupCard(ctx, g, MARGIN + j * (w + gap), ctx.y, w));
    ctx.y -= GROUP_CARD_H + 12;
  }
  ctx.y -= 6;

  // 3) cara membaca angka
  sectionTitle(ctx, "Cara membaca angka ini");
  const notes = [
    "Persen di pojok kartu = porsi dari total closing. Share nominal = porsi dari total omzet.",
    `Dibantu ${HELPER_NAME} adalah sisa closing (total dikurangi Agent dan admin), jadi leads dan konversinya tidak ditampilkan.`,
    "Konversi Agent dan admin memakai pembagi berbeda, jadi jangan dibandingkan langsung.",
  ];
  const lines = notes.map((n) => wrap(n, ctx.regular, 8.5, CW - 40));
  const h = lines.reduce((t, l) => t + l.length * 11.5 + 3, 0) + 20;
  rrect(page, { x: MARGIN, y: ctx.y - h, w: CW, h, r: 10, fill: SOFT, border: LINE });
  let ny = ctx.y - 16;
  lines.forEach((ls) => {
    page.drawCircle({ x: MARGIN + 15, y: ny + 3, size: 1.8, color: hex(SKY) });
    ls.forEach((l) => {
      text(page, ctx.regular, l, { x: MARGIN + 24, y: ny, size: 8.5, color: TEXT });
      ny -= 11.5;
    });
    ny -= 3;
  });
  ctx.y -= h;
}

/* ────────────────────────────── footer ────────────────────────────── */

export function drawFooters(doc: PDFDocument, regular: PDFFont, bold: PDFFont) {
  const pages = doc.getPages();
  pages.forEach((page, i) => {
    hline(page, FOOTER_Y + 14, MARGIN, MARGIN + CW, LINE, 0.6);
    page.drawCircle({ x: MARGIN + 3, y: FOOTER_Y + 2.8, size: 2.2, color: hex(SKY) });
    page.drawText("SAMAQU Internal · rahasia", { x: MARGIN + 11, y: FOOTER_Y, size: 8, font: regular, color: hex(FAINT) });
    const t = `Halaman ${i + 1} dari ${pages.length}`;
    page.drawText(t, { x: MARGIN + CW - regular.widthOfTextAtSize(t, 8), y: FOOTER_Y, size: 8, font: regular, color: hex(FAINT) });
    void bold;
  });
}

/* ────────────────────────────── perakit laporan ────────────────────────────── */

export function tableRows(summary: LeadsSummary, dailyRows: DailyLeadRow[]): DailyLeadRow[] {
  const byDate = new Map(dailyRows.map((r) => [r.tanggal, r]));
  const out: DailyLeadRow[] = [];
  for (let day = 1; day <= summary.dayCount; day++) {
    const iso = `${summary.month}-${pad(day)}`;
    out.push(byDate.get(iso) || { tanggal: iso, perSumber: {}, perSumberClosing: {}, total: 0, closing: 0, closingMetaAds: 0 });
  }
  return out;
}

export interface BuiltLeadsReport {
  bytes: Uint8Array;
  summary: LeadsSummary & { dailyRowsInPeriod: DailyLeadRow[] };
  rows: DailyLeadRow[];
  pageCount: number;
}

/** Lama dari lead masuk sampai beli. Rincian per lead ada di CSV panel. */
function drawJeda(ctx: Ctx, t: LeadTransaksiReport) {
  const { page, regular, bold } = ctx;
  const dec = (v: number) => v.toLocaleString("id-ID", { maximumFractionDigits: 1 });
  sectionTitle(ctx, "Berapa lama dari lead masuk sampai beli?", t.jedaRata === null ? undefined : `rata-rata ${dec(t.jedaRata)} hari`);
  const max = Math.max(1, ...t.sebaran.map((b) => b.count));
  const colors = [GREEN, SKY, ORANGE, "#dc2626"];
  t.sebaran.forEach((b, i) => {
    const barX = MARGIN + 110;
    const barW = CW - 110 - 40;
    text(page, regular, b.label, { x: MARGIN, y: ctx.y, size: 9, color: TEXT });
    rrect(page, { x: barX, y: ctx.y - 2, w: barW, h: 9, r: 4.5, fill: TRACK });
    if (b.count > 0) rrect(page, { x: barX, y: ctx.y - 2, w: Math.max(9, (b.count / max) * barW), h: 9, r: 4.5, fill: colors[i] });
    textRight(page, bold, nfmt(b.count), { right: MARGIN + CW, y: ctx.y, size: 9, color: INK });
    ctx.y -= 22;
  });

  ctx.y -= 8;
  const notes = [
    t.tanpaTautan > 0 ? `${nfmt(t.tanpaTautan)} closing belum tertaut ke order, jadi tidak ikut dihitung di sini.` : "",
    t.batal > 0 ? `${nfmt(t.batal)} lead berstatus Batal tidak dihitung.` : "",
  ].filter(Boolean);
  notes.forEach((n) =>
    wrap(n, regular, 8, CW).forEach((l) => {
      text(page, regular, l, { x: MARGIN, y: ctx.y, size: 8, color: FAINT });
      ctx.y -= 11;
    }),
  );
}

export async function buildLeadsReportPdf(
  input: LeadsReportInput & { fonts?: ReportFonts; agent?: AgentStats | null; transaksi?: LeadTransaksiReport | null; prevLeads?: LeadRow[] | null }
): Promise<BuiltLeadsReport> {
  const now = input.now ?? new Date();
  const summary = summarizeLeadsReport({ month: input.month, leads: input.leads, now });
  const allDaily = buildDailyRows(input.leads || []).filter((r) => r.tanggal >= summary.periodStart && r.tanggal <= summary.periodEnd);
  const full = { ...summary, dailyRowsInPeriod: allDaily };
  const rows = tableRows(summary, allDaily);

  const fonts = input.fonts ?? loadReportFonts();
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  // PENTING: subset TIDAK dipakai. Subsetting pdf-lib memutus sebagian glyph Inter
  // (huruf/angka hilang di hasil render), jadi font di-embed utuh — ukuran PDF tetap
  // di bawah 1 MB dan teksnya benar.
  const regular = await doc.embedFont(fonts.regular, { subset: false, features: { calt: false, ccmp: false } });
  const bold = await doc.embedFont(fonts.bold, { subset: false, features: { calt: false, ccmp: false } });

  /* ═══ Halaman 1 — ringkasan eksekutif ═══ */
  const ctx: Ctx = { doc, regular, bold, page: doc.addPage([PAGE_W, PAGE_H]), y: PAGE_H };
  drawBand(ctx.page, regular, bold, {
    title: "Ringkasan Leads dan Closing",
    line: `Periode ${summary.periodLabel}  ·  ${summary.dayCount} hari`,
    generatedAt: generatedAtID(now),
    pill: summary.running ? "DATA BERJALAN" : undefined,
  });
  ctx.y = PAGE_H - BAND_H - 20;

  const periodLeads = (input.leads || []).filter((l) => l.tanggal >= summary.periodStart && l.tanggal <= summary.periodEnd);
  const current = figuresOf(periodLeads);
  const sources = sourceFigures(periodLeads);
  // Pembanding: bulan sebelumnya; bila bulan ini masih berjalan, hanya sampai tanggal yang sama.
  const [year, month] = summary.month.split("-").map(Number);
  const prevMonth = new Date(Date.UTC(year, month - 2, 1));
  const prevLeads = (input.prevLeads || []).filter((l) => !summary.running || Number(String(l.tanggal).slice(8, 10)) <= summary.dayCount);
  // Closing di data leads Oktober 2026 ke belakang tidak lengkap, jadi tidak dipakai sebagai pembanding.
  const prevOk = prevMonth.toISOString().slice(0, 7) >= "2026-11";
  const before = prevOk && prevLeads.length ? figuresOf(prevLeads) : null;
  const beforeLabel = `${summary.running ? `1-${summary.dayCount} ` : ""}${MONTHS_ID[prevMonth.getUTCMonth()]}`;

  drawHeadline(ctx, current, before, beforeLabel);

  ctx.y -= 28;
  sectionTitle(ctx, "Yang perlu diketahui");
  drawKeyPoints(ctx, keyPoints(current, before, beforeLabel, sources));

  ctx.y -= 14;
  sectionTitle(ctx, "Hasil per sumber leads");
  const known = sources.reduce((t, x) => t + x.leads, 0);
  drawSimpleTable(
    ctx,
    ["Sumber", "Leads", "Closing", "Konversi", "Omzet"],
    sources.map((x) => [SOURCE_LABEL[x.name] || x.name, nfmt(x.leads), nfmt(x.closing), persen(x.conversion), `Rp${nfmt(x.omzet)}`]),
    // Total memakai semua lead (termasuk yang sumbernya kosong), sama dengan angka di atas.
    [known === current.leads ? "Total" : "Total (termasuk tanpa sumber)", nfmt(current.leads), nfmt(current.closing), persen(current.conversion), `Rp${nfmt(current.omzet)}`]
  );

  ctx.y -= 30;
  sectionTitle(ctx, "Per minggu");
  drawSimpleTable(
    ctx,
    ["Periode", "Leads", "Closing", "Konversi", "Omzet"],
    weeklyBlocks(rows).map((b) => [b.label, nfmt(b.total), nfmt(b.closing), persen(b.total ? (b.closing / b.total) * 100 : 0), `Rp${nfmt(b.omzet)}`])
  );

  const slimBand = (title: string, sub: string) => {
    rrect(ctx.page, { x: 0, y: PAGE_H - 56, w: PAGE_W, h: 56, fill: NAVY });
    rrect(ctx.page, { x: 0, y: PAGE_H - 56, w: PAGE_W, h: 2.5, fill: SKY });
    rrect(ctx.page, { x: 0, y: PAGE_H - 56, w: MARGIN + 46, h: 2.5, fill: ORANGE });
    text(ctx.page, bold, title, { x: MARGIN, y: PAGE_H - 28, size: 15, color: "#ffffff" });
    text(ctx.page, regular, sub, { x: MARGIN, y: PAGE_H - 43, size: 8, color: "#cbd5e1" });
    textRight(ctx.page, bold, "SAMAQU", { right: MARGIN + CW, y: PAGE_H - 30, size: 10, color: "#ffffff" });
    ctx.y = PAGE_H - 56 - 18;
  };
  /* ═══ Halaman 2 — tim & kecepatan (bagian yang datanya gagal dimuat dilewati) ═══ */
  if (input.agent || input.transaksi) {
    ctx.page = doc.addPage([PAGE_W, PAGE_H]);
    slimBand("Tim dan Kecepatan Closing", `${summary.periodLabel}${summary.running ? " · data berjalan" : ""}`);
    if (input.agent) {
      const groups = buildGroupStats({ closing: summary.totals.closing, nominal: current.omzet }, input.agent, periodLeads);
      drawGroupsPage(ctx, groups);
      ctx.y -= 28;
    }
    if (input.transaksi) drawJeda(ctx, input.transaksi);
  }

  /* ═══ Halaman rekap data harian ═══ */
  ctx.page = doc.addPage([PAGE_W, PAGE_H]);
  slimBand("Rekap Data Harian", `${summary.periodLabel}${summary.running ? " · data berjalan" : ""} · ${summary.dayCount} hari`);

  const headH = 26;
  const notesBlock = 44;
  const availRows = ctx.y - headH - FOOTER_TOP - notesBlock - 10;
  const rowH = Math.max(18, Math.min(26, Math.floor(availRows / (Math.max(1, rows.length) + 1))));

  drawTableHeader(ctx, headH);
  const totals = summary.totals;
  const totalNominal = rows.reduce((t, r) => t + (r.nominal || 0), 0);
  const totalRow: DailyLeadRow = {
    tanggal: summary.periodEnd,
    perSumber: totals.perSumber,
    perSumberClosing: {},
    total: totals.total,
    closing: totals.closing,
    closingMetaAds: totals.closingMetaAds,
    nominal: totalNominal,
  };

  // Urutan seperti tabel Rekap harian di halaman web: hari terbaru PALING ATAS, hari ini diberi penanda.
  const today = todayWib(now);
  const ordered = [...rows].reverse();
  ordered.forEach((row, i) => {
    const last = i === ordered.length - 1;
    const needed = rowH + (last ? rowH + 6 : 0);
    if (ctx.y - needed < FOOTER_TOP) {
      ctx.page = doc.addPage([PAGE_W, PAGE_H]);
      slimBand("Rekap Data Harian (lanjutan)", `${summary.periodLabel}${summary.running ? " · data berjalan" : ""}`);
      drawTableHeader(ctx, headH);
    }
    drawTableRow(ctx, row, { rowH, today: summary.running && row.tanggal === today });
  });

  if (ctx.y - rowH - 6 < FOOTER_TOP) {
    ctx.page = doc.addPage([PAGE_W, PAGE_H]);
    slimBand("Rekap Data Harian (lanjutan)", `${summary.periodLabel}${summary.running ? " · data berjalan" : ""}`);
    drawTableHeader(ctx, headH);
  }
  ctx.y -= 6;
  drawTableRow(ctx, totalRow, { rowH, total: true });

  // Catatan definisi & sumber data
  ctx.y -= 16;
  const notesText = [
    "Konversi = Total closing ÷ Total leads pada periode laporan. Nominal = jumlah nominal closing pada hari itu. Hari terbaru di paling atas.",
    "Hari tanpa data tetap ditampilkan dengan angka 0. Sumber data: tabel leads pada dashboard internal SAMAQU (/ops/leads).",
  ];
  notesText.forEach((n) => {
    wrap(n, regular, 7.8, CW).forEach((l) => {
      text(ctx.page, regular, l, { x: MARGIN, y: ctx.y, size: 7.8, color: FAINT });
      ctx.y -= 10.5;
    });
  });

  drawFooters(doc, regular, bold);

  const bytes = await doc.save();
  return { bytes, summary: full, rows, pageCount: doc.getPageCount() };
}
