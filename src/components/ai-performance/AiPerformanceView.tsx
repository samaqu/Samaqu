"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle, Loader2, MessageSquare, RefreshCw, Sparkles, Users, Wallet } from "lucide-react";
import { opsGet } from "@/app/(internal)/panel-admin/panel-api";
import { isAdminHours } from "@/lib/admin-hours";
import FollowupAgentCard from "@/components/ai-performance/FollowupAgentCard";
import PemandanganBanner from "@/components/ops/PemandanganBanner";
import RestockCard from "@/components/ai-performance/RestockCard";
import ProdukTerjualAi, { type ProdukTerjualData } from "@/components/ai-performance/ProdukTerjualAi";
import CountUp from "@/components/admin/CountUp";
import PromoFchSection, { type PromoFchData } from "@/components/ops/laporan/PromoFchSection";
import "@/components/ops/tema-panel.css";
import "./ai-performance.css";
import { hitungBonus } from "@/lib/nilai-kerja";

type Stats = {
  conversations: number;
  messages: number;
  handled: number;
  needsAdmin: number;
  aiHandled: number;
  aiShare: number;
  needsAdminShare: number;
  leads: number;
  leadsFromChat: number;
  leadsFromChatShare: number;
  closing: number;
  /** Closing + order ulang. */
  nominal: number;
  /** Customer dari lead bulan itu yang beli lagi di bulan yang sama. */
  ulang: { count: number; nominal: number };
  /** Pesan masuk per jam WIB (indeks 0-23) dan per hari (indeks 0 = Minggu). */
  chatRamai?: { perJam: number[]; perHari: number[]; total: number };
  handledRate: number;
  closingRate: number;
  /** Hanya ada pada bulan terpilih; null/kosong = belum termuat. */
  produkTerjual?: ProdukTerjualData | null;
  /** Cover & hanger dari order closing AI (kartu Rincian Biaya Free Gift versi AI). Hanya bulan terpilih. */
  promoCover?: PromoFchData | null;
  growth: {
    conversations: number | null;
    handled: number | null;
    leads: number | null;
    closing: number | null;
    nominal: number | null;
  };
};

type Response = {
  period: { value: string; label: string };
  previousPeriod: { value: string; label: string };
  previousFull: { label: string; nominal: number } | null;
  stats: Stats;
  previous: Stats;
};

const wibMonth = () => {
  const now = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return now.toISOString().slice(0, 7);
};

const money = (value: number) => "Rp" + Math.round(Number(value) || 0).toLocaleString("id-ID");
const number = (value: number) => Math.round(Number(value) || 0).toLocaleString("id-ID");
/** Persentase gaya Indonesia (koma desimal); kosong/NaN tetap "0%". */
const percent = (value: number) =>
  `${(Number(value) || 0).toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`;

const HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
/** Senin dulu (urutan kerja), Minggu terakhir. */
const URUTAN_HARI = [1, 2, 3, 4, 5, 6, 0];
const jam = (hour: number) => `${String(hour).padStart(2, "0")}.00`;

