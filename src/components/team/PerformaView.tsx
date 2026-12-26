"use client";

/**
 * Halaman "Performa Admin": penjualan dan nilai kerja admin (dasar bonus), plus kecepatan respons chat WhatsApp + SLA.
 * Desainnya satu keluarga dengan AI Performance: memakai kelas `.aip-*` (`ai-performance.css`) dan warna `.tp`;
 * yang khusus halaman ini ada di `performa.css`.
 *  - Tab "Penjualan": closing dan nominal sebulan; admin biasa hanya miliknya, Owner/Leader bisa memilih admin.
 *  - Tab "Nilai kerja": admin hanya membaca nilainya sendiri, Owner/Leader mengisi. Rumus di lib/nilai-kerja.ts.
 *  - Tab "Panduan": cara bonus dihitung, aturan kerja, dan cara koordinasi (PanduanBonus.tsx).
 *  - Tab "Bot vs Admin" dan "Pengaturan SLA": hanya Owner dan Leader (ringkasan gabungan tanpa nama per orang).
 * Rumus ada di lib/sla.ts.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle, ChevronDown, FileDown, Gauge, Loader2, MessageSquare, Pencil, Plus, RefreshCw, Trash2, UserPlus, Users, Zap, Wallet } from "lucide-react";
import CountUp from "@/components/admin/CountUp";
import ProdukTerjualAi, { type ProdukTerjualData } from "@/components/ai-performance/ProdukTerjualAi";
import PemandanganBanner from "@/components/ops/PemandanganBanner";
import PanduanBonus from "@/components/team/PanduanBonus";
import { supabase } from "@/lib/supabase";
import { wibDay } from "@/lib/absensi";
import { ATURAN, hitungBonus, nilaiHari, persenBonus, poinAturan, rataNilai, type CatatanNilai, type NilaiHari, type Tingkat } from "@/lib/nilai-kerja";
import "@/components/ops/tema-panel.css";
import "@/components/ai-performance/ai-performance.css";
import "./performa.css";

interface Config {
  name: string;
  targetResponseMin: number;
  warningMin: number;
  lateMin: number;
  openTime: string;
  closeTime: string;
  opDays: number[];
  queueAlertThreshold: number;
  countOutsideHours: boolean;
  effectiveFrom: string;
}
interface Perf {
  handled: number;
  finished: number;
  viaPhone: number;
  pending: number;
  avgResponseMin: number | null;
  late: number;
  warning: number;
  slaPct: number | null;
  measured: number;
}
interface Stats {
  count: number;
  medianMin: number | null;
  p90Min: number | null;
  avgMin: number | null;
  within1Min: number;
  within10Min: number;
  maxMin: number | null;
}
interface LeadCount {
  total: number;
  closing: number;
}
interface Jual {
  userId: string;
  name: string;
  leads: number;
  closing: number;
  /** Closing dari lead + order ulang (dasar bonus). */
  nominal: number;
  /** Customer dari lead bulan itu yang beli lagi di bulan yang sama. */
  ulang: { count: number; nominal: number };
  /** Closing yang belum punya nomor pesanan: masuk penjualan, tapi barangnya tidak diketahui. */
  tanpaOrder: { closing: number; nominal: number };
  lalu: { penuh: number; leads: number; closing: number; nominal: number; ulang: { count: number; nominal: number } };
  growth: { closing: number | null; nominal: number | null };
  followup: number;
  nilai: { hari: NilaiHari[]; pesan: { isi: string; dari: string } | null };
  produk: ProdukTerjualData | null;
}
/** Jawaban per bulan (tab Penjualan). */
interface DataJual {
  penjualan: { bulan: string; label: string; labelLalu: string; /** Nama bulan lalu kalau pembandingnya baru sebagian bulan. */ namaPenuh: string | null; totalLeads: number; admins: Jual[] };
  canManage: boolean;
}
interface Data {
  range: { from: string; to: string };
  config: Config;
  canManage: boolean;
  comparison: {
    bot: Stats;
    team: Stats & { viaPhone: number; slaPct: number | null };
    episodes: number;
    unanswered: number;
    leads: { bot: LeadCount; team: LeadCount; unassigned: number } | null;
    /** Rincian per admin (Owner/Leader saja). */
    admins: { userId: string; name: string; perf: Perf; leads: LeadCount | null }[] | null;
  } | null;
}

const DAY_NAMES = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const DAY_LONG = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

const id = (v: number, d = 1) => v.toLocaleString("id-ID", { minimumFractionDigits: d, maximumFractionDigits: d });
const rp = (v: number) => `Rp${Math.round(v).toLocaleString("id-ID")}`;
/** Nilai kerja: "96,4" atau "100". */
const skor = (v: number) => v.toLocaleString("id-ID", { maximumFractionDigits: 1 });
const bulat = (v: number) => Math.round(v).toLocaleString("id-ID");
/** "Naik 12,5% dari 1 sampai 26 Nov"; kosong kalau tidak ada pembanding. */
const beda = (v: number | null, lalu: string) => (v === null ? "" : v === 0 ? `Sama dengan ${lalu}` : `${v > 0 ? "Naik" : "Turun"} ${id(Math.abs(v))}% dari ${lalu}`);
/** Menit → kalimat singkat: "40 detik", "3,2 menit", "1 jam 05 menit". */
function fmtMin(v: number | null): string {
  if (v === null) return "Belum ada";
  if (v < 1) return `${Math.round(v * 60)} detik`;
  if (v < 60) return `${id(v, Number.isInteger(Math.round(v * 10) / 10) ? 0 : 1)} menit`;
  const h = Math.floor(v / 60);
  return `${h} jam ${String(Math.round(v - h * 60)).padStart(2, "0")} menit`;
}
const dayParts = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  return { dow: d.getUTCDay(), date: d.getUTCDate(), month: MONTHS[d.getUTCMonth()], year: d.getUTCFullYear() };
};
const fmtDay = (day: string) => {
  const p = dayParts(day);
  return `${DAY_LONG[p.dow]}, ${p.date} ${p.month}`;
};
/** "2026-11-24" → "Selasa, 24 Nov 2026" */
const fullDay = (day: string) => {
  const p = dayParts(day);
  return `${DAY_LONG[p.dow]}, ${p.date} ${p.month} ${p.year}`;
};
const periodLabel = (from: string, to: string) => {
  const a = dayParts(from);
  const b = dayParts(to);
  return from === to ? `${a.date} ${a.month} ${a.year}` : `${a.date} ${a.month} ${a.year} sampai ${b.date} ${b.month} ${b.year}`;
};
const daysText = (days: number[]) => (days.length === 7 ? "setiap hari" : days.map((d) => DAY_NAMES[d]).join(", "));
const shiftDay = (day: string, delta: number) => new Date(Date.parse(`${day}T00:00:00Z`) + delta * 86_400_000).toISOString().slice(0, 10);
/** Warna capaian: 80% ke atas baik, 50% ke atas perlu perhatian, sisanya kurang. */
const nada = (pct: number | null) => (pct === null ? "" : pct >= 80 ? "baik" : pct >= 50 ? "ingat" : "buruk");

