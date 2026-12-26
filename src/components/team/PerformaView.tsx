"use client";

/**
 * Halaman "Performa Admin": kecepatan respons chat WhatsApp + SLA.
 * Desainnya satu keluarga dengan AI Performance: memakai kelas `.aip-*` (`ai-performance.css`) dan warna `.tp`;
 * yang khusus halaman ini ada di `performa.css`.
 *  - Tab "Penjualan": closing dan nominal sebulan; admin biasa hanya miliknya, Owner/Leader bisa memilih admin.
 *  - Tab "Performa saya": SETIAP peran hanya melihat data dirinya sendiri (dijaga di server, /api/ops/performa).
 *  - Tab "Bot vs Admin" dan "Pengaturan SLA": hanya Owner dan Leader (ringkasan gabungan tanpa nama per orang).
 * Rumus ada di lib/sla.ts.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle, FileDown, Gauge, Loader2, MessageSquare, RefreshCw, Timer, UserPlus, Users, Zap } from "lucide-react";
import CountUp from "@/components/admin/CountUp";
import ProdukTerjualAi, { type ProdukTerjualData } from "@/components/ai-performance/ProdukTerjualAi";
import PemandanganBanner from "@/components/ops/PemandanganBanner";
import { supabase } from "@/lib/supabase";
import { wibDay } from "@/lib/absensi";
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
interface Waiting {
  sender: string;
  name: string;
  startAt: string;
  waitMin: number;
  inHours: boolean;
  level: "ok" | "warning" | "late" | "luar-jam";
}
interface Jual {
  userId: string;
  name: string;
  leads: number;
  closing: number;
  nominal: number;
  tanpaOrder: number;
  growth: { closing: number | null; nominal: number | null };
  followup: number;
  produk: ProdukTerjualData | null;
}
interface Data {
  /** Hanya ada kalau diminta per bulan (tab Penjualan). */
  penjualan: { label: string; totalLeads: number; admins: Jual[] } | null;
  range: { from: string; to: string };
  config: Config;
  canManage: boolean;
  me: { name: string; email: string };
  perf: Perf;
  /** Lead yang PIC-nya pemanggil (null = gagal dibaca). */
  leads: LeadCount | null;
  daily: { day: string; perf: Perf }[];
  waiting: Waiting[];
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
const bulat = (v: number) => Math.round(v).toLocaleString("id-ID");
/** "Naik 12,5% dari bulan lalu"; kosong kalau tidak ada pembanding. */
const beda = (v: number | null) => (v === null ? "" : v === 0 ? "Sama dengan bulan lalu" : `${v > 0 ? "Naik" : "Turun"} ${id(Math.abs(v))}% dari bulan lalu`);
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
const shortTime = (value: string) =>
  new Date(value).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Jakarta" });

