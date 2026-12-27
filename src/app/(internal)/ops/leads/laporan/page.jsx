"use client";

/**
 * Laporan Leads — dashboard ops SAMAQU.
 *
 * Semua angka dihitung dari data bulan terpilih (tabel `leads`, sumber data yang sama dipakai
 * PDF server di `/api/ops/leads/report`). Tidak ada data contoh/dummy: angka datang dari
 * agregasi `dailyRows` di bawah.
 *
 * Definisi yang dipakai konsisten di seluruh halaman:
 * - leads   = jumlah baris lead (status apa pun, termasuk yang akhirnya batal)
 * - closing = lead berstatus `closing`
 * - nominal = jumlah `leads.nominal` dari lead yang closing + order ulang customer itu di bulan yang sama
 * - konversi = closing ÷ leads
 *
 * Urutan tampilan: header → 5 kartu angka → rekap harian (hari ini paling atas) → Agent vs Admin
 * (per PIC) → insight + kontribusi sumber → tabel per sumber → grafik harian.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { base44 } from "@/lib/ops-api";
import { supabase } from "@/lib/supabase";
import { useReducedMotion } from "framer-motion";
import {
  BarChart3,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileDown,
  Loader2,
  Sparkles,
  Star,
  TrendingUp,
  Trophy,
  AlertTriangle,
  Bot,
  Users,
  UserCog,
} from "lucide-react";
import RepeatTab from "@/components/ops/leads/RepeatTab";

/* ───────────────────────── konstanta ───────────────────────── */

const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
/** Nama sumber di DB adalah "Meta ads"; label tampilan di halaman ini mengikuti permintaan pemilik. */
const SOURCES = ["Meta ads", "WA", "IG", "Website"];
const SOURCE_LABEL = { "Meta ads": "Meta Ads", WA: "WA", IG: "IG", Website: "Website" };
/** Warna sumber — dipakai di semua bagian halaman supaya arti warnanya konsisten. */
const SOURCE_COLOR = { "Meta ads": "#7C3AED", WA: "#16A34A", IG: "#DB2777", Website: "#2563EB" };
const COLORS = {
  ink: "#111111",
  muted: "#6B7280",
  faint: "#9CA3AF",
  border: "#E6E8EC",
  gridLine: "#EEF0F3",
  rowLine: "#F2F3F5",
  totalBg: "#F8F9FA",
  hoverBg: "#FAFAFB",
  pageBg: "#F4F5F7",
  green: "#16A34A",
  red: "#DC2626",
};

const pad = (n) => String(n).padStart(2, "0");
const nfmt = (v) => (Number(v) || 0).toLocaleString("id-ID", { maximumFractionDigits: 0 });
/** Persen dengan koma desimal: 3,5% */
const pct = (v) => `${(Number(v) || 0).toLocaleString("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
/** Nominal rupiah penuh: Rp12.900.000 */
const rp = (v) => `Rp${nfmt(v)}`;
/** Nominal ringkas: Rp12,9 jt / Rp322 rb */
const rpShort = (v) => {
  const n = Number(v) || 0;
  const fmt = (x, suffix) => `Rp${x.toLocaleString("id-ID", { maximumFractionDigits: 1 })} ${suffix}`;
  if (Math.abs(n) >= 1_000_000_000) return fmt(n / 1_000_000_000, "m");
  if (Math.abs(n) >= 1_000_000) return fmt(n / 1_000_000, "jt");
  if (Math.abs(n) >= 1_000) return fmt(n / 1_000, "rb");
  return `Rp${nfmt(n)}`;
};

const formatTanggalID = (d) => {
  if (!d) return "-";
  const parts = String(d).split("-");
  if (parts.length < 3) return d;
  return `${parseInt(parts[2], 10)} ${MONTHS[parseInt(parts[1], 10) - 1] || parts[1]} ${parts[0]}`;
};
/** "2026-10-05" → "5 Okt" */
const formatTanggalPendek = (d) => {
  const parts = String(d || "").split("-");
  if (parts.length < 3) return d;
  return `${parseInt(parts[2], 10)} ${MONTHS_SHORT[parseInt(parts[1], 10) - 1] || parts[1]}`;
};

const shiftMonthKey = (key, delta) => {
  const [y, m] = String(key).split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
};
const monthKeyLabel = (key) => {
  const [y, m] = String(key).split("-").map(Number);
  return `${MONTHS[m - 1] || m} ${y}`;
};
const currentMonthKey = () => {
  const w = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}`;
};

/* ───────────────────────── hook animasi ───────────────────────── */

/** Ticker satu angka: nilai lama → nilai akhir 1,6 s ease-out (requestAnimationFrame). */
function useCountUp(target, duration = 1600) {
  const reduce = useReducedMotion();
  const [value, setValue] = useState(reduce ? Number(target) || 0 : 0);
  const fromRef = useRef(0);

  useEffect(() => {
    const to = Number(target) || 0;
    if (reduce) {
      setValue(to);
      fromRef.current = to;
      return undefined;
    }
    const from = fromRef.current;
    if (from === to) {
      setValue(to);
      return undefined;
    }
    let raf = 0;
    const startedAt = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - startedAt) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = from + (to - from) * eased;
      setValue(next);
      fromRef.current = next;
      if (t < 1) raf = requestAnimationFrame(tick);
      else {
        fromRef.current = to;
        setValue(to);
      }
    };
    raf = requestAnimationFrame(tick);
    // Ganti bulan di tengah animasi: nilai terakhir tetap jadi titik awal animasi berikutnya,
    // jadi angkanya tidak melompat balik ke 0.
    return () => {
      cancelAnimationFrame(raf);
      fromRef.current = from + (to - from) * Math.min(1, (performance.now() - startedAt) / duration);
    };
  }, [target, duration, reduce]);

  return value;
}

/** Kartu/potongan yang muncul dengan fade + naik 16px, berurutan sesuai `delay`. */
function useReveal(restKey, count, step = 0.06) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(reduce ? count : 0);
  useEffect(() => {
    if (reduce) {
      setShown(count);
      return undefined;
    }
    setShown(0);
    const timers = Array.from({ length: count }, (_, i) => setTimeout(() => setShown((s) => Math.max(s, i + 1)), i * step * 1000));
    return () => timers.forEach(clearTimeout);
  }, [restKey, count, step, reduce]);
  return (index) => (shown > index ? "reveal-in" : "reveal-out");
}

/* ───────────────────────── format animasi ───────────────────────── */

/** Angka naik tapi formatnya tetap benar: titik ribuan, koma, %, Rp, jt, rb. */
function CountValue({ target, format = "int", className, style }) {
  const value = useCountUp(target);
  return (
    <span className={className} style={style}>
      {format === "percent" ? pct(value) : format === "short" ? rpShort(value) : nfmt(Math.round(value))}
    </span>
  );
}

/* ───────────────────────── komponen kecil ───────────────────────── */

function SourceDot({ source, size = 9 }) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, borderRadius: 999, background: SOURCE_COLOR[source] || COLORS.faint, display: "inline-block", flexShrink: 0 }}
    />
  );
}

function Legend() {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
      {SOURCES.map((s) => (
        <span key={s} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 700, color: COLORS.muted }}>
          <SourceDot source={s} />
          {SOURCE_LABEL[s]}
        </span>
      ))}
    </div>
  );
}

function Delta({ value, label }) {
  if (value === null || !Number.isFinite(value)) return null;
  const up = value >= 0;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 11, fontWeight: 700, color: up ? COLORS.green : COLORS.red }}>
      {up ? "▲" : "▼"} {pct(Math.abs(value))}
      <span style={{ color: COLORS.faint, fontWeight: 600 }}>vs {label}</span>
    </span>
  );
}

/* ───────────────────────── kartu angka ───────────────────────── */

function StatCard({ item, index, showCls }) {
  const dark = item.tone === "dark";
  return (
    <div
      className={showCls(index)}
      style={{
        background: dark ? COLORS.ink : "#FFFFFF",
        border: `1px solid ${dark ? COLORS.ink : COLORS.border}`,
        borderRadius: 20,
        padding: 20,
        minWidth: 0,
        flex: 1,
        display: "flex",
        flexDirection: "column",
        gap: 8,
        /* Ukuran angka mengikuti LEBAR KARTU (bukan viewport), jadi "Rp332,2 rb" di kartu
           kelima tidak pernah terpotong berapa pun lebar sidebar/layar. */
        containerType: "inline-size",
      }}
    >
      <p style={{ fontSize: 11, fontWeight: 800, letterSpacing: "0.06em", textTransform: "uppercase", color: dark ? "rgba(255,255,255,0.65)" : COLORS.muted }}>
        {item.label}
      </p>
      <p
        className="tabular-nums"
        style={{
          /* cqw = persen lebar kartu itu sendiri (kartu ini container query). Koefisien 17%
             dipilih setelah dihitung dengan teks terpanjang ("Rp332,2 rb"): muat sampai
             lebar kartu ~150px, lalu tetap dibatasi 34px di kartu lebar. */
          fontSize: "clamp(17px, 17cqw, 34px)",
          fontWeight: 800,
          lineHeight: 1.05,
          letterSpacing: "-0.02em",
          color: dark ? "#FFFFFF" : COLORS.ink,
          whiteSpace: "nowrap",
          overflow: "visible",
          maxWidth: "100%",
        }}
      >
        {item.format === "short" ? <CountValue target={item.value} format="short" /> : item.format === "percent" ? <CountValue target={item.value} format="percent" /> : <CountValue target={item.value} />}
      </p>

      {item.progress !== undefined ? (
        <div style={{ height: 6, borderRadius: 999, background: dark ? "rgba(255,255,255,0.18)" : "#F1F2F4", overflow: "hidden" }} aria-hidden="true">
          <div
            className={showCls(index)}
            style={{
              height: "100%",
              width: `${Math.max(0, Math.min(100, item.progress))}%`,
              borderRadius: 999,
              background: dark ? "#FFFFFF" : COLORS.ink,
              transformOrigin: "left center",
            }}
          />
        </div>
      ) : null}

      <div style={{ marginTop: "auto", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: dark ? "rgba(255,255,255,0.62)" : COLORS.muted }}>{item.caption}</span>
        {item.delta !== undefined && item.delta !== null ? (
          <span style={{ fontSize: 11, fontWeight: 700, color: item.delta >= 0 ? (dark ? "#86EFAC" : COLORS.green) : dark ? "#FCA5A5" : COLORS.red }}>
            {item.delta >= 0 ? "▲" : "▼"} {pct(Math.abs(item.delta))}
            <span style={{ color: dark ? "rgba(255,255,255,0.55)" : COLORS.faint, fontWeight: 600 }}> vs {item.prevLabel}</span>
          </span>
        ) : null}
      </div>
    </div>
  );
}

/* ───────────────────────── insight otomatis ───────────────────────── */

const INSIGHT_TONE = {
  blue: { bg: "#EEF2FF", border: "#DCE3FF", fg: "#1E3A8A", chip: "#2563EB" },
  amber: { bg: "#FFF8E6", border: "#F6E3B4", fg: "#7A4B00", chip: "#D97706" },
  green: { bg: "#ECFDF3", border: "#CCEEDA", fg: "#08553A", chip: "#16A34A" },
  red: { bg: "#FEF2F2", border: "#F7D4D4", fg: "#7F1D1D", chip: "#DC2626" },
};

const INSIGHT_ICON = { blue: Star, amber: AlertTriangle, green: TrendingUp, red: AlertTriangle };