/** Pilihan jam 24 jam (00–23) dan menit; pemilih waktu bawaan browser memakai AM/PM tergantung bahasa browser. */
function TimeField({ value, onChange, label: text }: { value: string; onChange: (v: string) => void; label: string }) {
  const [h, m] = value.split(":");
  const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
  const minutes = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, "0"));
  if (!minutes.includes(m)) minutes.push(m);
  minutes.sort();
  return (
    <div className="prf-jam">
      <select aria-label={`${text} (jam)`} value={h} onChange={(e) => onChange(`${e.target.value}:${m}`)}>
        {hours.map((x) => <option key={x} value={x}>{x}</option>)}
      </select>
      <b>:</b>
      <select aria-label={`${text} (menit)`} value={m} onChange={(e) => onChange(`${h}:${e.target.value}`)}>
        {minutes.map((x) => <option key={x} value={x}>{x}</option>)}
      </select>
    </div>
  );
}

function KpiCard({ label, value, porsi, icon, children }: { label: string; value: React.ReactNode; porsi?: number; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="aip-kartu">
      <div className="baris"><span className="nama">{label}</span><span className="ikon" aria-hidden="true">{icon}</span></div>
      <span className="angka">{value}</span>
      {porsi !== undefined ? <div className="aip-porsi" aria-hidden="true"><i style={{ width: `${Math.min(100, porsi)}%` }} /></div> : null}
      <p className="ket">{children}</p>
    </div>
  );
}

/** Batang capaian tepat waktu + persennya. */
function Capaian({ pct }: { pct: number | null }) {
  if (pct === null) return <span className="redup">Belum ada</span>;
  return (
    <span className={`prf-capai ${nada(pct)}`}>
      <span aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>
      <b>{id(pct)}%</b>
    </span>
  );
}

const Terlambat = ({ n }: { n: number }) => <span className={`prf-label ${n > 0 ? "buruk" : "baik"}`}>{n > 0 ? `${n} terlambat` : "Tidak ada"}</span>;