/** 6281234567890 → 0812-3456-7890 */
function fmtPhone(s: string): string {
  const digits = String(s).replace(/\D/g, "");
  const local = digits.startsWith("62") ? `0${digits.slice(2)}` : digits;
  return local.length > 8 ? `${local.slice(0, 4)}-${local.slice(4, 8)}-${local.slice(8)}` : local;
}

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
  const [tab, setTab] = useState<"jual" | "saya" | "bot" | "sla">("jual");
  const [month, setMonth] = useState(today.slice(0, 7));
  const [pilih, setPilih] = useState("");
  const [raw, setData] = useState<Data | null>(null);
  // Tab Penjualan memakai data sebulan, tab lain memakai rentang tanggal: data milik tab lain tidak ditampilkan.
  const data = raw && (tab === "jual") === Boolean(raw.penjualan) ? raw : null;
  const query = tab === "jual" ? `month=${month}` : `from=${from}&to=${to}`;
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
      setData(json as Data);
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
  const perf = data?.perf;
  const canManage = raw?.canManage === true;
  const penjual = data?.penjualan?.admins;
  const jual = penjual?.find((a) => a.userId === pilih) || penjual?.[0];
  const hoursText = cfg ? `${daysText(cfg.opDays)} ${cfg.openTime.replace(":", ".")} sampai ${cfg.closeTime.replace(":", ".")}` : "";
  const tabs: [typeof tab, string][] = [["jual", "Penjualan"], ["saya", "Performa saya"], ...(canManage ? ([["bot", "Bot dan admin"], ["sla", "Atur target"]] as [typeof tab, string][]) : [])];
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
              <p>{tab === "sla" ? "Target balas chat WhatsApp" : tab === "jual" ? `Hasil penjualan, ${data?.penjualan?.label || month}` : periodLabel(from, to)}</p>
            </div>
          </div>
          {tab !== "sla" ? (
            <div className="aip-alat">
              {tab === "jual" ? <input type="month" value={month} max={today.slice(0, 7)} onChange={(e) => setMonth(e.target.value || today.slice(0, 7))} aria-label="Pilih bulan" /> : (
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
        {data && cfg && perf ? (
          <div className="aip-hasil">
            {tab === "jual" ? (
              jual ? (
                <>
                  <small>Penjualan {jual.name}</small>
                  <strong><CountUp value={jual.nominal} format={rp} duration={1000} /></strong>
                  <p>{jual.closing ? `${bulat(jual.closing)} closing, rata-rata ${rp(jual.nominal / jual.closing)}. ` : "Belum ada closing di bulan ini. "}<span>{beda(jual.growth.nominal)}</span></p>
                </>
              ) : null
            ) : tab === "saya" ? (
              <>
                <small>{data.me.name ? `${data.me.name}, chat yang kamu balas tepat waktu` : "Chat yang kamu balas tepat waktu"}</small>
                <strong>{perf.slaPct === null ? "Belum ada" : <CountUp value={perf.slaPct} format={(n) => `${id(n)}%`} duration={1000} />}</strong>
                <p>{perf.measured ? `Dari ${perf.measured} chat yang waktunya tercatat. ` : "Belum ada chat yang waktunya tercatat. "}<span>Target dibalas dalam {cfg.targetResponseMin} menit.</span></p>
              </>
            ) : tab === "bot" && team && botStats ? (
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
        {tab === "jual" && penjual && penjual.length > 1 ? (
          <div className="aip-tab prf-pilih" role="group" aria-label="Pilih admin">
            {penjual.map((a) => <button key={a.userId} type="button" aria-pressed={a.userId === jual?.userId} onClick={() => setPilih(a.userId)}>{a.name}</button>)}
          </div>
        ) : null}
        {tab === "saya" || tab === "bot" ? (
          <div className="prf-tanggal">
            <input type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label="Dari tanggal" />
            <span>sampai</span>
            <input type="date" value={to} min={from} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} aria-label="Sampai tanggal" />
          </div>
        ) : null}
      </div>

      {!data && loading ? <div className="aip-muat"><Loader2 className="animate-spin" size={18} /> Memuat performa…</div> : null}

      {data?.penjualan && cfg && perf && jual ? (
        <Penjualan key={jual.userId} jual={jual} perf={data.comparison?.admins?.find((a) => a.userId === jual.userId)?.perf || perf} totalLeads={data.penjualan.totalLeads} periode={data.range.from.startsWith(today.slice(0, 7)) ? "bulan ini" : data.penjualan.label} mulai={cfg.effectiveFrom} />
      ) : null}

      {data && cfg && perf && tab === "saya" ? (
        <>
          {today < cfg.effectiveFrom ? (
            <p className="prf-info">Hitungan performa admin <b>mulai {fullDay(cfg.effectiveFrom)}</b>. Chat sebelum tanggal itu tidak dihitung, jadi angkanya masih kosong.</p>
          ) : null}
          <div className="aip-kpi">
            <KpiCard label="Chat ditangani" value={<CountUp value={perf.handled} format={(n) => String(Math.round(n))} />} icon={<MessageSquare size={18} />} porsi={perf.handled ? (perf.finished / perf.handled) * 100 : 0}>
              {perf.finished} sudah dibalas, {perf.pending} menunggu
            </KpiCard>
            <KpiCard label="Rata-rata balas" value={fmtMin(perf.avgResponseMin)} icon={<Timer size={18} />}>
              {perf.viaPhone > 0 ? `${perf.viaPhone} chat dibalas lewat HP, waktunya tidak tercatat` : "Dari balasan lewat panel"}
            </KpiCard>
            <KpiCard label="Terlambat" value={<span className={perf.late > 0 ? "turun" : undefined}>{perf.late}</span>} icon={<AlertTriangle size={18} />}>
              Lewat {cfg.lateMin} menit. {perf.warning} lagi hampir terlambat
            </KpiCard>
            {data.leads ? (
              <KpiCard label="Lead dicatat" value={<CountUp value={data.leads.total} format={(n) => String(Math.round(n))} />} icon={<UserPlus size={18} />} porsi={data.leads.total ? (data.leads.closing / data.leads.total) * 100 : 0}>
                {data.leads.closing} jadi closing{data.leads.total ? ` (${id((data.leads.closing / data.leads.total) * 100)}%)` : ""}
              </KpiCard>
            ) : null}
          </div>

          {data.waiting.length > 0 ? (
            <section className="aip-blok">
              <h2>{data.waiting.length} chat menunggu balasan kamu</h2>
              <p>Yang paling lama ada di atas. Sudah dijawab dari HP? Buka chatnya, lalu tekan <b>Sudah dibalas di HP</b>.</p>
              <ul className="prf-tunggu">
                {data.waiting.map((w) => (
                  <li key={`${w.sender}-${w.startAt}`}>
                    <a href={`/panel-admin/inbox-wa?chat=${w.sender}`}>
                      <span className="foto" aria-hidden="true">{(w.name || "?").slice(0, 1).toUpperCase()}</span>
                      <span className="nama"><b>{w.name || "Tanpa nama"}</b><small>{fmtPhone(w.sender)}, masuk {shortTime(w.startAt)}</small></span>
                      <span className={`prf-label ${w.level === "late" ? "buruk" : w.level === "warning" ? "ingat" : w.level === "ok" ? "baik" : ""}`}>
                        {w.level === "luar-jam" ? "Di luar jam kerja" : `Menunggu ${fmtMin(w.waitMin)}`}
                      </span>
                      <ArrowRight size={17} aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {data.daily.length > 0 ? <Trend daily={data.daily} /> : null}

          <section className="aip-blok">
            <h2>Rincian per hari</h2>
            {data.daily.length === 0 ? (
              <p>Belum ada chat yang kamu tangani di rentang tanggal ini.</p>
            ) : (
              <Tabel
                kolom={["Tanggal", "Ditangani", "Dibalas", "Lewat HP", "Rata-rata balas", "Terlambat", "Tepat waktu"]}
                baris={data.daily.map((d) => ({
                  key: d.day,
                  sel: [fmtDay(d.day), d.perf.handled, d.perf.finished, d.perf.viaPhone, fmtMin(d.perf.avgResponseMin), <Terlambat key="t" n={d.perf.late} />, <Capaian key="c" pct={d.perf.slaPct} />],
                }))}
              />
            )}
          </section>

          <details className="aip-catatan">
            <summary>Cara angka ini dihitung</summary>
            Tepat waktu hanya dihitung untuk chat yang masuk di jam operasional ({hoursText}), dan waktu tunggunya memakai menit kerja. Chat di luar jam itu tetap tercatat, tapi tidak masuk hitungan. Balasan dari HP (lewat tombol &quot;Sudah dibalas di HP&quot;) dihitung sudah dibalas, tapi jamnya tidak diketahui sehingga tidak masuk rata-rata dan tepat waktu. Beberapa pesan beruntun dari pelanggan dihitung satu kali. Chat yang menunggu lebih dari 24 jam dianggap tidak perlu dibalas. Aturan ini berlaku mulai {fullDay(cfg.effectiveFrom)}.
          </details>
        </>
      ) : null}

      {data && cfg && tab === "bot" && data.comparison ? <BotVsAdmin data={data} cfg={cfg} from={from} to={to} /> : null}
      {data && cfg && tab === "sla" && canManage ? <SlaSettings cfg={cfg} onSaved={() => void load(query)} /> : null}
    </section>
  );
}

/** Di bawah ini persen tepat waktu menyesatkan (sebagian besar balasan lewat HP tidak tercatat jamnya). */
const MIN_CHAT = 20;

/** Hasil jualan satu admin sebulan, susunannya sama dengan AI Performance. */
function Penjualan({ jual, perf, totalLeads, periode, mulai }: { jual: Jual; perf: Perf; totalLeads: number; periode: string; mulai: string }) {
  const porsiLead = totalLeads ? (jual.leads / totalLeads) * 100 : 0;
  const tepat = perf.measured >= MIN_CHAT ? perf.slaPct : null;
  const angka = (v: number) => <CountUp value={v} format={bulat} />;
  return (
    <>
      <div className="aip-kpi">
        <KpiCard label="Lead dipegang" value={angka(jual.leads)} icon={<UserPlus size={18} />} porsi={porsiLead}>
          {id(porsiLead)}% dari {bulat(totalLeads)} lead baru
        </KpiCard>
        <KpiCard label="Berhasil closing" value={angka(jual.closing)} icon={<CheckCircle size={18} />} porsi={jual.leads ? (jual.closing / jual.leads) * 100 : 0}>
          {jual.leads ? `${id((jual.closing / jual.leads) * 100)}% dari lead yang dipegang` : "Belum ada lead"}
          {jual.growth.closing !== null ? <><br /><span className={jual.growth.closing > 0 ? "naik" : jual.growth.closing < 0 ? "turun" : undefined}>{beda(jual.growth.closing)}</span></> : null}
        </KpiCard>
        <KpiCard label="Customer di-follow-up" value={angka(jual.followup)} icon={<MessageSquare size={18} />}>
          Yang hasilnya sudah dicatat
        </KpiCard>
        <KpiCard label="Chat dibalas tepat waktu" value={tepat === null ? "Belum cukup data" : `${id(tepat)}%`} icon={<Timer size={18} />} porsi={tepat ?? undefined}>
          {tepat === null ? `Baru ${perf.measured} chat yang jam balasnya tercatat, minimal ${MIN_CHAT}` : `Dari ${bulat(perf.measured)} chat yang jam balasnya tercatat`}
        </KpiCard>
      </div>

      <div className="aip-laporan">
        <ProdukTerjualAi data={jual.produk} periode={periode} penjual={jual.name} />
      </div>
      {jual.tanpaOrder > 0 ? (
        <p className="prf-info"><b>{jual.tanpaOrder} closing belum tersambung ke nomor pesanan.</b> Penjualannya tetap dihitung, tapi barangnya tidak ada di daftar produk.</p>
      ) : null}

      <details className="aip-catatan">
        <summary>Cara angka ini dihitung</summary>
        Lead dan closing dihitung dari lead yang PIC-nya {jual.name}, menurut tanggal lead masuk. Rumusnya sama dengan AI Performance. Penjualan hanya harga produk, tanpa ongkir. Follow-up dihitung satu kali per customer. Chat tepat waktu dihitung mulai {fullDay(mulai)}, dan balasan dari HP tidak ikut karena jamnya tidak tercatat.
      </details>
    </>
  );
}

/** Diagram batang per hari: tinggi = chat ditangani, bagian merah = terlambat. */
function Trend({ daily }: { daily: Data["daily"] }) {
  const rows = [...daily].reverse().slice(-14);
  const max = Math.max(1, ...rows.map((d) => d.perf.handled));
  return (
    <section className="aip-blok">
      <div className="prf-kepala">
        <h2>Chat ditangani per hari</h2>
        <span className="prf-legenda"><i /> Ditangani <i className="telat" /> Terlambat</span>
      </div>
      <div className="prf-grafik">
        {rows.map((d) => {
          const p = dayParts(d.day);
          return (
            <div key={d.day} title={`${fmtDay(d.day)}: ${d.perf.handled} ditangani, ${d.perf.late} terlambat`}>
              <b>{d.perf.handled}</b>
              <span style={{ height: `${Math.max(4, (d.perf.handled / max) * 130)}px` }}>
                {d.perf.late > 0 ? <i style={{ height: `${Math.min(100, (d.perf.late / Math.max(1, d.perf.handled)) * 100)}%` }} /> : null}
              </span>
              <small>{DAY_NAMES[p.dow]} {p.date}</small>
            </div>
          );
        })}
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