/** Grafik "Waktu Pelanggan Paling Ramai Menghubungi": total pesan masuk per jam (WIB) + per hari dalam seminggu. */
function ChatRamaiChart({
  data,
  periode,
}: {
  data?: { perJam: number[]; perHari: number[]; total: number };
  /** "bulan ini" untuk bulan berjalan, selain itu nama bulan (mis. "Oktober 2026"). */
  periode: string;
}) {
  const judul = (
    <>
      <h2>Kapan customer paling ramai chat</h2>
      <p>Pesan WhatsApp yang masuk selama {periode}, waktu WIB.</p>
    </>
  );
  if (!data || data.total === 0) {
    return (
      <section className="aip-blok">
        {judul}
        <p>Belum ada chat pada periode ini.</p>
      </section>
    );
  }

  const maxJam = Math.max(...data.perJam);
  const peakHour = data.perJam.indexOf(maxJam);
  const maxHari = Math.max(...data.perHari);
  const peakDay = data.perHari.indexOf(maxHari);

  return (
    <section className="aip-blok">
      <h2>
        Paling ramai hari {HARI[peakDay]}, jam {jam(peakHour)} sampai {jam((peakHour + 1) % 24)}
      </h2>
      <p>Dari {number(data.total)} pesan WhatsApp yang masuk selama {periode}, waktu WIB.</p>
      <div className="aip-ramai">
        <div>
          <h3>Jumlah pesan per jam</h3>
          <div className="aip-jam" role="img" aria-label={`Grafik jumlah pesan per jam, tertinggi jam ${jam(peakHour)} dengan ${number(maxJam)} pesan`}>
            {data.perJam.map((count, hour) => (
              <div key={hour} className={hour === peakHour ? "puncak" : undefined} title={`${jam(hour)}: ${number(count)} pesan`}>
                <i style={{ height: `${count > 0 ? Math.max(3, Math.round((count / maxJam) * 100)) : 0}%` }} />
              </div>
            ))}
          </div>
          <div className="aip-sumbu" aria-hidden="true">
            {data.perJam.map((_, hour) => (
              <span key={hour}>{hour % 3 === 0 ? String(hour).padStart(2, "0") : ""}</span>
            ))}
          </div>
        </div>
        <div>
          <h3>Jumlah pesan per hari</h3>
          <ul className="aip-hari">
            {URUTAN_HARI.map((day) => (
              <li key={day} className={day === peakDay ? "puncak" : undefined}>
                <span>{HARI[day]}</span>
                <div>
                  <i style={{ width: `${Math.round((data.perHari[day] / maxHari) * 100)}%` }} />
                </div>
                <b>{number(data.perHari[day])}</b>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

/** Naik/turun dibanding bulan sebelumnya; null = tidak ada pembanding. */
function Delta({ value, lalu = "bulan lalu", polos = false }: { value: number | null; lalu?: string; polos?: boolean }) {
  if (value === null) return null;
  const teks = value === 0 ? `Sama dengan ${lalu}` : `${value > 0 ? "Naik" : "Turun"} ${percent(Math.abs(value))} dari ${lalu}`;
  return <span className={polos || value === 0 ? undefined : value > 0 ? "naik" : "turun"}>{teks}</span>;
}

function KpiCard({ label, value, icon, porsi, children }: { label: string; value: number; icon: React.ReactNode; porsi?: number; children: React.ReactNode }) {
  return (
    <div className="aip-kartu">
      <div className="baris">
        <span className="nama">{label}</span>
        <span className="ikon">{icon}</span>
      </div>
      <strong className="angka"><CountUp value={value} format={number} duration={1000} /></strong>
      {porsi !== undefined ? (
        <div className="aip-porsi">
          <i style={{ width: `${Math.min(100, Math.max(0, porsi))}%` }} />
        </div>
      ) : null}
      <p className="ket">{children}</p>
    </div>
  );
}

/**
 * Status bot di hero. Bot hidup terus (jalan tiap menit); yang berubah hanya apakah ia membalas:
 * jam admin (Senin-Sabtu 07.30-16.40 WIB) bot standby dan tidak membalas, selain itu bot membalas.
 * Kill switch `off` dibaca dari mode bot; gagal dibaca = ikut jadwal saja. Jam dihitung setelah mount
 * supaya hasil server dan browser tidak beda.
 */
function BotStatusBadge() {
  const [off, setOff] = useState(false);
  const [adminNow, setAdminNow] = useState<boolean | null>(null);

  useEffect(() => {
    const tick = () => setAdminNow(isAdminHours(Date.now()));
    tick();
    const timer = setInterval(tick, 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let alive = true;
    opsGet<{ mode?: string }>("/api/admin/wa-bot-mode")
      .then((res) => {
        if (alive) setOff(res.mode === "off");
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (adminNow === null) return null;
  const badge = off
    ? { label: "Bot dimatikan", titik: "#ff8a7a", hint: "Mode bot dimatikan (kill switch): bot tidak membalas customer sama sekali." }
    : adminNow
      ? {
          label: "Jam admin, bot siaga",
          titik: "#ffd166",
          hint: "Senin-Sabtu 07.30-16.40 WIB admin yang membalas. Bot tetap hidup dan mencatat pesan, tapi tidak membalas.",
        }
      : { label: "Bot sedang membalas", titik: "#5fe0a0", hint: "Di luar jam admin: bot yang membalas customer." };
  return (
    <span className="aip-bot" style={{ "--titik": badge.titik } as React.CSSProperties} title={badge.hint}>
      {badge.label}
    </span>
  );
}

export default function AiPerformanceView() {
  const [month, setMonth] = useState(wibMonth);
  const [data, setData] = useState<Response | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"ringkasan" | "followup">("ringkasan");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await opsGet<Response>(`/api/ops/ai-performance?month=${encodeURIComponent(month)}`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat performa AI.");
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    void load();
  }, [load]);

  const stats = data?.stats;
  // Teks periode: "bulan ini" hanya untuk bulan berjalan; bulan lain memakai namanya.
  const periode = month === wibMonth() ? "bulan ini" : data?.period.label || month;

  return (
    <section className="tp aip">
      <header className="tp-banner aip-hero">
        <PemandanganBanner jenis="chat" />
        <div className="aip-atas">
          <div className="aip-judul">
            <span><Sparkles size={22} aria-hidden="true" /></span>
            <div>
              <h1>AI Performance</h1>
              <p>Hasil kerja bot WhatsApp, {data?.period.label || month}</p>
            </div>
          </div>
          <div className="aip-alat">
            <BotStatusBadge />
            <input type="month" value={month} onChange={(event) => setMonth(event.target.value || wibMonth())} aria-label="Pilih bulan" />
            <button type="button" onClick={() => void load()} disabled={loading} aria-label="Muat ulang" title="Muat ulang">
              <RefreshCw size={17} className={loading ? "animate-spin" : ""} />
            </button>
          </div>
        </div>
        {stats ? (
          <div className="aip-hasil">
            <div>
              <small>Penjualan yang diselesaikan bot</small>
              <strong><CountUp value={stats.nominal} format={money} duration={1200} /></strong>
              <p>
                {stats.closing > 0 ? `${number(stats.closing)} closing${stats.ulang.count ? ` + ${number(stats.ulang.count)} order ulang` : ""}, rata-rata ${money(stats.nominal / (stats.closing + stats.ulang.count))}. ` : `Belum ada closing ${periode}. `}
                <Delta value={stats.growth.nominal} lalu={data?.previousPeriod.label} polos />
                {data?.previousFull ? <span> ({data.previousFull.label} sebulan penuh {money(data.previousFull.nominal)})</span> : null}
              </p>
              {stats.nominal > 0 ? (
                <div className="aip-bonus">
                  <span><Wallet size={20} aria-hidden="true" /></span>
                  <div>
                    <small>Bonus 1% dari closing Agent</small>
                    <b>{money(hitungBonus(stats.nominal, null))}</b>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </header>

      {error ? <p className="aip-galat" role="alert">{error}</p> : null}

      <div className="aip-tab" role="group" aria-label="Tampilan">
        {([["ringkasan", "Ringkasan"], ["followup", "Follow-up Agent"]] as const).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>

      {tab === "followup" ? (
        <FollowupAgentCard />
      ) : loading && !stats ? (
        <div className="aip-muat"><Loader2 className="animate-spin" size={18} /> Memuat performa AI…</div>
      ) : stats ? (
        <>
          <div className="aip-kpi">
            <KpiCard label="Ditangani bot" value={stats.aiHandled} icon={<MessageSquare size={18} />} porsi={stats.aiShare}>
              {percent(stats.aiShare)} dari {number(stats.conversations)} customer, tanpa bantuan admin
            </KpiCard>
            <KpiCard label="Lead dicatat bot" value={stats.leadsFromChat} icon={<Users size={18} />} porsi={stats.leadsFromChatShare}>
              {percent(stats.leadsFromChatShare)} dari {number(stats.leads)} lead baru
            </KpiCard>
            <KpiCard label="Berhasil closing" value={stats.closing} icon={<CheckCircle size={18} />}>
              <Delta value={stats.growth.closing} lalu={data?.previousPeriod.label} />
              {stats.growth.closing !== null ? <br /> : null}Pesanan batal tidak dihitung
            </KpiCard>
            <RestockCard />
          </div>

          <ChatRamaiChart data={stats.chatRamai} periode={periode} />

          <div className="aip-laporan">
            <ProdukTerjualAi data={stats.produkTerjual} periode={periode} />
            {stats.promoCover ? <PromoFchSection month={month} data={stats.promoCover} modeAi /> : null}
          </div>

          <details className="aip-catatan">
            <summary>Cara angka ini dihitung</summary>
            <p>
              Closing adalah lead dengan PIC <b>Agent</b> yang sudah membeli, termasuk yang diselesaikan manual karena chatnya belum
              dikembalikan ke bot. Kalau customer itu beli lagi di bulan yang sama, order ulangnya ikut dihitung. Angkanya sama dengan baris Agent di Laporan Leads. Bulan yang masih jalan dibandingkan dengan tanggal yang sama bulan lalu. Nominal hanya <b>harga produk</b>, tanpa ongkir.
              Chat ditangani bot adalah jumlah customer yang chat dikurangi yang dibantu admin. Lead dicatat bot adalah lead baru yang
              nomornya ada di chat WhatsApp periode ini. Pesan grup dan pesanan batal tidak dihitung.
            </p>
          </details>
        </>
      ) : null}
    </section>
  );
}