/** Tabel di laptop; di HP tiap baris menjadi kartu dengan nama kolom di sampingnya (`data-kolom`). */
function Tabel({ kolom, baris }: { kolom: string[]; baris: { key: string; sel: React.ReactNode[] }[] }) {
  return (
    <div className="prf-tabel">
      <table>
        <thead><tr>{kolom.map((k) => <th key={k} scope="col">{k}</th>)}</tr></thead>
        <tbody>
          {baris.map((b) => (
            <tr key={b.key}>{b.sel.map((isi, i) => (i === 0 ? <th key={kolom[i]} scope="row">{isi}</th> : <td key={kolom[i]} data-kolom={kolom[i]}>{isi}</td>))}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function PerformaView() {
  const today = useMemo(() => wibDay(Date.now()), []);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [tab, setTab] = useState<"jual" | "nilai" | "panduan" | "bot" | "sla">("jual");
  const [month, setMonth] = useState(today.slice(0, 7));
  const [pilih, setPilih] = useState("");
  const [raw, setData] = useState<Data | DataJual | null>(null);
  // Penjualan, Nilai kerja, dan Panduan memakai data sebulan, tab lain memakai rentang tanggal: data milik tab lain tidak ditampilkan.
  const bulanan = tab === "jual" || tab === "nilai" || tab === "panduan";
  // Bulan yang baru dipilih belum selesai dimuat: angka bulan lama tidak ditampilkan supaya tidak tertukar.
  const penjualan = bulanan && raw && "penjualan" in raw && raw.penjualan.bulan === month ? raw.penjualan : null;
  const data = !bulanan && raw && "config" in raw ? raw : null;
  const query = bulanan ? `month=${month}` : `from=${from}&to=${to}`;
  const terakhir = useRef(query);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (q: string) => {
    terakhir.current = q;
    setLoading(true);
    try {
      const { data: session } = await supabase.auth.getSession();
      const token = session.session?.access_token;
      const res = await fetch(`/api/ops/performa?${q}`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `Gagal (HTTP ${res.status})`);
      if (terakhir.current !== q) return; // jawaban lama, pilihan sudah berganti
      setData(json as Data | DataJual);
      setError("");
    } catch (e) {
      if (terakhir.current === q) setError(e instanceof Error ? e.message : "Gagal memuat performa.");
    } finally {
      if (terakhir.current === q) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(query);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load(query);
    }, 120_000);
    return () => clearInterval(timer);
  }, [query, load]);

  const preset = (days: number | "month") => {
    setTo(today);
    setFrom(days === "month" ? `${today.slice(0, 7)}-01` : shiftDay(today, -(days - 1)));
  };
  const activePreset = to === today ? (from === today ? "1" : from === shiftDay(today, -6) ? "7" : from === shiftDay(today, -29) ? "30" : from === `${today.slice(0, 7)}-01` ? "month" : "") : "";

  const cfg = data?.config;
  const canManage = raw?.canManage === true;
  const penjual = penjualan?.admins;
  const jual = penjual?.find((a) => a.userId === pilih) || penjual?.[0];
  const hoursText = cfg ? `${daysText(cfg.opDays)} ${cfg.openTime.replace(":", ".")} sampai ${cfg.closeTime.replace(":", ".")}` : "";
  const tabs: [typeof tab, string][] = [["jual", "Penjualan"], ["nilai", "Nilai kerja"], ["panduan", "Panduan"], ...(canManage ? ([["bot", "Bot dan admin"], ["sla", "Atur target"]] as [typeof tab, string][]) : [])];
  const rata = jual ? rataNilai(jual.nilai.hari) : null;
  const team = data?.comparison?.team;
  const botStats = data?.comparison?.bot;

  return (
    <section className="tp aip prf">
      <header className="tp-banner aip-hero">
        <PemandanganBanner jenis="stasiun" />
        <div className="aip-atas">
          <div className="aip-judul">
            <span><Gauge size={22} aria-hidden="true" /></span>
            <div>
              <h1>Performa Admin</h1>
              <p>{tab === "sla" ? "Target balas chat WhatsApp" : bulanan ? `${tab === "jual" ? "Hasil penjualan" : tab === "nilai" ? "Nilai kerja" : "Panduan bonus"}, ${penjualan?.label || month}` : periodLabel(from, to)}</p>
            </div>
          </div>
          {tab !== "sla" ? (
            <div className="aip-alat">
              {bulanan ? <input type="month" value={month} max={today.slice(0, 7)} onChange={(e) => setMonth(e.target.value || today.slice(0, 7))} aria-label="Pilih bulan" /> : (
              <div className="prf-rentang" role="group" aria-label="Rentang waktu">
                {([["1", "Hari ini", 1], ["7", "7 hari", 7], ["30", "30 hari", 30], ["month", "Bulan ini", "month"]] as const).map(([key, text, value]) => (
                  <button key={key} type="button" aria-pressed={activePreset === key} onClick={() => preset(value as number | "month")}>{text}</button>
                ))}
              </div>
              )}
              <button type="button" onClick={() => void load(query)} disabled={loading} aria-label="Muat ulang" title="Muat ulang">
                <RefreshCw size={17} className={loading ? "animate-spin" : ""} />
              </button>
            </div>
          ) : null}
        </div>
        {jual && tab === "nilai" ? (
          <div className="aip-hasil">
            <small>Rata-rata nilai kerja {jual.name}</small>
            <strong>{rata === null ? "Belum ada" : <CountUp value={rata} format={skor} duration={1000} />}</strong>
            <p>{rata === null ? "Belum ada hari yang dinilai di bulan ini." : <>Bonus cair {persenBonus(rata)}%. <span>Dari {jual.nilai.hari.length} hari kerja yang sudah dinilai.</span></>}</p>
          </div>
        ) : null}
        {jual && tab === "panduan" ? (
          <div className="aip-hasil">
            <small>Bonus {jual.name} sejauh ini</small>
            <strong><CountUp value={hitungBonus(jual.nominal, rata)} format={rp} duration={1000} /></strong>
            <p>{rata === null ? "Perkiraan, nilai kerja belum diisi." : `1% dari penjualan, cair ${persenBonus(rata)}%.`}</p>
          </div>
        ) : null}
        {jual && tab === "jual" ? (
          <div className="aip-hasil">
            <small>Penjualan {jual.name}</small>
            <strong><CountUp value={jual.nominal} format={rp} duration={1000} /></strong>
            <p>{jual.closing ? `${bulat(jual.closing)} closing${jual.ulang.count ? ` + ${bulat(jual.ulang.count)} order ulang` : ""}, rata-rata ${rp(jual.nominal / (jual.closing + jual.ulang.count))}. ` : "Belum ada closing di bulan ini. "}<span>{beda(jual.growth.nominal, penjualan?.labelLalu || "bulan lalu")}</span></p>
          </div>
        ) : null}
        {data && cfg ? (
          <div className="aip-hasil">
            {tab === "bot" && team && botStats ? (
              <>
                <small>Admin biasanya membalas dalam</small>
                <strong>{fmtMin(team.medianMin)}</strong>
                <p>Bot: {fmtMin(botStats.medianMin)}. <span>Jam kerja keduanya berbeda.</span></p>
              </>
            ) : (
              <>
                <small>Target balas saat ini</small>
                <strong>{cfg.targetResponseMin} menit</strong>
                <p>Terlambat kalau lewat {cfg.lateMin} menit. <span>Berlaku {hoursText}.</span></p>
              </>
            )}
          </div>
        ) : null}
      </header>

      {error ? <p className="aip-galat" role="alert">{error}</p> : null}

      <div className="prf-bar">
        {tabs.length > 1 ? (
          <div className="aip-tab" role="group" aria-label="Tampilan">
            {tabs.map(([key, text]) => <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}>{text}</button>)}
          </div>
        ) : null}
        {penjual && penjual.length > 1 ? (
          <div className="aip-tab prf-pilih" role="group" aria-label="Pilih admin">
            {penjual.map((a) => <button key={a.userId} type="button" aria-pressed={a.userId === jual?.userId} onClick={() => setPilih(a.userId)}>{a.name}</button>)}
          </div>
        ) : null}
        {tab === "bot" ? (
          <div className="prf-tanggal">
            <input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label="Dari tanggal" />
            <span>sampai</span>
            <input type="date" value={to} min={from} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} aria-label="Sampai tanggal" />
          </div>
        ) : null}
      </div>

      {!data && !penjualan && loading ? <div className="aip-muat"><Loader2 className="animate-spin" size={18} /> Memuat performa…</div> : null}

      {penjualan && jual && tab === "jual" ? (
        <Penjualan key={`${jual.userId}-${penjualan.bulan}`} jual={jual} totalLeads={penjualan.totalLeads} label={penjualan.label} labelLalu={penjualan.labelLalu} namaPenuh={penjualan.namaPenuh} periode={penjualan.bulan === today.slice(0, 7) ? "bulan ini" : penjualan.label} />
      ) : null}

      {penjualan && jual && tab === "nilai" ? (
        <NilaiKerja key={`${jual.userId}-${penjualan.bulan}`} jual={jual} bulan={penjualan.bulan} today={today} bisaIsi={canManage} onSaved={() => load(query)} />
      ) : null}

      {penjualan && jual && tab === "panduan" ? (
        <PanduanBonus nominal={jual.nominal} rata={rata} periode={penjualan.bulan === today.slice(0, 7) ? "bulan ini" : penjualan.label} />
      ) : null}

      {data && cfg && tab === "bot" && data.comparison ? <BotVsAdmin data={data} cfg={cfg} from={from} to={to} /> : null}
      {data && cfg && tab === "sla" && canManage ? <SlaSettings cfg={cfg} onSaved={() => void load(query)} /> : null}
    </section>
  );
}

/** Bulan ini di sebelah bulan lalu, dengan selisihnya. */
function Banding({ jual, label, labelLalu, namaPenuh }: { jual: Jual; label: string; labelLalu: string; namaPenuh: string | null }) {
  const { lalu } = jual;
  const persen = (a: number, b: number) => (b ? (a / b) * 100 : 0);
  const rata = (nominal: number, pesanan: number) => (pesanan ? nominal / pesanan : 0);
  const baris: [string, number, number, (v: number) => string][] = [
    ["Lead dicatat", jual.leads, lalu.leads, bulat],
    ["Berhasil closing", jual.closing, lalu.closing, bulat],
    ["Lead yang jadi closing", persen(jual.closing, jual.leads), persen(lalu.closing, lalu.leads), (v) => `${id(v)}%`],
    ["Penjualan dari closing", jual.nominal - jual.ulang.nominal, lalu.nominal - lalu.ulang.nominal, rp],
    ["Order ulang", jual.ulang.count, lalu.ulang.count, bulat],
    ["Penjualan dari order ulang", jual.ulang.nominal, lalu.ulang.nominal, rp],
    ["Total penjualan", jual.nominal, lalu.nominal, rp],
    ["Rata-rata per pesanan", rata(jual.nominal, jual.closing + jual.ulang.count), rata(lalu.nominal, lalu.closing + lalu.ulang.count), rp],
  ];
  return (
    <section className="aip-blok">
      <h2>Dibanding {labelLalu}</h2>
      {namaPenuh ? <p>Bulan yang masih jalan dibandingkan dengan tanggal yang sama. {namaPenuh} sebulan penuh: <b>{rp(lalu.penuh)}</b>.</p> : null}
      <Tabel
        kolom={["Yang dibandingkan", labelLalu, label, "Selisih"]}
        baris={baris.map(([nama, kini, dulu, tulis]) => {
          const selisih = kini - dulu;
          const teks = tulis(Math.abs(selisih)).replace("%", " poin");
          return {
            key: nama,
            sel: [nama, tulis(dulu), <b key="k">{tulis(kini)}</b>, teks === tulis(0).replace("%", " poin") ? <span key="s" className="redup">Sama</span> : <span key="s" className={selisih > 0 ? "naik" : "turun"}>{selisih > 0 ? "Naik" : "Turun"} {teks}</span>],
          };
        })}
      />
    </section>
  );
}

/** Hasil jualan satu admin sebulan, susunannya sama dengan AI Performance. */
function Penjualan({ jual, totalLeads, periode, label, labelLalu, namaPenuh }: { jual: Jual; totalLeads: number; periode: string; label: string; labelLalu: string; namaPenuh: string | null }) {
  const porsiLead = totalLeads ? (jual.leads / totalLeads) * 100 : 0;
  // Bonus = 1% dari nominal closing (menurut bulan lead masuk) x persen nilai kerja.
  const rata = rataNilai(jual.nilai.hari);
  const angka = (v: number) => <CountUp value={v} format={bulat} />;
  return (
    <>
      <div className="aip-kpi">
        <KpiCard label="Bonus" value={<CountUp value={hitungBonus(jual.nominal, rata)} format={rp} />} icon={<Wallet size={18} />}>
          1% dari penjualan {rp(jual.nominal)}
          <br />{rata === null ? "Perkiraan, nilai kerja belum diisi" : `Nilai kerja ${skor(rata)}, cair ${persenBonus(rata)}%`}
        </KpiCard>
        <KpiCard label="Lead dicatat" value={angka(jual.leads)} icon={<UserPlus size={18} />} porsi={porsiLead}>
          {id(porsiLead)}% dari {bulat(totalLeads)} lead baru
        </KpiCard>
        <KpiCard label="Berhasil closing" value={angka(jual.closing)} icon={<CheckCircle size={18} />} porsi={jual.leads ? (jual.closing / jual.leads) * 100 : 0}>
          {jual.leads ? `${id((jual.closing / jual.leads) * 100)}% dari lead yang dicatat` : "Belum ada lead"}
          {jual.growth.closing !== null ? <><br /><span className={jual.growth.closing > 0 ? "naik" : jual.growth.closing < 0 ? "turun" : undefined}>{beda(jual.growth.closing, labelLalu)}</span></> : null}
        </KpiCard>
        <KpiCard label="Customer di-follow-up" value={angka(jual.followup)} icon={<MessageSquare size={18} />}>
          Yang hasilnya sudah dicatat
        </KpiCard>
      </div>

      {jual.ulang.count ? (
        <p className="prf-info"><b>Termasuk {jual.ulang.count} order ulang, {rp(jual.ulang.nominal)}.</b> Customer yang lead-nya masuk {periode} lalu beli lagi di bulan yang sama. Ikut dihitung ke bonus.</p>
      ) : null}

      <Banding jual={jual} label={label} labelLalu={labelLalu} namaPenuh={namaPenuh} />

      <div className="aip-laporan">
        <ProdukTerjualAi data={jual.produk} periode={periode} penjual={jual.name} />
      </div>
      {jual.produk?.gratis ? (
        <p className="prf-info"><b>{jual.produk.gratis} cover &amp; hanger gratis tidak dihitung.</b> Itu hadiah promo, jadi tidak menambah penjualan dan bonus.</p>
      ) : null}
      {jual.tanpaOrder.closing > 0 ? (
        <p className="prf-info"><b>{jual.tanpaOrder.closing} closing ({rp(jual.tanpaOrder.nominal)}) belum ada barangnya di daftar,</b> karena lead-nya belum disambungkan ke transaksi. Penjualannya tetap dihitung.</p>
      ) : null}

      <details className="aip-catatan">
        <summary>Cara angka ini dihitung</summary>
        Lead dan closing dihitung dari lead yang PIC-nya {jual.name}, menurut tanggal lead masuk. Kalau customer itu beli lagi di bulan yang sama, order ulangnya ikut dihitung. Penjualan hanya harga produk, tanpa ongkir, dan bonus adalah 1% dari angka itu dikali persen nilai kerja (lihat tab Nilai kerja). Follow-up dihitung satu kali per customer.
      </details>
    </>
  );
}

/* ───────────── Nilai kerja (dasar persen bonus) ───────────── */

const TINGKAT: Record<Tingkat, { nama: string; warna: string; arti: string }> = {
  ringan: { nama: "Ringan", warna: "ingat", arti: "poin tinggal setengah" },
  sedang: { nama: "Sedang", warna: "buruk", arti: "poin jadi nol" },
  info: { nama: "Dicatat saja", warna: "", arti: "poin tidak berkurang" },
};
const namaAturan = (key: string) => ATURAN.find((a) => a.key === key)?.nama;

async function kirimNilai(method: "PUT" | "DELETE", url: string, body?: object) {
  const { data: session } = await supabase.auth.getSession();
  const token = session.session?.access_token;
  const res = await fetch(url, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error || `Gagal (HTTP ${res.status})`);
}

function NilaiKerja({ jual, bulan, today, bisaIsi, onSaved }: { jual: Jual; bulan: string; today: string; bisaIsi: boolean; onSaved: () => Promise<void> }) {
  const { hari, pesan } = jual.nilai;
  const akhir = new Date(Date.UTC(Number(bulan.slice(0, 4)), Number(bulan.slice(5)), 0)).toISOString().slice(0, 10);
  const maks = akhir < today ? akhir : today;
  const [tanggal, setTanggal] = useState(maks);
  const form = useRef<HTMLDivElement>(null);
  const bercatatan = hari.filter((h) => h.catatan.length || h.bagus);
  const ubah = (t: string) => {
    setTanggal(t);
    form.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <>
      {bisaIsi ? <PesanForm userId={jual.userId} nama={jual.name} bulan={bulan} awal={pesan?.isi || ""} onSaved={onSaved} /> : pesan ? (
        <section className="aip-blok prf-pesan"><h2>Pesan dari {pesan.dari}</h2><p>{pesan.isi}</p></section>
      ) : null}

      {bisaIsi ? (
        <div ref={form} className="prf-form">
          <NilaiForm key={tanggal} userId={jual.userId} nama={jual.name} tanggal={tanggal} min={`${bulan}-01`} maks={maks} awal={hari.find((h) => h.tanggal === tanggal)} onTanggal={setTanggal} onSaved={onSaved} />
        </div>
      ) : null}

      <section className="aip-blok prf-harian">
        <h2>Nilai per tanggal</h2>
        {hari.length === 0 ? <p>Belum ada hari yang dinilai di bulan ini.</p> : (
          <Tabel
            kolom={["Tanggal", "Nilai", ...ATURAN.map((a) => `${a.nama} (${a.poin})`), ...(bisaIsi ? ["Aksi"] : [])]}
            baris={hari.map((h) => ({
              key: h.tanggal,
              sel: [
                fmtDay(h.tanggal),
                <b key="n">{skor(nilaiHari(h.catatan))}</b>,
                ...ATURAN.map((a) => {
                  const poin = poinAturan(h.catatan, a.key);
                  return poin < a.poin ? <span key={a.key} className={`prf-label ${poin ? "ingat" : "buruk"}`}>{skor(poin)}</span> : skor(poin);
                }),
                ...(bisaIsi ? [<button key="u" type="button" className="prf-kecil" onClick={() => ubah(h.tanggal)} aria-label={`Ubah nilai ${fmtDay(h.tanggal)}`}><Pencil size={14} aria-hidden="true" /> Ubah</button>] : []),
              ],
            }))}
          />
        )}
      </section>

      {bercatatan.length ? (
        <section className="aip-blok">
          <h2>Catatan per tanggal</h2>
          <div className="prf-catatan">
            {bercatatan.map((h, i) => <CatatanHari key={h.tanggal} hari={h} buka={i === 0} />)}
          </div>
        </section>
      ) : null}

      <details className="aip-catatan">
        <summary>Cara nilai ini dihitung</summary>
        Tiap hari kerja mulai dari 100 poin. Catatan Ringan membuat poin aturan itu tinggal setengah, catatan Sedang membuatnya nol. Kalau hari itu tidak ada komplain, poin Urus komplain tetap penuh. Hari yang belum dinilai tidak ikut dihitung. Rata-rata sebulan menentukan bonus: 90 ke atas cair 100%, 80 ke atas cair 85%, 70 ke atas cair 70%, di bawah 70 tidak cair.
      </details>
    </>
  );
}

/** Pecah isi catatan menjadi baris berlabel; baris yang diawali "Dampak:" atau "Contoh kalimat:" jadi bagian sendiri. */
function bagianCatatan(c: CatatanNilai): [string, string][] {
  const hasil: [string, string][] = [];
  for (const [label, teks] of [["Kejadian", c.kejadian], ["Arahan", c.arahan]]) {
    let kini = label;
    for (const baris of teks.split("\n")) {
      const cocok = /^(Dampak|Contoh)(?: kalimat)?:\s*(.*)$/i.exec(baris);
      if (cocok) kini = cocok[1][0].toUpperCase() + cocok[1].slice(1).toLowerCase();
      const isi = cocok ? cocok[2] : baris;
      const akhir = hasil[hasil.length - 1];
      if (akhir?.[0] === kini) akhir[1] += `\n${isi}`;
      else if (isi.trim()) hasil.push([kini, isi]);
    }
  }
  return hasil;
}

/** Satu tanggal: ringkasannya selalu terlihat, rincian catatan dibuka dengan klik. */
function CatatanHari({ hari: h, buka }: { hari: NilaiHari; buka: boolean }) {
  const ringkas = (
    <>
      <span className="isi"><b>{fmtDay(h.tanggal)}</b>{h.bagus ? <small><CheckCircle size={15} aria-label="Sudah bagus" /> {h.bagus}</small> : null}</span>
      <span className="skor"><small>Nilai</small><b>{skor(nilaiHari(h.catatan))}</b></span>
    </>
  );
  if (!h.catatan.length) return <div className="prf-hariini"><div className="kepala">{ringkas}</div></div>;
  return (
    <details className="prf-hariini" open={buka}>
      <summary className="kepala">{ringkas}<span className="buka">{h.catatan.length} catatan <ChevronDown size={16} aria-hidden="true" /></span></summary>
      {h.catatan.map((c, i) => (
        <article key={i} className={TINGKAT[c.tingkat].warna}>
          <h3>{c.judul}</h3>
          <p className="ket"><span className={`prf-label ${TINGKAT[c.tingkat].warna}`}>{TINGKAT[c.tingkat].nama}</span> {c.aturan ? `${namaAturan(c.aturan)}, ${TINGKAT[c.tingkat].arti}` : "Poin tidak berkurang"}</p>
          <dl>{bagianCatatan(c).map(([label, isi], n) => <div key={n}><dt>{label}</dt><dd>{isi}</dd></div>)}</dl>
        </article>
      ))}
    </details>
  );
}

/** Status simpan yang dipakai dua form di bawah. */
function useSimpan(onSaved: () => Promise<void>) {
  const [sibuk, setSibuk] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const jalan = async (kerja: () => Promise<void>, sukses: string) => {
    setSibuk(true);
    setMsg(null);
    try {
      await kerja();
      setMsg({ ok: true, text: sukses });
      void onSaved();
      return true;
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Gagal menyimpan." });
      return false;
    } finally {
      setSibuk(false);
    }
  };
  return { sibuk, msg, setMsg, jalan };
}

function PesanForm({ userId, nama, bulan, awal, onSaved }: { userId: string; nama: string; bulan: string; awal: string; onSaved: () => Promise<void> }) {
  const [pesan, setPesan] = useState(awal);
  const { sibuk, msg, jalan } = useSimpan(onSaved);
  return (
    <section className="aip-blok">
      <h2>Pesan untuk {nama}</h2>
      <p>Tampil paling atas di layar {nama} selama bulan ini. Kosongkan kalau tidak perlu.</p>
      <div className="prf-isian satu">
        <textarea rows={3} maxLength={1000} value={pesan} onChange={(e) => setPesan(e.target.value)} aria-label={`Pesan untuk ${nama}`} />
      </div>
      <div className="prf-simpan">
        <button type="button" className="prf-utama" disabled={sibuk || pesan.trim() === awal} onClick={() => void jalan(() => kirimNilai("PUT", "/api/ops/performa/nilai", { userId, bulan, pesan }), "Pesan tersimpan.")}>Simpan pesan</button>
        <span role="status" className={msg ? (msg.ok ? "naik" : "turun") : undefined}>{msg?.text}</span>
      </div>
    </section>
  );
}

/** Isi nilai satu hari: tanpa catatan = 100, tiap catatan mengurangi poin aturannya. */
function NilaiForm({ userId, nama, tanggal, min, maks, awal, onTanggal, onSaved }: { userId: string; nama: string; tanggal: string; min: string; maks: string; awal?: NilaiHari; onTanggal: (t: string) => void; onSaved: () => Promise<void> }) {
  const [catatan, setCatatan] = useState<CatatanNilai[]>(awal?.catatan || []);
  const [bagus, setBagus] = useState(awal?.bagus || "");
  const { sibuk, msg, setMsg, jalan } = useSimpan(onSaved);
  const ganti = (i: number, isi: Partial<CatatanNilai>) => {
    setMsg(null);
    setCatatan(catatan.map((c, n) => (n === i ? { ...c, ...isi } : c)));
  };
  const hapusHari = async () => {
    if (!window.confirm(`Hapus nilai ${nama} untuk ${fmtDay(tanggal)}? Catatan hari itu ikut terhapus dan tidak bisa dikembalikan.`)) return;
    const ok = await jalan(() => kirimNilai("DELETE", `/api/ops/performa/nilai?userId=${userId}&tanggal=${tanggal}`), "Nilai tanggal ini dihapus.");
    if (ok) {
      setCatatan([]);
      setBagus("");
    }
  };

  return (
    <section className="aip-blok">
      <div className="prf-kepala">
        <div><h2>Isi nilai {nama}</h2><p className="redup">{awal ? "Tanggal ini sudah dinilai, bisa diubah." : "Tanggal ini belum dinilai. Kalau tidak ada masalah, langsung simpan."}</p></div>
        <span className="prf-nilai"><small>Nilai</small> <b>{skor(nilaiHari(catatan))}</b></span>
      </div>
      <div className="prf-isian isi">
        <label>
          <span>Tanggal</span>
          <input type="date" value={tanggal} min={min} max={maks} onChange={(e) => e.target.value >= min && e.target.value <= maks && onTanggal(e.target.value)} />
          <small>{fmtDay(tanggal)}</small>
        </label>
        <label>
          <span>Yang sudah bagus (boleh kosong)</span>
          <textarea rows={2} maxLength={1000} value={bagus} onChange={(e) => { setMsg(null); setBagus(e.target.value); }} />
        </label>
      </div>

      {catatan.map((c, i) => (
        <fieldset key={i} className="prf-satu">
          <legend>Catatan {i + 1}</legend>
          <div className="prf-isian isi">
            <label>
              <span>Tingkat</span>
              <select value={c.tingkat} onChange={(e) => { const tingkat = e.target.value as Tingkat; ganti(i, { tingkat, aturan: tingkat === "info" ? "" : c.aturan || ATURAN[0].key }); }}>
                {(Object.keys(TINGKAT) as Tingkat[]).map((t) => <option key={t} value={t}>{TINGKAT[t].nama}: {TINGKAT[t].arti}</option>)}
              </select>
            </label>
            {c.tingkat !== "info" ? (
              <label>
                <span>Aturan yang kena</span>
                <select value={c.aturan} onChange={(e) => ganti(i, { aturan: e.target.value })}>
                  {ATURAN.map((a) => <option key={a.key} value={a.key}>{a.nama} ({a.poin} poin)</option>)}
                </select>
              </label>
            ) : null}
          </div>
          <div className="prf-isian satu">
            <label><span>Judul</span><input value={c.judul} maxLength={160} placeholder="Contoh: Lead telat dicatat" onChange={(e) => ganti(i, { judul: e.target.value })} /></label>
            <label><span>Kejadian</span><textarea rows={3} maxLength={2000} placeholder="Apa yang terjadi. Akibatnya tulis di baris baru: Dampak: ..." value={c.kejadian} onChange={(e) => ganti(i, { kejadian: e.target.value })} /></label>
            <label><span>Arahan (boleh kosong)</span><textarea rows={2} maxLength={1000} placeholder="Yang harus dilakukan. Contohnya di baris baru: Contoh kalimat: ..." value={c.arahan} onChange={(e) => ganti(i, { arahan: e.target.value })} /></label>
          </div>
          <button type="button" className="prf-kecil" onClick={() => { setMsg(null); setCatatan(catatan.filter((_, n) => n !== i)); }}><Trash2 size={14} aria-hidden="true" /> Buang catatan ini</button>
        </fieldset>
      ))}

      <div className="prf-simpan">
        <button type="button" className="prf-kecil besar" onClick={() => { setMsg(null); setCatatan([...catatan, { aturan: "tugas", tingkat: "ringan", judul: "", kejadian: "", arahan: "" }]); }}><Plus size={16} aria-hidden="true" /> Tambah catatan</button>
        <button type="button" className="prf-utama" disabled={sibuk} onClick={() => void jalan(() => kirimNilai("PUT", "/api/ops/performa/nilai", { userId, tanggal, catatan, bagus }), `Nilai ${fmtDay(tanggal)} tersimpan.`)}>
          {sibuk ? "Menyimpan…" : "Simpan nilai"}
        </button>
        {awal ? <button type="button" className="prf-kecil besar" disabled={sibuk} onClick={() => void hapusHari()}><Trash2 size={16} aria-hidden="true" /> Hapus nilai tanggal ini</button> : null}
        <span role="status" className={msg ? (msg.ok ? "naik" : "turun") : undefined}>{msg?.text}</span>
      </div>
    </section>
  );
}

/* ───────────── Bot vs Admin (Owner/Leader) ───────────── */

function BotVsAdmin({ data, cfg, from, to }: { data: Data; cfg: Config; from: string; to: string }) {
  const c = data.comparison!;
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");

  /** PDF untuk Ardo: dibuat server dari data yang sama dengan halaman ini, mengikuti rentang tanggal terpilih. */
  async function exportPdf() {
    setExporting(true);
    setExportError("");
    try {
      const { data: session } = await supabase.auth.getSession();
      const token = session.session?.access_token;
      const res = await fetch(`/api/ops/performa/report?from=${from}&to=${to}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!res.ok) {
        const payload = await res.json().catch(() => null);
        throw new Error(payload?.error || `Gagal membuat PDF (${res.status})`);
      }
      const blob = await res.blob();
      const match = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = match?.[1] || "Perbandingan-Respons-Bot-vs-Admin-SAMAQU.pdf";
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setExportError(e instanceof Error ? e.message : "Export PDF gagal.");
    } finally {
      setExporting(false);
    }
  }

  /** "62 dari 73 (85%)" */
  const within = (n: number, total: number) => (total ? `${n} dari ${total} (${Math.round((n / total) * 100)}%)` : "Belum ada");
  /** "12 lead, 3 closing" */
  const leadText = (l: LeadCount) => `${l.total} lead, ${l.closing} closing`;
  const kartu = (nama: string, icon: React.ReactNode, median: number | null, ket: string, baris: [string, string][], catatan: string) => (
    <section className="aip-blok prf-banding">
      <div className="prf-kepala"><h2>{nama}</h2><span className="ikon" aria-hidden="true">{icon}</span></div>
      <strong>{fmtMin(median)}</strong>
      <p>{ket}</p>
      <dl>{baris.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <small>{catatan}</small>
    </section>
  );

  return (
    <>
      {exportError ? <p className="aip-galat" role="alert">{exportError}</p> : null}
      <div className="prf-dua">
        {kartu("Bot WhatsApp", <Zap size={19} />, c.bot.medianMin, "Waktu balas bot pada umumnya", [
          ["Chat dibalas", String(c.bot.count)],
          ["Dibalas dalam 1 menit", within(c.bot.within1Min, c.bot.count)],
          ["Dibalas dalam 10 menit", within(c.bot.within10Min, c.bot.count)],
          ["Paling lama", fmtMin(c.bot.maxMin)],
          ...(c.leads ? [["Lead dicatat", leadText(c.leads.bot)] as [string, string]] : []),
        ], "Malam dan Minggu ikut dihitung karena bot memang bekerja di jam itu.")}
        {kartu("Admin, gabungan tim", <Users size={19} />, c.team.medianMin, "Waktu balas admin pada umumnya", [
          ["Chat dibalas lewat panel", String(c.team.count)],
          ["Dibalas dalam 1 menit", within(c.team.within1Min, c.team.count)],
          ["Dibalas dalam 10 menit", within(c.team.within10Min, c.team.count)],
          ["Paling lama", fmtMin(c.team.maxMin)],
          ["Tepat waktu", c.team.slaPct === null ? "Belum ada" : `${id(c.team.slaPct)}%`],
          ["Dibalas lewat HP, waktu tidak tercatat", String(c.team.viaPhone)],
          ...(c.leads ? [["Lead dicatat", leadText(c.leads.team)] as [string, string]] : []),
        ], "Dihitung dalam menit kerja, jam operasional saja.")}
      </div>

      <section className="aip-blok prf-pdf">
        <div><h2>Ringkasan untuk Ardo</h2><p>Satu PDF berisi perbandingan bot dan admin, tanpa nama per orang. Mengikuti tanggal di atas.</p></div>
        <button type="button" className="prf-utama" onClick={() => void exportPdf()} disabled={exporting}>
          {exporting ? <Loader2 size={17} className="animate-spin" /> : <FileDown size={17} />} {exporting ? "Membuat PDF…" : "Unduh PDF"}
        </button>
      </section>

      {c.admins && c.admins.length > 0 ? (
        <section className="aip-blok">
          <h2>Per admin</h2>
          <p>Admin yang sering membalas dari HP angkanya terlihat kecil, karena waktunya tidak tercatat.</p>
          <Tabel
            kolom={["Admin", "Ditangani", "Dibalas", "Lewat HP", "Rata-rata balas", "Terlambat", "Tepat waktu", "Lead", "Closing"]}
            baris={c.admins.map((a) => ({
              key: a.userId,
              sel: [a.name, a.perf.handled, a.perf.finished, a.perf.viaPhone, fmtMin(a.perf.avgResponseMin), <Terlambat key="t" n={a.perf.late} />, <Capaian key="c" pct={a.perf.slaPct} />, a.leads ? a.leads.total : "-", a.leads ? a.leads.closing : "-"],
            }))}
          />
        </section>
      ) : null}

      <details className="aip-catatan">
        <summary>Cara angka ini dihitung</summary>
        Bot dan admin bekerja di jam berbeda: bot membalas malam dan Minggu, admin membalas {daysText(cfg.opDays)} {cfg.openTime.replace(":", ".")} sampai {cfg.closeTime.replace(":", ".")}. Angkanya untuk gambaran umum, bukan lomba di chat yang sama. Beberapa pesan beruntun dari pelanggan dihitung satu kali. Rincian per admin hanya tampil di halaman ini untuk Owner dan Leader. Data admin dihitung mulai {fullDay(cfg.effectiveFrom)}, data bot memakai seluruh periode. Chat yang masih menunggu saat ini: {c.unanswered}.{c.leads ? ` Lead dihitung dari kolom PIC: "Agent" = bot, nama admin = admin. ${c.leads.unassigned} lead tanpa PIC belum dihitung ke siapa pun.` : ""}
      </details>
    </>
  );
}

/* ───────────── Pengaturan SLA (Owner/Leader) ───────────── */

function SlaSettings({ cfg, onSaved }: { cfg: Config; onSaved: () => void }) {
  const [f, setF] = useState<Config>(cfg);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => setF(cfg), [cfg]);

  const num = (key: "targetResponseMin" | "warningMin" | "lateMin" | "queueAlertThreshold", text: string, hint: string) => (
    <label>
      <span>{text}</span>
      <input type="number" inputMode="numeric" min={1} value={f[key]} onChange={(e) => setF({ ...f, [key]: Number(e.target.value) })} />
      <small>{hint}</small>
    </label>
  );

  async function save() {
    setSaving(true);
    setMsg(null);
    try {
      const { data: session } = await supabase.auth.getSession();
      const token = session.session?.access_token;
      const res = await fetch("/api/ops/performa", {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(f),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || `Gagal (HTTP ${res.status})`);
      setMsg({ ok: true, text: "Tersimpan dan langsung dipakai." });
      onSaved();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Gagal menyimpan." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="prf-atur">
      <section className="aip-blok">
        <h2>Batas waktu balas</h2>
        <p>Dipakai untuk semua hitungan dan warna waktu tunggu di Inbox. Hanya Owner dan Leader yang bisa mengubah.</p>
        <div className="prf-isian tiga">
          {num("targetResponseMin", "Target (menit)", "Dibalas sebelum ini = tepat waktu")}
          {num("warningMin", "Hampir terlambat (menit)", "Lewat ini, warnanya jadi kuning")}
          {num("lateMin", "Terlambat (menit)", "Lewat ini, warnanya jadi merah")}
        </div>
      </section>

      <section className="aip-blok">
        <h2>Jam operasional</h2>
        <p>Chat di luar hari dan jam ini tidak masuk hitungan tepat waktu.</p>
        <div className="prf-hari" role="group" aria-label="Hari operasional">
          {DAY_NAMES.map((name, d) => {
            const on = f.opDays.includes(d);
            return (
              <button key={name} type="button" aria-pressed={on} aria-label={DAY_LONG[d]} onClick={() => setF({ ...f, opDays: on ? f.opDays.filter((x) => x !== d) : [...f.opDays, d].sort((a, b) => a - b) })}>
                {name}
              </button>
            );
          })}
        </div>
        <div className="prf-isian">
          <div><span>Buka</span><TimeField label="Jam buka" value={f.openTime} onChange={(v) => setF({ ...f, openTime: v })} /></div>
          <div><span>Tutup</span><TimeField label="Jam tutup" value={f.closeTime} onChange={(v) => setF({ ...f, closeTime: v })} /></div>
        </div>
        <label className="prf-saklar">
          <span><b>Hitung juga chat di luar jam operasional</b><small>Sebaiknya mati, supaya chat malam yang dijawab bot tidak menurunkan angka admin.</small></span>
          <input type="checkbox" role="switch" checked={f.countOutsideHours} onChange={(e) => setF({ ...f, countOutsideHours: e.target.checked })} />
        </label>
      </section>

      <section className="aip-blok">
        <h2>Lainnya</h2>
        <div className="prf-isian tiga">
          <label>
            <span>Aturan berlaku mulai</span>
            <input type="date" value={f.effectiveFrom} onChange={(e) => e.target.value && setF({ ...f, effectiveFrom: e.target.value })} />
            <small>Chat sebelum tanggal ini tidak dihitung untuk admin. Data bot tetap penuh.</small>
          </label>
          {num("queueAlertThreshold", "Peringatan antrean (chat)", "Peringatan muncul kalau chat menunggu sebanyak ini")}
          <label>
            <span>Nama pengaturan</span>
            <input value={f.name} maxLength={60} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </label>
        </div>
      </section>

      <div className="prf-simpan">
        <button type="button" className="prf-utama" onClick={() => void save()} disabled={saving}>
          {saving ? <Loader2 size={17} className="animate-spin" /> : null} {saving ? "Menyimpan…" : "Simpan"}
        </button>
        <span role="status" className={msg ? (msg.ok ? "naik" : "turun") : undefined}>{msg ? msg.text : "Langsung dipakai untuk hitungan berikutnya."}</span>
      </div>
    </div>
  );
}