function buildInsights({ rows, totals, leaks }) {
  const out = [];
  const rate = totals.total ? (totals.closing / totals.total) * 100 : 0;
  const withClosing = rows.filter((r) => r.closing > 0);
  const bestConvSource = withClosing.length > 0 ? [...withClosing].sort((a, b) => b.conversion - a.conversion || b.closing - a.closing)[0] : null;

  // ★ Sumber konversi tertinggi + kontribusinya ke closing & nominal.
  if (bestConvSource && totals.closing > 0) {
    const best = bestConvSource;
    const shareClosing = (best.closing / totals.closing) * 100;
    const shareNominal = totals.nominal ? (best.nominal / totals.nominal) * 100 : 0;
    out.push({
      tone: "blue",
      html: (
        <>
          <b>{SOURCE_LABEL[best.source]}</b> paling efektif: konversi <b>{pct(best.conversion)}</b>. Sumber ini menyumbang{" "}
          <b>{pct(shareClosing)}</b> dari closing dan <b>{pct(shareNominal)}</b> dari nominal.
        </>
      ),
    });
  }

  // ! Sumber leads terbanyak tapi konversinya di bawah rata-rata.
  // Dicek dari seluruh sumber (bukan urutan konversi) dan dilewati bila sumber yang sama sudah
  // muncul di insight biru, supaya dua kotak tidak membahas hal yang sama.
  const biggest = [...rows].sort((a, b) => b.leads - a.leads || a.conversion - b.conversion)[0];
  if (biggest && biggest.source !== bestConvSource?.source && biggest.leads > 0 && totals.total > 0 && biggest.conversion < rate) {
    out.push({
      tone: "amber",
      html: (
        <>
          <b>{SOURCE_LABEL[biggest.source]}</b> paling banyak leads (<b>{nfmt(biggest.leads)}</b>) tetapi konversinya{" "}
          <b>{pct(biggest.conversion)}</b>, di bawah rata-rata <b>{pct(rate)}</b>.
        </>
      ),
    });
  }

  // ↑ Rata-rata nilai per closing tertinggi (boleh sumber yang sama dengan insight biru: sudut
  // pembahasannya berbeda — nominal per closing, bukan konversi).
  if (withClosing.length > 0) {
    const bestAvg = [...withClosing].sort((a, b) => b.avg - a.avg || b.closing - a.closing)[0];
    if (bestAvg.avg > 0) {
      out.push({
        tone: "green",
        html: (
          <>
            <b>{SOURCE_LABEL[bestAvg.source]}</b> punya rata-rata per pesanan tertinggi: <b>{rp(bestAvg.avg)}</b> dari{" "}
            <b>{nfmt(bestAvg.closing + bestAvg.ulang)}</b> pesanan.
          </>
        ),
      });
    }
  }

  // ? Anomali data yang perlu dicek.
  const zeroNominal = rows.filter((r) => r.closing > 0 && r.nominal === 0);
  if (zeroNominal.length > 0) {
    out.push({
      tone: "red",
      html: (
        <>
          <b>{zeroNominal.map((r) => SOURCE_LABEL[r.source]).join(", ")}</b> punya closing tetapi nominal masih{" "}
          <b>Rp0</b>. Nominal lead closing perlu dilengkapi.
        </>
      ),
    });
  } else if (leaks.total > 0) {
    const src = Object.entries(leaks.bySource)
      .sort((a, b) => b[1] - a[1])
      .map(([s]) => SOURCE_LABEL[s] || s)
      .join(", ");
    out.push({
      tone: "red",
      html: (
        <>
          Ada <b>{nfmt(leaks.total)}</b> lead tanpa sumber ({src}). Sumbernya perlu diisi supaya laporan akurat.
        </>
      ),
    });
  }

  return out.slice(0, 4);
}

/* ───────────────────────── kontribusi per sumber ───────────────────────── */

function ContributionBars({ metrics, showCls }) {
  const bySource = metrics.bySource || {};
  const rows = [
    { key: "leads", label: "Leads", total: metrics.totals.total, values: (s) => bySource[s]?.leads || 0 },
    { key: "closing", label: "Closing", total: metrics.totals.closing, values: (s) => bySource[s]?.closing || 0 },
    { key: "nominal", label: "Nominal", total: metrics.totals.nominal, values: (s) => bySource[s]?.nominal || 0 },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <Legend />
      {rows.map((row, rowIndex) => (
        <div key={row.key}>
          <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 800, color: COLORS.ink }}>{row.label}</span>
            <span className="tabular-nums" style={{ fontSize: 11, fontWeight: 700, color: COLORS.muted }}>
              {row.key === "nominal" ? rp(row.total) : nfmt(row.total)}
            </span>
          </div>
          <div
            className={showCls(10 + rowIndex)}
            style={{ display: "flex", gap: 2, height: 28, borderRadius: 8, overflow: "hidden", background: "#F1F2F4", transformOrigin: "left center" }}
          >
            {SOURCES.map((s) => {
              const raw = row.values(s) || 0;
              if (!raw || !row.total) return null;
              const share = (raw / row.total) * 100;
              return (
                <div
                  key={s}
                  title={`${SOURCE_LABEL[s]}: ${row.key === "nominal" ? rp(raw) : nfmt(raw)} (${pct(share)})`}
                  style={{
                    flexGrow: raw,
                    flexBasis: 0,
                    /** Segmen tetap kelihatan walau porsinya kecil (≥ 2px), tapi tidak menggeser skala. */
                    minWidth: 2,
                    background: SOURCE_COLOR[s],
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    overflow: "hidden",
                  }}
                >
                  {share >= 12 ? (
                    <span className="tabular-nums" style={{ fontSize: 10, fontWeight: 800, color: "#FFFFFF", padding: "0 4px", whiteSpace: "nowrap" }}>
                      {pct(share)}
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ───────────────────────── tabel per sumber ───────────────────────── */

function SourceTable({ rows, totals, showCls }) {
  const columns = [
    { key: "source", label: "Sumber", align: "left" },
    { key: "leads", label: "Leads", align: "right" },
    { key: "closing", label: "Closing", align: "right" },
    { key: "conversion", label: "Konversi", align: "left" },
    { key: "nominal", label: "Nominal", align: "right" },
    { key: "avg", label: "Rata-rata / Pesanan", align: "right" },
    { key: "share", label: "Share Nominal", align: "right" },
  ];
  const maxConv = Math.max(1, ...rows.map((r) => r.conversion));
  const th = { fontSize: 11, fontWeight: 800, letterSpacing: "0.06em", textTransform: "uppercase", color: COLORS.muted, padding: "10px 12px", whiteSpace: "nowrap" };
  const td = { fontSize: 14, padding: "12px", color: "#374151", borderTop: `1px solid ${COLORS.rowLine}`, verticalAlign: "middle", whiteSpace: "nowrap" };

  const totalConv = totals.total ? (totals.closing / totals.total) * 100 : 0;

  return (
    <div style={{ overflowX: "auto" }}>
      <table className="tabular-nums" style={{ width: "100%", borderCollapse: "collapse", minWidth: 760 }}>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" style={{ ...th, textAlign: c.align }}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const anomaly = r.closing > 0 && r.nominal === 0;
            return (
              <tr key={r.source} className="lt-row" style={{ animationDelay: `${Math.min(i * 0.05, 0.3)}s` }}>
                <td style={{ ...td, fontWeight: 700, color: COLORS.ink }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    <SourceDot source={r.source} />
                    {SOURCE_LABEL[r.source]}
                  </span>
                </td>
                <td style={{ ...td, textAlign: "right", fontWeight: 700 }}>{nfmt(r.leads)}</td>
                <td style={{ ...td, textAlign: "right", fontWeight: 700 }}>{nfmt(r.closing)}</td>
                <td style={td}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    <span style={{ width: 130, height: 6, borderRadius: 999, background: "#F1F2F4", overflow: "hidden", display: "inline-block" }} aria-hidden="true">
                      <span
                        className={showCls(20 + i)}
                        style={{ display: "block", height: "100%", width: `${Math.min(100, (r.conversion / maxConv) * 100)}%`, borderRadius: 999, background: COLORS.ink, transformOrigin: "left center" }}
                      />
                    </span>
                    <b style={{ fontSize: 12, color: COLORS.ink }}>{pct(r.conversion)}</b>
                  </span>
                </td>
                <td style={{ ...td, textAlign: "right", fontWeight: 700, color: anomaly ? COLORS.red : "#374151" }}>
                  {anomaly ? (
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      {rp(r.nominal)}
                      <span style={{ fontSize: 9, fontWeight: 900, letterSpacing: "0.06em", color: COLORS.red, background: "#FEF2F2", border: `1px solid #F7D4D4`, borderRadius: 6, padding: "2px 5px" }}>
                        CEK
                      </span>
                    </span>
                  ) : (
                    rp(r.nominal)
                  )}
                </td>
                <td style={{ ...td, textAlign: "right" }}>{r.closing > 0 ? rp(r.avg) : "—"}</td>
                <td style={{ ...td, textAlign: "right", color: COLORS.muted }}>{pct(r.shareNominal)}</td>
              </tr>
            );
          })}
          <tr style={{ background: COLORS.totalBg }}>
            <td style={{ ...td, fontWeight: 800, color: COLORS.ink, borderTop: `2px solid ${COLORS.border}` }}>Total</td>
            <td style={{ ...td, textAlign: "right", fontWeight: 800, color: COLORS.ink, borderTop: `2px solid ${COLORS.border}` }}>{nfmt(totals.total)}</td>
            <td style={{ ...td, textAlign: "right", fontWeight: 800, color: COLORS.ink, borderTop: `2px solid ${COLORS.border}` }}>{nfmt(totals.closing)}</td>
            <td style={{ ...td, fontWeight: 800, color: COLORS.ink, borderTop: `2px solid ${COLORS.border}` }}>{pct(totalConv)}</td>
            <td style={{ ...td, textAlign: "right", fontWeight: 800, color: COLORS.ink, borderTop: `2px solid ${COLORS.border}` }}>{rp(totals.nominal)}</td>
            <td style={{ ...td, textAlign: "right", fontWeight: 800, color: COLORS.ink, borderTop: `2px solid ${COLORS.border}` }}>{totals.closing > 0 ? rp(totals.avg) : "—"}</td>
            <td style={{ ...td, textAlign: "right", fontWeight: 800, color: COLORS.ink, borderTop: `2px solid ${COLORS.border}` }}>100,0%</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/* ───────────────────────── grafik harian (SVG) ───────────────────────── */

const CHART = { height: 300, padTop: 44, padRight: 18, padBottom: 30, padLeft: 34 };

function smoothPath(points) {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const cx = (p0.x + p1.x) / 2;
    d += ` C ${cx} ${p0.y}, ${cx} ${p1.y}, ${p1.x} ${p1.y}`;
  }
  return d;
}

function DailyChart({ days = [], filter, onFilter, showCls }) {
  const reduce = useReducedMotion();
  const wrapRef = useRef(null);
  const [width, setWidth] = useState(720);
  const [hover, setHover] = useState(null);
  const [drawn, setDrawn] = useState(false);

  /**
   * Grafik tidak boleh bergantung pada bentuk objek dari pemanggil: nilai yang hilang /
   * bukan angka diperlakukan 0 supaya koordinat SVG tidak pernah NaN (NaN di atribut SVG
   * membuat React gagal render dan halaman jadi "This page couldn't load").
   */
  const safeDays = useMemo(
    () =>
      (days || []).map((d) => ({
        tanggal: String(d?.tanggal || ""),
        leads: Number.isFinite(Number(d?.leads)) ? Number(d.leads) : 0,
        closing: Number.isFinite(Number(d?.closing)) ? Number(d.closing) : 0,
        total: Number.isFinite(Number(d?.total)) ? Number(d.total) : 0,
        nominal: Number.isFinite(Number(d?.nominal)) ? Number(d.nominal) : 0,
        bySource: d?.bySource && typeof d.bySource === "object" ? d.bySource : {},
      })),
    [days],
  );

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const update = () => setWidth(Math.max(320, el.clientWidth));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Setiap kali data/filter berganti, garis digambar ulang dari awal.
  const signature = useMemo(() => safeDays.map((d) => `${d.tanggal}:${d.leads}:${d.closing}`).join("|") + filter, [safeDays, filter]);
  useEffect(() => {
    setDrawn(false);
    const timer = setTimeout(() => setDrawn(true), reduce ? 0 : 40);
    return () => clearTimeout(timer);
  }, [signature, reduce]);

  const innerW = Math.max(120, width - CHART.padLeft - CHART.padRight);
  const innerH = CHART.height - CHART.padTop - CHART.padBottom;
  const maxLeads = Math.max(4, ...safeDays.map((d) => d.leads));
  const stepX = safeDays.length > 1 ? innerW / (safeDays.length - 1) : 0;
  const xAt = (i) => CHART.padLeft + i * stepX;
  const yAt = (v) => CHART.padTop + innerH - (v / maxLeads) * innerH;

  const points = safeDays.map((d, i) => ({ x: xAt(i), y: yAt(d.leads) }));
  const line = smoothPath(points);
  const area = points.length
    ? `${line} L ${points[points.length - 1].x} ${CHART.padTop + innerH} L ${points[0].x} ${CHART.padTop + innerH} Z`
    : "";

  const peakIndex = safeDays.reduce((best, d, i) => (d.leads > (safeDays[best]?.leads ?? -1) ? i : best), 0);
  const peak = safeDays[peakIndex] && safeDays[peakIndex].leads > 0 ? safeDays[peakIndex] : null;
  const hasLeads = safeDays.some((d) => d.leads > 0);
  const ticks = [0, Math.round(maxLeads / 2), maxLeads];
  const labelEvery = Math.max(1, Math.ceil(safeDays.length / 7));
  const hoverDay = hover !== null ? safeDays[hover] : null;

  const summary = `Grafik garis leads per hari ${safeDays.length ? formatTanggalID(safeDays[0].tanggal) : ""} sampai ${safeDays.length ? formatTanggalID(safeDays[safeDays.length - 1].tanggal) : ""}. Total ${nfmt(safeDays.reduce((s, d) => s + d.leads, 0))} leads, ${nfmt(safeDays.reduce((s, d) => s + d.closing, 0))} closing. ${peak ? `Hari tertinggi ${formatTanggalID(peak.tanggal)} dengan ${peak.leads} leads.` : "Belum ada leads pada periode ini."}`;

  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
        <p style={{ fontSize: 13, color: COLORS.muted, margin: 0 }}>Garis = leads masuk. Titik hitam = ada closing, makin besar makin banyak.</p>
        <div role="group" aria-label="Filter sumber grafik" style={{ display: "inline-flex", gap: 2, background: "#F3F4F6", borderRadius: 10, padding: 3 }}>
          {[{ key: "all", label: "Semua" }, ...SOURCES.map((s) => ({ key: s, label: SOURCE_LABEL[s] }))].map((opt) => {
            const active = filter === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                aria-pressed={active}
                onClick={() => onFilter(opt.key)}
                style={{
                  border: 0,
                  cursor: "pointer",
                  borderRadius: 8,
                  padding: "6px 10px",
                  fontSize: 11,
                  fontWeight: 800,
                  background: active ? "#FFFFFF" : "transparent",
                  color: active ? COLORS.ink : COLORS.muted,
                  boxShadow: active ? "0 1px 2px rgba(16,24,40,0.08)" : "none",
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <div ref={wrapRef} style={{ position: "relative", width: "100%" }}>
        {!hasLeads ? (
          <div
            style={{
              height: CHART.height,
              display: "grid",
              placeItems: "center",
              textAlign: "center",
              borderRadius: 16,
              background: "#FAFBFC",
              border: `1px dashed ${COLORS.border}`,
            }}
          >
            <div>
              <p style={{ margin: 0, fontSize: 14, fontWeight: 800, color: COLORS.ink }}>
                Belum ada leads pada periode ini
              </p>
              <p style={{ margin: "4px 0 0", fontSize: 12, color: COLORS.muted }}>
                {filter === "all" ? "Pindah bulan atau tambahkan lead lewat menu Leads." : `Tidak ada lead dari ${SOURCE_LABEL[filter]} di bulan ini.`}
              </p>
            </div>
          </div>
        ) : (
        <svg
          height={CHART.height}
          viewBox={`0 0 ${width} ${CHART.height}`}
          role="img"
          aria-label={summary}
          style={{ display: "block", overflow: "visible" }}
          onMouseLeave={() => setHover(null)}
        >
          <defs>
            <linearGradient id="leadArea" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#111111" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#111111" stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* grid + label sumbu Y */}
          {ticks.map((t) => (
            <g key={`tick-${t}`}>
              <line x1={CHART.padLeft} x2={width - CHART.padRight} y1={yAt(t)} y2={yAt(t)} stroke={COLORS.gridLine} strokeWidth="1" />
              <text x={CHART.padLeft - 8} y={yAt(t) + 3.5} textAnchor="end" fontSize="10" fill={COLORS.faint}>
                {t}
              </text>
            </g>
          ))}

          {/* area + garis */}
          {area ? (
            <path
              d={area}
              fill="url(#leadArea)"
              style={{ opacity: drawn ? 1 : 0, transition: reduce ? "none" : "opacity 0.9s ease 0.45s" }}
            />
          ) : null}
          {line ? (
            <path
              d={line}
              fill="none"
              stroke={COLORS.ink}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              pathLength="1"
              style={{
                strokeDasharray: 1,
                strokeDashoffset: drawn ? 0 : 1,
                transition: reduce ? "none" : "stroke-dashoffset 1.6s cubic-bezier(0.32, 0.72, 0.24, 1)",
              }}
            />
          ) : null}

          {/* garis putus-putus puncak */}
          {peak && peak.leads > 0 ? (
            <line
              x1={xAt(peakIndex)}
              x2={xAt(peakIndex)}
              y1={CHART.padTop - 6}
              y2={CHART.padTop + innerH}
              stroke="#C9CCD3"
              strokeWidth="1"
              strokeDasharray="4 4"
              style={{ opacity: drawn ? 1 : 0, transition: reduce ? "none" : "opacity 0.5s ease 1.2s" }}
            />
          ) : null}

          {/* titik closing */}
          {safeDays.map((d, i) =>
            d.closing > 0 ? (
              <circle
                key={`c-${d.tanggal}`}
                cx={xAt(i)}
                cy={yAt(d.leads)}
                r={3 + d.closing * 1.4}
                fill={COLORS.ink}
                stroke="#FFFFFF"
                strokeWidth="2"
                style={{
                  opacity: drawn ? 1 : 0,
                  transformBox: "fill-box",
                  transformOrigin: "center",
                  transform: drawn ? "scale(1)" : "scale(0.2)",
                  transition: reduce ? "none" : `opacity 0.25s ease ${0.9 + i * 0.03}s, transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1) ${0.9 + i * 0.03}s`,
                }}
              />
            ) : null,
          )}

          {/* titik hover */}
          {hoverDay ? (
            <circle cx={xAt(hover)} cy={yAt(hoverDay.leads)} r="4.5" fill={COLORS.ink} stroke="#FFFFFF" strokeWidth="2" />
          ) : null}

          {/* label tanggal — semua tanggal tetap punya tick, labelnya tiap ±5 hari */}
          {safeDays.map((d, i) => {
            const isEdge = i === 0 || i === safeDays.length - 1;
            if (!(i % labelEvery === 0 || isEdge || i === peakIndex)) return null;
            return (
              <g key={`x-${d.tanggal}`}>
                <line x1={xAt(i)} x2={xAt(i)} y1={CHART.padTop + innerH} y2={CHART.padTop + innerH + 4} stroke="#E3E5E9" strokeWidth="1" />
                <text x={xAt(i)} y={CHART.height - 8} textAnchor="middle" fontSize="10" fill={COLORS.faint}>
                  {formatTanggalPendek(d.tanggal)}
                </text>
              </g>
            );
          })}

          {/* area hover */}
          {safeDays.map((d, i) => (
            <rect
              key={`h-${d.tanggal}`}
              x={xAt(i) - (stepX || innerW) / 2}
              y={CHART.padTop}
              width={stepX || innerW}
              height={innerH}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              tabIndex={-1}
            />
          ))}

          {/* tooltip puncak (permanen) */}
          {peak && peak.leads > 0 ? (
            <PeakPill x={xAt(peakIndex)} y={yAt(peak.leads)} width={width} day={peak} visible={drawn} reduce={reduce} />
          ) : null}
        </svg>
        )}

        {hoverDay && hasLeads ? (
          <div
            style={{
              position: "absolute",
              left: Math.min(Math.max(xAt(hover) - 90, 0), Math.max(0, width - 190)),
              top: 8,
              width: 180,
              background: "#FFFFFF",
              border: `1px solid ${COLORS.border}`,
              borderRadius: 12,
              boxShadow: "0 10px 24px rgba(16,24,40,0.12)",
              padding: "10px 12px",
              pointerEvents: "none",
              zIndex: 5,
            }}
          >
            <p style={{ margin: 0, fontSize: 11, fontWeight: 800, color: COLORS.ink }}>{formatTanggalID(hoverDay.tanggal)}</p>
            <p className="tabular-nums" style={{ margin: "4px 0 6px", fontSize: 11, fontWeight: 700, color: COLORS.muted }}>
              {nfmt(hoverDay.total)} leads · {nfmt(hoverDay.closing)} closing
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              {SOURCES.filter((s) => (hoverDay.bySource?.[s] || 0) > 0).map((s) => (
                <span key={s} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 11, color: "#374151", fontWeight: 600 }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <SourceDot source={s} size={7} />
                    {SOURCE_LABEL[s]}
                  </span>
                  <span className="tabular-nums">{nfmt(hoverDay.bySource?.[s])}</span>
                </span>
              ))}
            </div>
            <p className="tabular-nums" style={{ margin: "6px 0 0", fontSize: 11, fontWeight: 800, color: COLORS.ink }}>
              {rp(hoverDay.nominal)}
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function PeakPill({ x, y, width, day, visible, reduce }) {
  const pillW = 150;
  const left = Math.min(Math.max(x - pillW / 2, 0), Math.max(0, width - pillW));
  const top = Math.max(0, y - 58);
  return (
    <g
      style={{
        opacity: visible ? 1 : 0,
        transform: visible ? "translateY(0)" : "translateY(6px)",
        transition: reduce ? "none" : "opacity 0.4s ease 1.5s, transform 0.4s ease 1.5s",
      }}
    >
      <rect x={left} y={top} width={pillW} height={40} rx={10} fill={COLORS.ink} />
      <text x={left + 12} y={top + 16} fontSize="10" fontWeight="800" fill="#FFFFFF">
        {`${formatTanggalPendek(day.tanggal)} · Puncak`}
      </text>
      <text x={left + 12} y={top + 30} fontSize="10" fill="rgba(255,255,255,0.72)">
        {`${nfmt(day.leads)} leads · ${nfmt(day.closing)} closing`}
      </text>
      <line x1={left + pillW / 2} y1={top + 40} x2={x} y2={y - 6} stroke={COLORS.ink} strokeWidth="1" strokeDasharray="3 3" opacity="0.4" />
    </g>
  );
}

/* ───────────────────────── rekap harian ───────────────────────── */

/**
 * `todayKey`: batas tanggal terakhir yang ditampilkan ("2026-11-22"). Hari yang belum terjadi disembunyikan
 * supaya baris paling atas selalu hari ini (bukan tanggal akhir bulan yang semuanya 0).
 * null = bulan yang sudah lewat (tampil semua), "" = bulan depan (belum ada hari yang berjalan).
 */
function DailyTable({ days = [], totals, todayKey = null }) {
  const [expanded, setExpanded] = useState(false);
  const newestFirst = useMemo(
    () =>
      [...(days || [])]
        .filter((d) => todayKey === null || (todayKey !== "" && String(d?.tanggal || "") <= todayKey))
        .reverse()
        .map((d) => ({ ...d, bySource: d?.bySource || {} })),
    [days, todayKey],
  );
  const visible = expanded ? newestFirst : newestFirst.slice(0, 7);
  // Hari dengan closing terbanyak bulan ini; seri = semuanya ditandai.
  const puncak = Math.max(0, ...newestFirst.map((d) => Number(d.closing) || 0));
  const hariPuncak = puncak > 0 ? newestFirst.filter((d) => Number(d.closing) === puncak).map((d) => d.tanggal) : [];
  const th = { fontSize: 11, fontWeight: 800, letterSpacing: "0.06em", textTransform: "uppercase", color: COLORS.muted, padding: "10px 12px", whiteSpace: "nowrap" };
  const td = { fontSize: 14, padding: "10px 12px", borderTop: `1px solid ${COLORS.rowLine}`, whiteSpace: "nowrap" };

  return (
    <div>
      <div style={{ overflowX: "auto" }}>
        <table className="tabular-nums" style={{ width: "100%", borderCollapse: "collapse", minWidth: 720 }}>
          <thead>
            <tr>
              <th scope="col" style={{ ...th, textAlign: "left" }}>Tanggal</th>
              {SOURCES.map((s) => (
                <th key={s} scope="col" style={{ ...th, textAlign: "right" }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <SourceDot source={s} size={7} />
                    {SOURCE_LABEL[s]}
                  </span>
                </th>
              ))}
              <th scope="col" style={{ ...th, textAlign: "right" }}>Total Leads</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Closing</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Nominal</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr>
                <td colSpan={SOURCES.length + 4} style={{ ...td, textAlign: "center", color: COLORS.muted }}>
                  Belum ada hari yang berjalan di bulan ini.
                </td>
              </tr>
            ) : null}
            {visible.map((d) => (
              <tr key={d.tanggal} className="lt-row" style={hariPuncak.includes(d.tanggal) ? { background: "#ECFDF3" } : d.tanggal === todayKey ? { background: "#FFF7ED" } : undefined}>
                <td style={{ ...td, fontWeight: 700, color: COLORS.ink }}>
                  {formatTanggalPendek(d.tanggal)}
                  {d.tanggal === todayKey ? (
                    <span style={{ marginLeft: 8, fontSize: 10, fontWeight: 800, letterSpacing: "0.04em", textTransform: "uppercase", color: "#C2410C", background: "#FFEDD5", borderRadius: 999, padding: "2px 8px" }}>
                      Hari ini
                    </span>
                  ) : null}
                  {hariPuncak.includes(d.tanggal) ? (
                    <span style={{ marginLeft: 8, display: "inline-flex", alignItems: "center", gap: 4, verticalAlign: "middle", fontSize: 11, fontWeight: 700, color: "#166534", background: "#D1FADF", borderRadius: 999, padding: "2px 9px" }}>
                      <Trophy size={12} aria-hidden="true" />
                      Closing terbanyak
                    </span>
                  ) : null}
                </td>
                {SOURCES.map((s) => (
                  <td key={s} style={{ ...td, textAlign: "right", color: d.bySource?.[s] ? "#374151" : COLORS.faint }}>{nfmt(d.bySource?.[s])}</td>
                ))}
                <td style={{ ...td, textAlign: "right", fontWeight: 800, color: COLORS.ink }}>{nfmt(d.total)}</td>
                <td style={{ ...td, textAlign: "right", fontWeight: 700 }}>
                  {hariPuncak.includes(d.tanggal) ? (
                    // Margin negatif supaya angkanya tetap sejajar dengan baris lain.
                    <span style={{ display: "inline-block", margin: "-4px -10px", padding: "4px 10px", borderRadius: 999, background: "#15803D", color: "#FFFFFF", fontWeight: 800 }}>{nfmt(d.closing)}</span>
                  ) : (
                    nfmt(d.closing)
                  )}
                </td>
                <td style={{ ...td, textAlign: "right" }}>{rp(d.nominal)}</td>
              </tr>
            ))}
            <tr style={{ background: COLORS.totalBg }}>
              <td style={{ ...td, fontWeight: 800, color: COLORS.ink, borderTop: `2px solid ${COLORS.border}` }}>Total</td>
              {SOURCES.map((s) => (
                <td key={s} style={{ ...td, textAlign: "right", fontWeight: 800, color: COLORS.ink, borderTop: `2px solid ${COLORS.border}` }}>
                  {nfmt(totals?.bySource?.[s]?.leads)}
                </td>
              ))}
              <td style={{ ...td, textAlign: "right", fontWeight: 800, color: COLORS.ink, borderTop: `2px solid ${COLORS.border}` }}>{nfmt(totals.total)}</td>
              <td style={{ ...td, textAlign: "right", fontWeight: 800, color: COLORS.ink, borderTop: `2px solid ${COLORS.border}` }}>{nfmt(totals.closing)}</td>
              <td style={{ ...td, textAlign: "right", fontWeight: 800, color: COLORS.ink, borderTop: `2px solid ${COLORS.border}` }}>{rp(totals.nominal)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {hariPuncak.length ? (
        <p style={{ margin: "12px 0 0", fontSize: 13, color: COLORS.muted }}>
          Closing terbanyak <b style={{ color: "#15803D" }}>{nfmt(puncak)}</b> di tanggal {[...hariPuncak].reverse().map(formatTanggalPendek).join(", ")}
        </p>
      ) : null}
      {newestFirst.length > 7 ? (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          style={{
            marginTop: 12,
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            border: `1px solid ${COLORS.border}`,
            background: "#FFFFFF",
            borderRadius: 10,
            padding: "8px 12px",
            fontSize: 12,
            fontWeight: 800,
            color: COLORS.ink,
            cursor: "pointer",
          }}
        >
          {expanded ? "Ringkas 7 hari" : `Lihat semua ${newestFirst.length} hari`}
          <ChevronDown size={14} style={{ transform: expanded ? "rotate(180deg)" : "none", transition: "transform 0.2s ease" }} />
        </button>
      ) : null}
    </div>
  );
}

/* ───────────────────────── panel pembungkus ───────────────────────── */

function Panel({ children, delay = 0, style, className = "" }) {
  return (
    <section
      className={className}
      style={{
        background: "#FFFFFF",
        border: `1px solid ${COLORS.border}`,
        borderRadius: 20,
        padding: 20,
        minWidth: 0,
        animation: `lp-rise 0.45s ease-out ${delay}s both`,
        ...style,
      }}
    >
      {children}
    </section>
  );
}

function PanelHead({ title, subtitle, right }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", gap: 10, marginBottom: 14 }}>
      <div style={{ minWidth: 0 }}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: COLORS.ink, letterSpacing: "-0.01em" }}>{title}</h2>
        {subtitle ? <p style={{ margin: "2px 0 0", fontSize: 13, color: COLORS.muted }}>{subtitle}</p> : null}
      </div>
      {right}
    </div>
  );
}

/* ───────────────────────── agent / admin (menurut PIC lead) ───────────────────────── */

const AGENT_COLOR = "#0EA5E9";
/** Warna tiap admin (urut kemunculan). Admin baru otomatis kebagian warna berikutnya. */
const ADMIN_PALETTE = ["#F97316", "#14B8A6", "#E11D48", "#8B5CF6", "#EAB308", "#22C55E", "#EC4899", "#6366F1"];
const convOf = (g) => (g.leads ? (g.closing / g.leads) * 100 : 0);
const avgOf = (g) => (g.closing ? g.nominal / (g.closing + (g.ulang || 0)) : 0);
/** Tempel order ulang (per id lead) ke nominal lead-nya, jadi semua jumlah di halaman ini ikut termasuk. */
const denganUlang = (leads, ulang, ubah = {}) =>
  leads.map((l) => (l.id in ubah ? { ...l, status: ubah[l.id] === null ? "belum_closing" : l.status, nominal: ubah[l.id] || 0 } : l)).map((l) => (ulang?.[l.id] ? { ...l, nominal: (Number(l.nominal) || 0) + ulang[l.id].nominal, ulang: ulang[l.id].count, nominalUlang: ulang[l.id].nominal } : l));

/** Turunan warna untuk gradien dan label: campur warna dasar dengan hitam (shade) atau putih (tint). */
const shade = (color, blackPct) => `color-mix(in srgb, ${color} ${100 - blackPct}%, #000)`;
const tint = (color, colorPct) => `color-mix(in srgb, ${color} ${colorPct}%, #fff)`;

/**
 * Semua dihitung menurut PIC lead. Admin = tiap nama PIC selain "Agent". Agent = total halaman dikurangi semua admin,
 * jadi termasuk closing lead Agent yang diselesaikan manual karena chatnya belum dikembalikan ke bot (keputusan Surya,
 * 22 Des 2026; dulu baris terpisah "Dibantu Surya"). Jumlah semua baris selalu sama dengan total halaman.
 */
function buildAgentAdmin(totals, leadList) {
  const byName = new Map();
  (leadList || []).forEach((l) => {
    const name = String(l.pic || "").trim();
    if (!name || name.toLowerCase() === "agent") return;
    const key = name.toLowerCase();
    if (!byName.has(key)) byName.set(key, { name, leads: 0, closing: 0, nominal: 0, ulang: 0, nominalUlang: 0 });
    const row = byName.get(key);
    row.leads += 1;
    if (l.status === "closing") {
      row.closing += 1;
      row.nominal += Number(l.nominal) || 0;
      row.ulang += l.ulang || 0;
      row.nominalUlang += l.nominalUlang || 0;
    }
  });
  const admins = [...byName.values()]
    .sort((a, b) => b.nominal - a.nominal || b.leads - a.leads)
    .map((row, index) => ({ ...row, color: ADMIN_PALETTE[index % ADMIN_PALETTE.length] }));

  const adminClosing = admins.reduce((s, a) => s + a.closing, 0);
  const adminNominal = admins.reduce((s, a) => s + a.nominal, 0);
  const agent = {
    leads: (leadList || []).filter((l) => String(l.pic || "").trim().toLowerCase() === "agent").length,
    closing: Math.max(0, (Number(totals?.closing) || 0) - adminClosing),
    nominal: Math.max(0, (Number(totals?.nominal) || 0) - adminNominal),
    ulang: (totals?.ulang || 0) - admins.reduce((s, a) => s + a.ulang, 0),
    nominalUlang: (totals?.nominalUlang || 0) - admins.reduce((s, a) => s + a.nominalUlang, 0),
  };
  return { agent, admins };
}

/** Satu stat di baris kelompok: label kecil di atas, nilai besar, keterangan kecil di bawah. */
function RowStat({ label, value, sub, hint, big = false, strong = false }) {
  return (
    <div className="lp-stat" title={hint}>
      <p className="lp-stat-label">{label}</p>
      <p className={`lp-stat-value tabular-nums${big ? " big" : ""}`} style={strong ? { color: COLORS.ink } : undefined}>{value}</p>
      {sub ? <p className="lp-stat-sub tabular-nums">{sub}</p> : null}
    </div>
  );
}

/**
 * Satu baris lebar per kelompok (Agent, tiap admin): ikon + nama + keterangan penuh di kiri, lalu
 * Closing, Nominal, Leads, Konversi, Rata-rata. Tiap angka punya label sendiri, jadi tetap terbaca saat baris
 * melipat di layar sempit.
 */
function GroupRow({ title, caption, color, icon, data, shareClosing, shareNominal, heroLabel = "Closing" }) {
  return (
    <div className="lp-row" style={{ "--c": color }}>
      <div className="lp-row-id">
        <span
          className="lp-row-icon"
          style={{
            background: color,
            backgroundImage: `linear-gradient(135deg, ${color}, ${shade(color, 28)})`,
            boxShadow: `0 4px 10px ${tint(color, 30)}`,
          }}
        >
          {icon}
        </span>
        <div style={{ minWidth: 0 }}>
          <p className="lp-row-title">{title}</p>
          <p className="lp-row-caption">{caption}</p>
        </div>
      </div>
      <RowStat label={heroLabel} value={nfmt(data.closing)} sub={`${pct(shareClosing)} dari total`} big strong />
      <RowStat label="Nominal" value={rp(data.nominal)} sub={`${pct(shareNominal)} dari total`} big strong />
      <RowStat label="Leads" value={nfmt(data.leads)} />
      <RowStat label="Konversi" value={pct(convOf(data))} hint="Closing dibagi leads" />
      <RowStat label="Rata-rata" value={data.closing ? rp(avgOf(data)) : "—"} hint="Nominal dibagi jumlah pesanan (closing + order ulang)" />
      {data.ulang ? (
        <p className="lp-row-ulang tabular-nums">
          <b>Sudah termasuk {nfmt(data.ulang)} order ulang, {rp(data.nominalUlang)}.</b> Dari closing {rp(data.nominal - data.nominalUlang)}
        </p>
      ) : null}
    </div>
  );
}

/** Bar bertumpuk: porsi nominal tiap kelompok dalam satu garis, plus legenda. */
function ShareBar({ items, totalNominal }) {
  return (
    <div className="lp-share">
      <div className="lp-share-head">
        <span>Porsi nominal bulan ini</span>
        <span className="tabular-nums">{rp(totalNominal)}</span>
      </div>
      <div className="lp-share-bar" role="img" aria-label="Porsi nominal per kelompok">
        {totalNominal > 0 ? (
          items.map((it) => (
            <span
              key={it.name}
              title={`${it.name}: ${rp(it.nominal)} (${pct(it.share)})`}
              style={{ flexGrow: Math.max(it.nominal, 0), flexBasis: 0, minWidth: it.nominal > 0 ? 6 : 0, background: it.color, backgroundImage: `linear-gradient(90deg, ${it.color}, ${shade(it.color, 18)})` }}
            />
          ))
        ) : (
          <span style={{ flex: 1, background: "#EEF0F3" }} />
        )}
      </div>
      <div className="lp-share-legend">
        {items.map((it) => (
          <span key={it.name} className="lp-share-item">
            <i style={{ background: it.color }} />
            {it.name}
            <b className="tabular-nums">{pct(it.share)}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

function AgentAdminSection({ data }) {
  const { agent, admins } = data;
  const totalClosing = agent.closing + admins.reduce((s, a) => s + a.closing, 0);
  const totalNominal = agent.nominal + admins.reduce((s, a) => s + a.nominal, 0);
  const share = (value, total) => (total > 0 ? (value / total) * 100 : 0);
  const barItems = [
    { name: "Agent", color: AGENT_COLOR, nominal: agent.nominal, share: share(agent.nominal, totalNominal) },
    ...admins.map((a) => ({ name: a.name, color: a.color, nominal: a.nominal, share: share(a.nominal, totalNominal) })),
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <ShareBar items={barItems} totalNominal={totalNominal} />

      <div className="lp-rows">
        <GroupRow
          title="Agent"
          caption="AI agent WhatsApp"
          color={AGENT_COLOR}
          icon={<Bot size={24} />}
          data={agent}
          shareClosing={share(agent.closing, totalClosing)}
          shareNominal={share(agent.nominal, totalNominal)}
        />
        {admins.map((a) => (
          <GroupRow
            key={a.name}
            title={a.name}
            caption="Admin · lead ber-PIC"
            color={a.color}
            icon={<UserCog size={24} />}
            data={a}
            shareClosing={share(a.closing, totalClosing)}
            shareNominal={share(a.nominal, totalNominal)}
          />
        ))}
      </div>

      <details style={{ background: "#F8F9FA", border: `1px solid ${COLORS.rowLine}`, borderRadius: 14, padding: "12px 16px" }}>
        <summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 800, color: COLORS.ink }}>Cara membaca angka ini</summary>
        <ul style={{ margin: "10px 0 0", paddingLeft: 18, display: "grid", gap: 6, fontSize: 12.5, color: COLORS.muted, lineHeight: 1.5 }}>
          <li>
            Persen kecil di tiap baris = porsi dari total closing / nominal ({nfmt(totalClosing)} closing, {rp(totalNominal)}). Semua baris selalu menjumlah ke total halaman.
          </li>
          <li>
            <b style={{ color: COLORS.ink }}>Agent</b>: semua closing pada lead ber-PIC Agent, termasuk yang diselesaikan manual karena chatnya belum
            dikembalikan ke bot. &quot;Leads&quot; = lead ber-PIC Agent bulan ini.
          </li>
          <li>
            <b style={{ color: COLORS.ink }}>Admin</b>: dihitung dari kolom PIC lead. Admin baru muncul otomatis.
          </li>
          <li>
            <b style={{ color: COLORS.ink }}>Order ulang</b>: customer yang lead-nya masuk dan closing bulan ini, lalu beli lagi di bulan yang sama.
            Sudah termasuk di Nominal, porsi, dan total halaman, sama dengan Performa Admin dan AI Performance. Jumlah closing tetap dari lead.
          </li>
          <li>Konversi = closing dibagi leads pada baris itu. Satu closing hanya dihitung di satu baris.</li>
        </ul>
      </details>
    </div>
  );
}

/* ───────────────────────── halaman ───────────────────────── */

/* ───────────────────────── tab: Transaksi dari Leads ───────────────────────── */

const BUCKET_COLOR = { sama: "#16A34A", "1-3": "#0EA5E9", "4-7": "#F59E0B", "8+": "#DC2626" };
const jedaText = (j) => (j === null || j === undefined ? "belum ada data" : j <= 0 ? "hari yang sama" : `${nfmt(j)} hari`);
const dec1 = (v) => (Number(v) || 0).toLocaleString("id-ID", { maximumFractionDigits: 1 });

function csvCell(v) {
  const s = v === null || v === undefined ? "" : String(v);
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV pakai titik koma + BOM supaya langsung rapi saat dibuka di Excel versi Indonesia. */
function downloadCsv(data) {
  const head = ["Tanggal lead masuk", "Jam", "Kontak", "Sumber", "PIC", "No. order", "Tanggal transaksi", "Jeda (hari)", "Nominal produk"];
  const lines = data.rows.map((r) =>
    [r.tanggal, r.jam, r.kontak, r.sumber, r.pic, r.orderNumber, r.tanggalOrder, r.jeda ?? "belum ada data", r.nominal].map(csvCell).join(";"),
  );
  const blob = new Blob(["﻿" + [head.join(";"), ...lines].join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `Transaksi-dari-Leads-SAMAQU-${data.bulan}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function MiniStat({ label, value, hint, dark }) {
  return (
    <div
      style={{
        minWidth: 0,
        borderRadius: 18,
        padding: "16px 16px",
        background: dark ? "linear-gradient(100deg, #18181B 0%, #27272A 100%)" : "#FFFFFF",
        border: dark ? "none" : `1px solid ${COLORS.border}`,
        color: dark ? "#FFFFFF" : COLORS.ink,
      }}
    >
      <p style={{ margin: 0, fontSize: 11, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: dark ? "rgba(255,255,255,0.65)" : COLORS.faint }}>{label}</p>
      <p className="tabular-nums" style={{ margin: "6px 0 0", fontSize: 26, fontWeight: 800, letterSpacing: "-0.02em", lineHeight: 1.1 }}>{value}</p>
      {hint ? <p style={{ margin: "6px 0 0", fontSize: 12, lineHeight: 1.4, color: dark ? "rgba(255,255,255,0.7)" : COLORS.muted }}>{hint}</p> : null}
    </div>
  );
}

function TransaksiDariLeadsTab({ monthKey }) {
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["leads_transaksi", monthKey],
    queryFn: async () => {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      const res = await fetch(`/api/ops/leads/transaksi-dari-leads?bulan=${monthKey}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => null);
        throw new Error(payload?.error || `Gagal memuat (${res.status})`);
      }
      return res.json();
    },
    retry: false,
  });

  const bulanLabel = monthKeyLabel(monthKey);

  if (isLoading) {
    return <div style={{ height: 320, borderRadius: 20, background: "#FFFFFF", border: `1px solid ${COLORS.border}` }} />;
  }
  if (isError || !data) {
    return (
      <Panel>
        <p style={{ margin: 0, fontSize: 13, color: COLORS.muted }}>{error?.message || "Datanya belum bisa dimuat."}</p>
        <button
          type="button"
          onClick={() => refetch()}
          style={{ marginTop: 10, border: `1px solid ${COLORS.border}`, background: "#FFFFFF", borderRadius: 10, padding: "7px 12px", fontSize: 12, fontWeight: 800, color: COLORS.ink, cursor: "pointer" }}
        >
          Coba lagi
        </button>
      </Panel>
    );
  }

  const maxBucket = Math.max(1, ...data.sebaran.map((b) => b.count));
  const sameDayShare = data.tertaut ? Math.round(((data.sebaran.find((b) => b.key === "sama")?.count || 0) / data.tertaut) * 100) : 0;

  return (
    <>
      <style>{`
        .tl-grid { display: grid; gap: 12px; grid-template-columns: repeat(4, minmax(0, 1fr)); }
        .tl-cards { display: none; }
        @media (max-width: 900px) { .tl-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
        @media (max-width: 720px) { .tl-table { display: none; } .tl-cards { display: grid; gap: 10px; } }
      `}</style>

      <div className="tl-grid">
        <MiniStat label="Lead masuk" value={nfmt(data.leads)} hint={`di ${bulanLabel}`} />
        <MiniStat label="Jadi transaksi" value={nfmt(data.closing)} hint={`${data.leads ? pct((data.closing / data.leads) * 100) : "0%"} dari lead yang masuk`} />
        <MiniStat
          label="Rata-rata jeda"
          dark
          value={data.jedaRata === null ? "-" : `${dec1(data.jedaRata)} hari`}
          hint={data.jedaMedian === null ? "Belum ada transaksi yang tertaut ke order." : data.jedaMedian <= 0 ? "Separuh transaksi terjadi di hari yang sama dengan lead masuk." : `Separuh transaksi terjadi dalam ${dec1(data.jedaMedian)} hari atau kurang.`}
        />
        <MiniStat label="Nilai transaksi" value={rpShort(data.nominal)} hint={`${rp(data.nominal)} (harga produk, tanpa ongkir)`} />
      </div>

      <Panel delay={0.05}>
        <PanelHead
          title="Berapa lama dari lead masuk sampai transaksi?"
          subtitle={
            data.tertaut
              ? `${sameDayShare}% transaksi terjadi di hari yang sama dengan lead masuk. Dihitung dari ${nfmt(data.tertaut)} transaksi yang sudah tertaut ke order.`
              : "Belum ada transaksi yang tertaut ke order di bulan ini."
          }
        />
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {data.sebaran.map((b) => (
            <div key={b.key} style={{ display: "grid", gridTemplateColumns: "minmax(96px, 150px) 1fr 44px", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: COLORS.ink }}>{b.label}</span>
              <div style={{ height: 12, borderRadius: 999, background: "#F1F2F4", overflow: "hidden" }}>
                <div style={{ width: `${(b.count / maxBucket) * 100}%`, height: "100%", borderRadius: 999, background: BUCKET_COLOR[b.key], transition: "width 0.5s ease" }} />
              </div>
              <span className="tabular-nums" style={{ fontSize: 13, fontWeight: 800, textAlign: "right" }}>{nfmt(b.count)}</span>
            </div>
          ))}
        </div>
        {data.tanpaTautan > 0 ? (
          <p style={{ margin: "14px 0 0", fontSize: 12, lineHeight: 1.5, color: COLORS.muted, background: "#FFF7ED", border: "1px solid #FED7AA", borderRadius: 12, padding: "9px 12px" }}>
            {nfmt(data.tanpaTautan)} closing belum tertaut ke order, jadi lamanya belum bisa dihitung dan tidak ikut rata-rata.
          </p>
        ) : null}
        {data.batal > 0 ? (
          <p style={{ margin: "8px 0 0", fontSize: 12, color: COLORS.muted }}>{nfmt(data.batal)} lead berstatus Batal tidak dihitung sebagai transaksi.</p>
        ) : null}
      </Panel>

      <Panel delay={0.1}>
        <PanelHead
          title="Daftar transaksi"
          subtitle={`${nfmt(data.rows.length)} transaksi dari lead yang masuk di ${bulanLabel}, terbaru di atas.`}
          right={
            <button
              type="button"
              onClick={() => downloadCsv(data)}
              disabled={data.rows.length === 0}
              style={{ display: "inline-flex", alignItems: "center", gap: 7, border: `1px solid ${COLORS.border}`, background: "#FFFFFF", borderRadius: 12, padding: "9px 13px", fontSize: 13, fontWeight: 800, color: COLORS.ink, cursor: data.rows.length ? "pointer" : "not-allowed", opacity: data.rows.length ? 1 : 0.5 }}
            >
              <FileDown size={15} /> Export CSV
            </button>
          }
        />
        {data.rows.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: COLORS.muted }}>Belum ada lead yang jadi transaksi di bulan ini.</p>
        ) : (
          <>
            <div className="tl-table" style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead>
                  <tr style={{ textAlign: "left", color: COLORS.faint, fontSize: 11, textTransform: "uppercase", letterSpacing: "0.06em" }}>
                    {["Lead masuk", "Kontak", "Sumber", "No. order", "Transaksi", "Jeda", "Nominal"].map((h, i) => (
                      <th key={h} style={{ padding: "8px 10px", fontWeight: 700, textAlign: i === 6 ? "right" : "left", borderBottom: `1px solid ${COLORS.border}` }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r, i) => (
                    <tr key={`${r.orderNumber || "x"}-${i}`} className="lt-row" style={{ borderBottom: `1px solid ${COLORS.rowLine}` }}>
                      <td style={{ padding: "10px", whiteSpace: "nowrap" }}>{formatTanggalPendek(r.tanggal)}{r.jam ? <span style={{ color: COLORS.faint }}> · {r.jam}</span> : null}</td>
                      <td style={{ padding: "10px" }}>{r.kontak || "-"}</td>
                      <td style={{ padding: "10px" }}>{r.sumber || "-"}</td>
                      <td style={{ padding: "10px", fontWeight: 700 }}>{r.orderNumber || <span style={{ color: COLORS.faint, fontWeight: 500 }}>belum tertaut</span>}</td>
                      <td style={{ padding: "10px", whiteSpace: "nowrap" }}>{r.tanggalOrder ? formatTanggalPendek(r.tanggalOrder) : "-"}</td>
                      <td style={{ padding: "10px", whiteSpace: "nowrap", fontWeight: 700, color: r.jeda === null ? COLORS.faint : COLORS.ink }}>{jedaText(r.jeda)}</td>
                      <td className="tabular-nums" style={{ padding: "10px", textAlign: "right", fontWeight: 800 }}>{rp(r.nominal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="tl-cards">
              {data.rows.map((r, i) => (
                <div key={`${r.orderNumber || "x"}-m-${i}`} style={{ border: `1px solid ${COLORS.border}`, borderRadius: 14, padding: "12px 14px", minWidth: 0 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <span style={{ fontWeight: 800, fontSize: 14, overflowWrap: "anywhere" }}>{r.kontak || "-"}</span>
                    <span className="tabular-nums" style={{ fontWeight: 800, fontSize: 14, whiteSpace: "nowrap" }}>{rp(r.nominal)}</span>
                  </div>
                  <p style={{ margin: "6px 0 0", fontSize: 12, color: COLORS.muted, lineHeight: 1.5 }}>
                    Lead masuk {formatTanggalPendek(r.tanggal)}{r.sumber ? ` lewat ${r.sumber}` : ""}
                    <br />
                    {r.tanggalOrder ? `Transaksi ${formatTanggalPendek(r.tanggalOrder)} · ${r.orderNumber}` : "Belum tertaut ke order"}
                  </p>
                  <p style={{ margin: "6px 0 0", fontSize: 12, fontWeight: 800, color: r.jeda === null ? COLORS.faint : COLORS.ink }}>Jeda: {jedaText(r.jeda)}</p>
                </div>
              ))}
            </div>
          </>
        )}
      </Panel>
    </>
  );
}

export default function LaporanLeads() {
  const [tab, setTab] = useState("ringkasan");
  const [monthKey, setMonthKey] = useState(() => currentMonthKey());
  const [sourceFilter, setSourceFilter] = useState("all");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [copied, setCopied] = useState(false);

  const [year, month] = useMemo(() => {
    const [y, m] = monthKey.split("-").map(Number);
    return [y, m - 1];
  }, [monthKey]);
  const prevKey = shiftMonthKey(monthKey, -1);
  const prevNama = MONTHS_SHORT[Number(prevKey.slice(5, 7)) - 1];

  const rangeOf = (key) => {
    const [y, m] = key.split("-").map(Number);
    return [`${key}-01`, `${key}-${pad(new Date(y, m, 0).getDate())}`];
  };
  const [start, end] = rangeOf(monthKey);
  const [prevStart, prevEnd] = rangeOf(prevKey);

  /**
   * Pembanding bulan sebelumnya dibuat apple-to-apple: bulan berjalan dibandingkan dengan
   * rentang tanggal yang SAMA di bulan sebelumnya (1–13 Okt vs 1–13 Sep), bukan bulan penuh
   * (yang selalu membuat bulan berjalan terlihat turun). Bulan yang sudah selesai memakai
   * bulan penuh. Dihitung dalam WIB, sama seperti batas bulan laporan.
   */
  const todayKeyWib = currentMonthKey();
  const isCurrentMonth = monthKey === currentMonthKey();
  const dayOfMonthWib = Number(
    new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(8, 10),
  );
  const prevCompareEnd = isCurrentMonth
    ? `${prevKey}-${pad(Math.min(dayOfMonthWib, Number(prevEnd.slice(8, 10))))}`
    : prevEnd;
  const prevLabel = isCurrentMonth ? `1-${Number(prevCompareEnd.slice(8))} ${prevNama}` : prevNama;

  const { data: leadsMentah = [], isLoading: leadsLoading, isFetching } = useQuery({
    queryKey: ["leads_report", start, end],
    queryFn: async () => {
      const page = await base44.entities.Lead.filter({ tanggal: { $gte: start, $lte: end } }, { sort: "tanggal", limit: 1000 });
      return page.items || [];
    },
  });

  // Pembanding bulan sebelumnya — dipakai chip "▲ X% vs [bulan]". Gagal/tidak ada data → chip disembunyikan.
  const { data: prevMentah = [] } = useQuery({
    queryKey: ["leads_report_prev", prevStart, prevCompareEnd],
    queryFn: async () => {
      const page = await base44.entities.Lead.filter({ tanggal: { $gte: prevStart, $lte: prevCompareEnd } }, { sort: "tanggal", limit: 1000 });
      return page.items || [];
    },
    throwOnError: false,
  });

  // Order ulang per lead (rumus yang sama dengan Performa Admin dan AI Performance). Halaman menunggu ini supaya angkanya tidak berubah di depan mata.
  const muatUlang = async (bulan, sampai) => {
    const { data: sess } = await supabase.auth.getSession();
    const token = sess.session?.access_token;
    const res = await fetch(`/api/ops/leads/order-ulang?bulan=${bulan}${sampai ? `&sampai=${sampai}` : ""}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) throw new Error(`Gagal (${res.status})`);
    return res.json();
  };
  const { data: orderUlang, isLoading: ulangLoading, isError: ulangGagal } = useQuery({
    queryKey: ["leads_order_ulang", monthKey, ""],
    queryFn: () => muatUlang(monthKey),
    throwOnError: false,
  });
  const { data: orderUlangLalu, isLoading: ulangLaluLoading } = useQuery({
    // Bulan berjalan: bulan lalu dipotong di tanggal yang sama, termasuk lead yang baru beli sesudah tanggal itu.
    queryKey: ["leads_order_ulang", prevKey, isCurrentMonth ? prevCompareEnd : ""],
    queryFn: () => muatUlang(prevKey, isCurrentMonth ? prevCompareEnd : ""),
    throwOnError: false,
  });
  const isLoading = leadsLoading || ulangLoading || ulangLaluLoading;
  const leads = useMemo(() => denganUlang(leadsMentah, orderUlang?.items), [leadsMentah, orderUlang]);
  const prevLeads = useMemo(() => denganUlang(prevMentah, orderUlangLalu?.items, orderUlangLalu?.ubah), [prevMentah, orderUlangLalu]);

  /* ── agregasi (definisi sama dengan laporan PDF) ── */
  const buildAggregate = (list) => {
    const byDate = {};
    const bySource = {};
    SOURCES.forEach((s) => {
      bySource[s] = { leads: 0, closing: 0, nominal: 0, ulang: 0 };
    });
    let total = 0;
    let closing = 0;
    let nominal = 0;
    let ulang = 0;
    let nominalUlang = 0;
    const leaks = { total: 0, bySource: {} };

    list.forEach((l) => {
      const tanggal = String(l.tanggal || "");
      if (!byDate[tanggal]) {
        byDate[tanggal] = { tanggal, bySource: {}, bySourceClosing: {}, total: 0, closing: 0, nominal: 0 };
      }
      const row = byDate[tanggal];
      const isClosing = l.status === "closing";
      row.total += 1;
      total += 1;
      if (SOURCES.includes(l.sumber)) {
        row.bySource[l.sumber] = (row.bySource[l.sumber] || 0) + 1;
        bySource[l.sumber].leads += 1;
      } else {
        leaks.total += 1;
        const label = l.sumber ? String(l.sumber) : "tanpa sumber";
        leaks.bySource[label] = (leaks.bySource[label] || 0) + 1;
      }
      if (isClosing) {
        const value = Number(l.nominal) || 0;
        row.closing += 1;
        row.nominal += value;
        closing += 1;
        nominal += value;
        ulang += l.ulang || 0;
        nominalUlang += l.nominalUlang || 0;
        if (SOURCES.includes(l.sumber)) {
          bySource[l.sumber].closing += 1;
          bySource[l.sumber].nominal += value;
          bySource[l.sumber].ulang += l.ulang || 0;
          row.bySourceClosing[l.sumber] = (row.bySourceClosing[l.sumber] || 0) + 1;
        }
      }
    });

    const days = Object.values(byDate).sort((a, b) => a.tanggal.localeCompare(b.tanggal));
    return { days, bySource, totals: { total, closing, nominal, ulang, nominalUlang }, leaks };
  };

  const agg = useMemo(() => buildAggregate(leads), [leads]);
  const prevAgg = useMemo(() => buildAggregate(prevLeads), [prevLeads]);
  /** Batas hari yang ditampilkan di Rekap harian: bulan berjalan sampai hari ini (WIB), bulan lewat semua, bulan depan kosong. */
  const todayIso = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const dailyLimit = isCurrentMonth ? todayIso : monthKey > currentMonthKey() ? "" : null;

  const { totals, bySource, leaks } = agg;
  /** Agent dan admin menurut PIC lead. */
  const agentVsRest = useMemo(() => buildAgentAdmin(totals, leads), [totals, leads]);
  const rate = totals.total ? (totals.closing / totals.total) * 100 : 0;
  const avgPerClosing = avgOf(totals);
  const dayCount = Number(end.slice(8, 10));
  /** Rata-rata per hari memakai hari yang SUDAH berjalan, bukan panjang bulan penuh. */
  const elapsedDays = isCurrentMonth ? Math.min(dayOfMonthWib, dayCount) : dayCount;
  const perDay = elapsedDays ? totals.total / elapsedDays : 0;

  /** Baris per sumber, urut konversi tertinggi (tabel & insight memakai urutan ini). */
  const sourceRows = useMemo(
    () =>
      SOURCES.map((s) => {
        const row = bySource[s] || { leads: 0, closing: 0, nominal: 0 };
        return {
          source: s,
          leads: row.leads,
          closing: row.closing,
          nominal: row.nominal,
          conversion: row.leads ? (row.closing / row.leads) * 100 : 0,
          ulang: row.ulang || 0,
          avg: avgOf(row),
          shareNominal: totals.nominal ? (row.nominal / totals.nominal) * 100 : 0,
        };
      }).sort((a, b) => b.conversion - a.conversion || b.closing - a.closing),
    [bySource, totals.nominal],
  );

  /**
   * Hari-hari bulan terpilih (hari kosong tetap ikut supaya grafik & tabel punya semua tanggal).
   * `leads` adalah alias dari `total` — grafik membaca `d.leads`, sedangkan agregat menyimpan
   * jumlah lead di `total`. Tanpa alias ini nilainya undefined → koordinat SVG jadi NaN.
   */
  const allDays = useMemo(() => {
    const map = new Map(agg.days.map((d) => [d.tanggal, d]));
    return Array.from({ length: dayCount }, (_, i) => {
      const key = `${monthKey}-${pad(i + 1)}`;
      const raw = map.get(key) || { tanggal: key, bySource: {}, bySourceClosing: {}, total: 0, closing: 0, nominal: 0 };
      return {
        ...raw,
        bySource: raw.bySource || {},
        bySourceClosing: raw.bySourceClosing || {},
        total: Number(raw.total) || 0,
        closing: Number(raw.closing) || 0,
        nominal: Number(raw.nominal) || 0,
        leads: Number(raw.total) || 0,
      };
    });
  }, [agg.days, dayCount, monthKey]);

  const chartDays = useMemo(() => {
    if (sourceFilter === "all") return allDays;
    return allDays.map((d) => {
      const leads = d.bySource[sourceFilter] || 0;
      return {
        ...d,
        total: leads,
        leads,
        closing: d.bySourceClosing[sourceFilter] || 0,
      };
    });
  }, [allDays, sourceFilter]);

  const prevTotals = prevAgg.totals;
  const prevRate = prevTotals.total ? (prevTotals.closing / prevTotals.total) * 100 : 0;
  const prevAvg = avgOf(prevTotals);
  /**
   * Chip tren hanya muncul kalau pembandingnya benar-benar ada angkanya. Bulan lalu punya
   * leads tetapi nominalnya Rp0 tidak boleh menghasilkan "+∞%" atau "▼ 100%".
   */
  const deltaOf = (now, before) => {
    if (!before) return null;
    return ((now - before) / before) * 100;
  };

  /**
   * Animasi muncul: kartu berurutan 0,06 s (slot 0–4). Elemen lain (bar, tabel) tidak
   * ikut menunggu slot-slot itu — jeda dipadatkan supaya tidak ada yang telat >1 detik.
   */
  const showCls = useReveal(`${monthKey}-${isLoading}`, 40, 0.025);
  const insightCls = useReveal(`${monthKey}-insight`, 8, 0.12);
  const insights = useMemo(() => buildInsights({ rows: sourceRows, totals, leaks }), [sourceRows, totals, leaks]);

  const cards = [
    {
      label: "Total Leads",
      value: totals.total,
      caption: `± ${perDay.toLocaleString("id-ID", { maximumFractionDigits: 1 })} leads per hari`,
      delta: deltaOf(totals.total, prevTotals.total),
      prevLabel,
    },
    {
      label: "Closing",
      value: totals.closing,
      caption: "transaksi dari leads",
      delta: deltaOf(totals.closing, prevTotals.closing),
      prevLabel,
    },
    {
      label: "Konversi",
      value: rate,
      format: "percent",
      progress: rate,
      caption: `${nfmt(totals.closing)} dari ${nfmt(totals.total)} lead`,
      delta: deltaOf(rate, prevRate),
      prevLabel,
    },
    {
      label: "Nominal Closing",
      value: totals.nominal,
      format: "short",
      caption: rp(totals.nominal),
      delta: deltaOf(totals.nominal, prevTotals.nominal),
      prevLabel,
    },
    {
      label: "Rata-rata / Pesanan",
      value: avgPerClosing,
      format: "short",
      tone: "dark",
      caption: `dari ${nfmt(totals.closing)} closing${totals.ulang ? ` + ${nfmt(totals.ulang)} order ulang` : ""}`,
      delta: deltaOf(avgPerClosing, prevAvg),
      prevLabel,
    },
  ];

  const stepMonth = (delta) => {
    setSourceFilter("all");
    setMonthKey((k) => shiftMonthKey(k, delta));
  };

  /* ── Export PDF (logic tetap) ── */
  async function handleExportPdf() {
    setExportError("");
    setExporting(true);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      const res = await fetch(`/api/ops/leads/report?bulan=${monthKey}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => null);
        throw new Error(payload?.error || `Gagal membuat laporan (${res.status})`);
      }
      const blob = await res.blob();
      const match = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = match?.[1] || `Laporan-Leads-SAMAQU-${MONTHS[month]}-${year}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportError(err?.message || "Gagal membuat laporan PDF");
    } finally {
      setExporting(false);
    }
  }

  /* ── Salin ringkasan ── */
  async function handleCopySummary() {
    setExportError("");
    const top = [...sourceRows].sort((a, b) => b.leads - a.leads)[0];
    const lines = [
      `Laporan Leads SAMAQU — ${monthKeyLabel(monthKey)}`,
      `Total leads: ${nfmt(totals.total)}`,
      `Total closing: ${nfmt(totals.closing)}`,
      `Konversi: ${pct(rate)}`,
      `Nominal closing: ${rp(totals.nominal)}${totals.ulang ? ` (termasuk ${nfmt(totals.ulang)} order ulang)` : ""}`,
      top && top.leads > 0
        ? `Sumber terbesar: ${SOURCE_LABEL[top.source]} (${nfmt(top.leads)} leads, ${pct(top.conversion)} konversi)`
        : "Sumber terbesar: belum ada data",
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setExportError("Gagal menyalin. Browser memblokir akses clipboard.");
    }
  }

  return (
    <div className="lp-page" style={{ background: COLORS.pageBg, padding: 24, borderRadius: 22 }}>
      <style>{`
        .lp-page * { box-sizing: border-box; }
        .lp-page .tabular-nums { font-variant-numeric: tabular-nums; }
        .lp-page .lt-row { animation: lp-row 0.3s ease-out both; }
        .lp-page .lt-row:hover { background: ${COLORS.hoverBg}; }
        .lp-page .reveal-in { animation: lp-rise 0.5s cubic-bezier(0.22,1,0.36,1) both; }
        .lp-page .reveal-out { opacity: 0; }
        @keyframes lp-rise { from { opacity: 0; transform: translateY(16px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes lp-row { from { opacity: 0; } to { opacity: 1; } }
        .lp-btn { border: 1px solid rgba(255,255,255,0.22); background: rgba(255,255,255,0.12); color: #FFFFFF; border-radius: 12px; padding: 10px 14px; font-size: 13px; font-weight: 800; display: inline-flex; align-items: center; gap: 7px; cursor: pointer; transition: background 0.15s ease; }
        .lp-btn:hover { background: rgba(255,255,255,0.2); }
        .lp-btn-solid { background: #FFFFFF; color: #111111; border-color: #FFFFFF; }
        .lp-btn-solid:hover { background: #F2F3F5; }
        .lp-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .lp-nav-btn { width: 34px; height: 34px; display: grid; place-items: center; border-radius: 10px; border: 1px solid rgba(255,255,255,0.2); background: rgba(255,255,255,0.1); color: #FFFFFF; cursor: pointer; }
        .lp-nav-btn:hover { background: rgba(255,255,255,0.2); }
        @media (prefers-reduced-motion: reduce) {
          .lp-page .reveal-in, .lp-page .reveal-out, .lp-page .lt-row { animation: none !important; opacity: 1 !important; transform: none !important; }
          .lp-page * { transition-duration: 0s !important; animation-duration: 0s !important; }
        }
        @media (max-width: 640px) {
          .lp-page { padding: 14px !important; }
        }
        /* Agent / admin: bar porsi + satu baris lebar per kelompok; melipat di layar sempit. */
        .lp-page .lp-share-head { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 8px; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #6B7280; }
        .lp-page .lp-share-head span:last-child { font-size: 13px; letter-spacing: 0; color: #111827; font-weight: 800; }
        .lp-page .lp-share-bar { display: flex; gap: 3px; height: 16px; border-radius: 999px; overflow: hidden; }
        .lp-page .lp-share-bar > span { border-radius: 999px; }
        .lp-page .lp-share-legend { display: flex; flex-wrap: wrap; gap: 6px 18px; margin-top: 10px; font-size: 12.5px; color: #4B5563; }
        .lp-page .lp-share-item { display: inline-flex; align-items: center; gap: 7px; white-space: nowrap; }
        .lp-page .lp-share-item i { width: 10px; height: 10px; border-radius: 999px; display: inline-block; }
        .lp-page .lp-share-item b { color: #111827; font-weight: 800; }
        .lp-page .lp-rows { display: grid; gap: 12px; }
        .lp-page .lp-row { display: grid; align-items: center; gap: 14px 20px; padding: 16px 22px; border: 1px solid #E5E7EB; border-radius: 18px; background: #fff; box-shadow: 0 1px 2px rgba(16,24,40,0.04), 0 6px 18px rgba(16,24,40,0.04); position: relative; overflow: hidden; grid-template-columns: minmax(210px, 1.5fr) minmax(100px, 0.9fr) minmax(150px, 1.4fr) repeat(3, minmax(88px, 1fr)); }
        .lp-page .lp-row::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 5px; background: var(--c); }
        .lp-page .lp-row-id { display: flex; align-items: center; gap: 14px; min-width: 0; }
        .lp-page .lp-row-icon { width: 46px; height: 46px; border-radius: 14px; color: #fff; display: grid; place-items: center; flex-shrink: 0; }
        .lp-page .lp-row-title { margin: 0; font-size: 16px; font-weight: 800; color: #111827; line-height: 1.2; letter-spacing: -0.01em; }
        .lp-page .lp-row-caption { margin: 3px 0 0; font-size: 12.5px; color: #6B7280; line-height: 1.35; }
        .lp-page .lp-stat { min-width: 0; }
        .lp-page .lp-stat-label { margin: 0; font-size: 11px; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; color: #9CA3AF; white-space: nowrap; }
        .lp-page .lp-stat-value { margin: 4px 0 0; font-size: 17px; font-weight: 700; color: #374151; white-space: nowrap; letter-spacing: -0.01em; }
        .lp-page .lp-stat-value.big { font-size: 24px; font-weight: 800; letter-spacing: -0.02em; }
        .lp-page .lp-stat-sub { margin: 3px 0 0; font-size: 12px; color: #6B7280; white-space: nowrap; }
        .lp-page .lp-row-ulang { grid-column: 2 / -1; margin: 0; padding-top: 11px; border-top: 1px solid #EEF0F3; font-size: 13px; line-height: 1.5; color: #6B7280; }
        .lp-page .lp-row-ulang b { color: #111827; font-weight: 700; }
        @media (max-width: 1180px) {
          .lp-page .lp-row-ulang { grid-column: 1 / -1; }
          .lp-page .lp-row { grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.7fr) repeat(3, minmax(0, 1fr)); }
          .lp-page .lp-row-id { grid-column: 1 / -1; }
        }
        @media (max-width: 640px) {
          /* HP: Closing (1 kolom) + Nominal (2 kolom) di baris pertama, tiga angka kecil di baris kedua. */
          .lp-page .lp-row { grid-template-columns: repeat(3, minmax(0, 1fr)); padding: 14px 14px 14px 20px; gap: 12px; }
          .lp-page .lp-row > .lp-stat:nth-child(3) { grid-column: span 2; }
          .lp-page .lp-stat-value.big { font-size: 21px; }
          .lp-page .lp-stat-value { font-size: 15px; }
        }
        @media (max-width: 760px) {
          .lp-page .lp-pic-row { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; }
          .lp-page .lp-pic-row > :first-child, .lp-page .lp-pic-row > :last-child { grid-column: 1 / -1; }
        }
      `}</style>

      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {/* HEADER */}
        <header
          style={{
            background: "linear-gradient(100deg, #18181B 0%, #27272A 100%)",
            borderRadius: 22,
            padding: "24px 24px",
            color: "#FFFFFF",
            animation: "lp-rise 0.4s ease-out both",
          }}
        >
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 14, minWidth: 0 }}>
              <div style={{ width: 48, height: 48, borderRadius: 16, background: "rgba(255,255,255,0.16)", display: "grid", placeItems: "center", flexShrink: 0 }}>
                <BarChart3 size={24} />
              </div>
              <div style={{ minWidth: 0 }}>
                <h1 style={{ margin: 0, fontSize: 26, fontWeight: 800, letterSpacing: "-0.02em" }}>Laporan Leads</h1>
                <p style={{ margin: "3px 0 0", fontSize: 13, color: "rgba(255,255,255,0.75)", fontWeight: 500 }}>
                  Dari mana leads datang, mana yang closing, dan apa yang perlu dilakukan.
                </p>
              </div>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <button type="button" className="lp-nav-btn" onClick={() => stepMonth(-1)} aria-label="Bulan sebelumnya">
                  <ChevronLeft size={17} />
                </button>
                <div style={{ textAlign: "center", minWidth: 130 }}>
                  <p style={{ margin: 0, fontSize: 14, fontWeight: 800 }}>{monthKeyLabel(monthKey)}</p>
                  <p style={{ margin: 0, fontSize: 10, fontWeight: 600, color: "rgba(255,255,255,0.6)" }}>vs {monthKeyLabel(prevKey)}</p>
                </div>
                <button type="button" className="lp-nav-btn" onClick={() => stepMonth(1)} aria-label="Bulan berikutnya">
                  <ChevronRight size={17} />
                </button>
              </div>

              <button type="button" className="lp-btn" onClick={handleCopySummary} style={{ marginLeft: 6 }}>
                {copied ? <Check size={15} /> : <Copy size={15} />}
                {copied ? "Tersalin" : "Salin ringkasan"}
              </button>
              <button type="button" className="lp-btn lp-btn-solid" onClick={handleExportPdf} disabled={exporting}>
                {exporting ? <Loader2 size={15} className="animate-spin" /> : <FileDown size={15} />}
                {exporting ? "Menyiapkan…" : "Export PDF"}
              </button>
            </div>
          </div>

          {exportError ? (
            <p style={{ margin: "14px 0 0", fontSize: 12, fontWeight: 700, color: "#FEE2E2", background: "rgba(239,68,68,0.22)", border: "1px solid rgba(252,165,165,0.4)", borderRadius: 10, padding: "8px 12px" }}>
              {exportError}
            </p>
          ) : null}
          {isFetching && !isLoading ? (
            <p style={{ margin: "10px 0 0", fontSize: 11, fontWeight: 700, color: "rgba(255,255,255,0.55)", display: "flex", alignItems: "center", gap: 6 }}>
              <Loader2 size={12} className="animate-spin" /> Memperbarui data…
            </p>
          ) : null}
        </header>

        <div role="tablist" style={{ display: "flex", gap: 6, background: "#E9EAED", borderRadius: 14, padding: 4, alignSelf: "flex-start", maxWidth: "100%" }}>
          {[["ringkasan", "Ringkasan"], ["transaksi", "Transaksi dari Leads"], ["repeat", "Repeat"]].map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              style={{ border: "none", cursor: "pointer", borderRadius: 11, padding: "8px 14px", fontSize: 13, fontWeight: 800, background: tab === key ? "#FFFFFF" : "transparent", color: tab === key ? COLORS.ink : COLORS.muted, boxShadow: tab === key ? "0 1px 3px rgba(0,0,0,0.1)" : "none" }}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "transaksi" ? (
          <TransaksiDariLeadsTab monthKey={monthKey} />
        ) : tab === "repeat" ? (
          <RepeatTab monthKey={monthKey} monthLabel={monthKeyLabel(monthKey)} />
        ) : isLoading ? (
          <div style={{ display: "grid", gap: 16 }}>
            <div style={{ height: 128, borderRadius: 20, background: "#FFFFFF", border: `1px solid ${COLORS.border}` }} />
            <div style={{ height: 300, borderRadius: 20, background: "#FFFFFF", border: `1px solid ${COLORS.border}` }} />
          </div>
        ) : (
          <>
            {ulangGagal ? (
              <p role="alert" style={{ margin: 0, padding: "12px 16px", borderRadius: 14, background: "#FEF2F2", color: "#991B1B", fontSize: 13, fontWeight: 700 }}>
                Order ulang gagal dimuat, jadi nominal di bawah belum lengkap. Muat ulang halaman ini.
              </p>
            ) : null}
            {/* 5 KARTU ANGKA — mobile: 2 kolom dengan kartu terakhir melebar penuh */}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
              {cards.map((item, i) => (
                <div key={item.label} className={i === cards.length - 1 ? "col-span-2 md:col-span-1" : ""} style={{ minWidth: 0, display: "flex" }}>
                  <StatCard item={item} index={i} showCls={showCls} />
                </div>
              ))}
            </div>

            {orderUlangLalu?.penuh ? (
              <p style={{ margin: "-4px 4px 0", fontSize: 12.5, lineHeight: 1.5, color: COLORS.muted }}>
                Dibandingkan dengan 1 sampai {Number(prevCompareEnd.slice(8))} {monthKeyLabel(prevKey)}, tanggal yang sama. {monthKeyLabel(prevKey)} sebulan penuh:{" "}
                <b style={{ color: COLORS.ink }}>{rp(orderUlangLalu.penuh.nominal)}</b> dari {nfmt(orderUlangLalu.penuh.closing)} closing.
              </p>
            ) : null}

            {/* REKAP HARIAN — di atas supaya hari ini langsung terlihat */}
            <Panel delay={0.06}>
              <PanelHead
                title="Rekap harian"
                subtitle={`${monthKeyLabel(monthKey)} · ${isCurrentMonth ? "hari ini paling atas" : "tanggal terbaru paling atas"}`}
              />
              <DailyTable days={allDays} totals={{ ...totals, bySource }} todayKey={dailyLimit} />
            </Panel>

            {/* AGENT VS ADMIN: menurut PIC lead */}
            <Panel delay={0.1}>
              <PanelHead title="Agent dan Admin" subtitle="Dihitung dari PIC lead." />
              <AgentAdminSection data={agentVsRest} />
            </Panel>

            {/* INSIGHT + KONTRIBUSI */}
            <div className="grid gap-4 lg:grid-cols-[1.15fr_1fr]">
              <Panel>
                <PanelHead
                  title="Insight bulan ini"
                  subtitle={`${insights.length > 0 ? `Dari ${insights.length} pola yang terdeteksi` : "Belum ada pola yang bisa ditarik"}`}
                  right={
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, fontWeight: 800, color: COLORS.muted, background: "#F3F4F6", borderRadius: 999, padding: "5px 10px" }}>
                      <Sparkles size={12} /> Otomatis dari data
                    </span>
                  }
                />
                {insights.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 13, color: COLORS.muted }}>
                    Belum ada data cukup di bulan ini untuk menarik insight. Tambahkan lead beserta sumbernya dulu.
                  </p>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {insights.map((ins, i) => {
                      const tone = INSIGHT_TONE[ins.tone];
                      const Icon = INSIGHT_ICON[ins.tone];
                      return (
                        <div
                          key={`${ins.tone}-${i}`}
                          className={insightCls(i)}
                          style={{ background: tone.bg, border: `1px solid ${tone.border}`, borderRadius: 14, padding: "12px 14px", display: "flex", alignItems: "flex-start", gap: 10 }}
                        >
                          <span style={{ width: 22, height: 22, borderRadius: 999, background: tone.chip, color: "#FFFFFF", display: "grid", placeItems: "center", flexShrink: 0, marginTop: 1 }}>
                            <Icon size={12} strokeWidth={2.6} />
                          </span>
                          <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: tone.fg }}>{ins.html}</p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Panel>

              <Panel delay={0.06}>
                <PanelHead title="Kontribusi per sumber" subtitle="Porsi tiap sumber pada leads, closing, dan nominal." />
                <ContributionBars metrics={{ totals, bySource }} showCls={showCls} />
              </Panel>
            </div>

            {/* TABEL PER SUMBER */}
            <Panel delay={0.1}>
              <PanelHead title="Performa per sumber" subtitle="Diurutkan dari konversi tertinggi." />
              <SourceTable rows={sourceRows} totals={{ ...totals, avg: avgPerClosing }} showCls={showCls} />
            </Panel>

            {/* GRAFIK HARIAN */}
            <Panel delay={0.14}>
              <PanelHead title="Leads & Closing per hari" />
              <DailyChart days={chartDays} filter={sourceFilter} onFilter={setSourceFilter} showCls={showCls} />
            </Panel>

            <p style={{ margin: 0, fontSize: 11, color: COLORS.faint, fontWeight: 600 }}>
              Konversi = closing ÷ leads · Nominal dari lead berstatus closing, termasuk order ulang di bulan yang sama · Sumber data: menu Leads dashboard internal.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
