"use client";

/**
 * Beranda panel admin — tampilan dari mockup HTML (samaqu-admin-dashboard-2/pages/index.html),
 * datanya asli dari API ops:
 *   - kartu statistik & "Pesanan terbaru" ← GET /api/ops/transaksi
 *   - "Stok menipis"                      ← GET /api/ops/product-variants
 *   - "Lead hari ini"                     ← GET /api/ops/leads (hanya jumlahnya)
 *   - "Minta dikabari Open Order"         ← GET /api/admin/open-order-reminders (jumlah per status)
 * Omset mengikuti aturan bersama `SALE_STATUSES` (diproses/dikirim/selesai) seperti dashboard lain.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { statusLabel, SALE_BASIS_NOTE, SALE_STATUSES, saleCount, orderRevenue } from "@/lib/transaksi";
import { orderStatusKey, ORDER_STAGE_STYLE } from "@/lib/order-flow";
import { varianPensiun, varianKomponen } from "@/lib/ops-variants";
import { opsGet } from "../panel-api";
import BotSwitchCard from "./bot-switch";
import { useWibGreeting, useWibToday, wibDateOffset, dailyIndexForDate } from "../wib-date";
import styles from "../panel.module.css";

/**
 * Kutipan harian di banner sambutan. Dipilih secara deterministik dari tanggal WIB
 * (`dailyIndexForDate`), jadi tidak acak dan tidak bergantung jumlah kunjungan: semua admin
 * melihat kutipan yang sama pada hari yang sama, dan berganti saat hari WIB berganti.
 */
const dailyQuotes = [
  "Pelan-pelan, yang penting selesai.",
  "Kerja rapi, hati happy.",
  "Satu per satu, semua beres.",
  "Semangat kecil, hasil besar.",
  "Terima kasih sudah teliti hari ini.",
  "Awali hari dengan senyuman.",
  "Sedikit progres tetap berarti.",
  "Rapi datanya, lancar kerjanya.",
  "Fokus hari ini, bangga nanti.",
  "Setiap detail itu berarti.",
  "Kerjakan dengan hati.",
  "Hari baik dimulai dari sini.",
  "Teliti itu bentuk kepedulian.",
  "Kamu hebat sudah sampai sini.",
  "Selesaikan satu, lanjut berikutnya.",
  "Kerja tenang, hasil maksimal.",
  "Hal kecil bikin perbedaan besar.",
  "Jangan lupa istirahat sejenak.",
  "Hari ini kesempatan baru.",
  "Progres lebih penting dari sempurna.",
  "Semoga semua urusan lancar.",
  "Senyum dulu, lanjut lagi.",
  "Teratur hari ini, ringan esok.",
  "Terima kasih sudah berusaha.",
  "Kesalahan kecil, pelajaran besar.",
  "Kerja sama bikin semuanya mudah.",
  "Satu langkah lebih maju.",
  "Jaga kualitas, jaga semangat.",
  "Semua proses punya arti.",
  "Tutup hari dengan rasa syukur.",
];

const rupiah = (n: number) => "Rp " + Math.round(Number(n) || 0).toLocaleString("id-ID");
const sumStock = (m?: Record<string, number> | null) =>
  Object.values(m ?? {}).reduce((a, b) => a + (Number(b) || 0), 0);
const isSale = (status: string) => (SALE_STATUSES as readonly string[]).includes(status);
const STATUS_TONE: Record<string, string> = {
  pending: "#e8890c",
  diproses: "#e8890c",
  dikirim: "#2f9e5b",
  selesai: "#2f9e5b",
  dibatalkan: "#d63340",
};

type TxItem = { product_name?: string; series?: string | null; color?: string | null; size?: string | null };
type TxRow = {
  order_number: string;
  date_wib: string;
  time_wib?: string;
  status: string;
  total: number;
  shipping_cost?: number;
  customer_name?: string;
  qty_total?: number;
  awb_no?: string | null;
  shipping_status?: string | null;
  tracking_status_code?: number | null;
  item_summary?: string;
  items?: TxItem[];
  /** Pre-order: penanda dari API transaksi (`preorder_waiting` = belum ready, belum bisa dikirim). */
  is_preorder?: boolean;
  preorder_waiting?: boolean;
};
/** Warna penanda Pre-Order = pill "Menunggu Stok" di daftar pesanan, supaya satu bahasa visual. */
const PO_TONE = ORDER_STAGE_STYLE.menunggu_stok;
type VariantRow = {
  id: string;
  product_name?: string;
  series_name?: string | null;
  /** Jenis kain (mis. "B-01") — dilengkapi supaya baris stok sama lengkapnya dengan transaksi. */
  jenis_kain_name?: string | null;
  color?: string | null;
  stock_efektif?: Record<string, number> | null;
};

type MetricCard = {
  label: string;
  value: string;
  caption: string;
  delta?: string;
  down?: boolean;
  icon: StatIconName;
  /** Warna ikon per kategori (tetap dalam palet tema). */
  iconColor: string;
  /** Tooltip untuk memperjelas arti angka. */
  hint?: string;
  /** Chip kecil Pre-Order di kaki kartu (mis. "15 Pre-Order"); kosong = tidak ditampilkan. */
  poChip?: string;
  /** Keterangan kecil di bawah angka — dipakai untuk basis hitung (mis. omzet tanpa ongkir). */
  note?: string;
};

function Heart() {
  return (
    <svg className={styles.heart} viewBox="0 0 24 24">
      <path d="M12 21s-8-5-8-11a4.5 4.5 0 018-3 4.5 4.5 0 018 3c0 6-8 11-8 11z" />
    </svg>
  );
}

function Hand() {
  return (
    <svg viewBox="0 0 24 24">
      <path d="M7 11V6a1.5 1.5 0 013 0v4M10 10V4.5a1.5 1.5 0 013 0V10M13 10V5.5a1.5 1.5 0 013 0V11M16 11V8a1.5 1.5 0 013 0v6a7 7 0 01-7 7h-1a6 6 0 01-5-3l-2.5-4a1.5 1.5 0 012.5-1.6L7 14" />
      <path d="M3 4l1.5 1.5M2 8h2" stroke="var(--panel-hand, #f3a7c0)" />
    </svg>
  );
}

type StatIconName = "bag" | "basket" | "truck" | "box" | "lead" | "bell";

function StatIcon({ name }: { name: StatIconName }) {
  switch (name) {
    case "bag":
      return (
        <svg viewBox="0 0 24 24">
          <path d="M5 8h14l-1 13H6zM9 8V6a3 3 0 016 0v2" />
        </svg>
      );
    case "basket":
      return (
        <svg viewBox="0 0 24 24">
          <path d="M3 9h18l-2 11H5zM8 9l4-6 4 6" />
        </svg>
      );
    case "truck":
      return (
        <svg viewBox="0 0 24 24">
          <path d="M2 7h12v10H2zM14 10h4l3 3v4h-7" />
          <circle cx="6" cy="18" r="2" />
          <circle cx="17" cy="18" r="2" />
        </svg>
      );
    case "lead":
      return (
        <svg viewBox="0 0 24 24">
          <circle cx="10" cy="8" r="4" />
          <path d="M3 20a7 7 0 0114 0M19 8v6M16 11h6" />
        </svg>
      );
    case "bell":
      return (
        <svg viewBox="0 0 24 24">
          <path d="M6 9a6 6 0 0112 0c0 6 2.5 7 2.5 7h-17S6 15 6 9M10 20a2.2 2.2 0 004 0" />
        </svg>
      );
    case "box":
      return (
        <svg viewBox="0 0 24 24">
          <path d="M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8" />
        </svg>
      );
  }
}

function EmptyOrdersArt() {
  return (
    <svg viewBox="0 0 120 90">
      <ellipse cx="60" cy="82" rx="42" ry="6" fill="#fbe3ec" />
      <path d="M22 44l14-24h48l14 24v30a4 4 0 01-4 4H26a4 4 0 01-4-4z" fill="#f9c9d9" />
      <path d="M22 44h26l4 8h16l4-8h26v30a4 4 0 01-4 4H26a4 4 0 01-4-4z" fill="#f4a3be" />
      <rect x="40" y="26" width="40" height="22" rx="3" fill="#fff" />
      <path d="M46 33h28M46 39h18" stroke="#f4a3be" strokeWidth="3" strokeLinecap="round" />
      <path d="M92 12l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#f3a7c0" />
      <circle cx="24" cy="22" r="3" fill="#fbd3e1" />
    </svg>
  );
}

function EmptyStockArt() {
  return (
    <svg viewBox="0 0 120 90">
      <ellipse cx="60" cy="82" rx="42" ry="6" fill="#fbe3ec" />
      <path d="M60 20l32 14v34L60 82 28 68V34z" fill="#f4a3be" />
      <path d="M60 20l32 14-32 14-32-14z" fill="#fbd3e1" />
      <path d="M60 48v34L28 68V34z" fill="#f9c9d9" />
      <path d="M44 27l32 14v10" stroke="#fff" strokeWidth="4" fill="none" />
      <circle cx="92" cy="62" r="13" fill="#2f9e5b" />
      <path d="M86 62l4 4 8-8" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Pendaftar "Kabari Saya" di halaman Open Order website, per status. */
type Pendaftar = { menunggu: number; dikabari: number; gagal: number };
type NomorPendaftar = { id: string; phone: string; status: keyof Pendaftar; created_at: string };
const STATUS_PENDAFTAR = { menunggu: "Menunggu", dikabari: "Sudah dikabari", gagal: "Gagal terkirim" };

/** Baris "Minta dikabari Open Order"; nomornya baru diambil saat dibuka. */
function PendaftarOpenOrder({ jumlah }: { jumlah: Pendaftar }) {
  const [buka, setBuka] = useState(false);
  const [nomor, setNomor] = useState<NomorPendaftar[] | null>(null);
  const [gagal, setGagal] = useState(false);

  function toggle() {
    setBuka(!buka);
    if (buka) return;
    setGagal(false);
    opsGet<{ items: NomorPendaftar[] }>("/api/admin/open-order-reminders?daftar=1")
      .then((res) => setNomor(res.items))
      .catch(() => setGagal(true));
  }

  return (
    <div className={styles.card}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <div className={styles.ph} style={{ minWidth: 0 }}>
          <div
            className={styles.ic}
            style={{ background: "var(--panel-soon-bg, #fde4ec)", color: "var(--panel-soon-fg, #d6336c)" }}
          >
            <StatIcon name="bell" />
          </div>
          <div>
            <b>Minta dikabari Open Order</b>
            <small>
              Customer yang daftar lewat &quot;Kabari Saya&quot; di website. WhatsApp terkirim otomatis saat Open Order dibuka.
            </small>
          </div>
        </div>
        <div className={styles.listVal} style={{ flexShrink: 0 }}>
          {jumlah.menunggu.toLocaleString("id-ID")} menunggu
          {jumlah.dikabari > 0 ? <small>{jumlah.dikabari.toLocaleString("id-ID")} sudah dikabari</small> : null}
          {jumlah.gagal > 0 ? (
            <small style={{ color: "var(--panel-danger, #e8365d)" }}>{jumlah.gagal.toLocaleString("id-ID")} gagal terkirim</small>
          ) : null}
          {jumlah.menunggu + jumlah.dikabari + jumlah.gagal > 0 ? (
            <button
              type="button"
              className={styles.all}
              style={{ display: "block", marginTop: 6, cursor: "pointer" }}
              aria-expanded={buka}
              onClick={toggle}
            >
              {buka ? "Tutup" : "Lihat nomor"}
            </button>
          ) : null}
        </div>
      </div>
      {buka ? (
        <div className={styles.list} style={{ marginTop: 12, maxHeight: 340, overflowY: "auto" }}>
          {gagal ? <p>Gagal memuat nomor. Tutup lalu buka lagi.</p> : !nomor ? <p>Memuat nomor…</p> : null}
          {(gagal ? [] : (nomor ?? [])).map((n) => (
            <div key={n.id} className={styles.listRow}>
              <div className={styles.listMain}>
                <b>
                  <a href={`https://wa.me/${n.phone}`} target="_blank" rel="noopener noreferrer">
                    {n.phone.replace(/^62/, "0")}
                  </a>
                </b>
                <small>
                  Daftar{" "}
                  {new Date(n.created_at).toLocaleString("id-ID", {
                    timeZone: "Asia/Jakarta",
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </small>
              </div>
              <div
                className={styles.listVal}
                style={n.status === "gagal" ? { color: "var(--panel-danger, #e8365d)" } : undefined}
              >
                {STATUS_PENDAFTAR[n.status]}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

type LeadCounts = { today: number; yesterday: number; month: number };

/** Jumlah lead (bot + admin) pada rentang tanggal; `limit=1` karena yang dipakai hanya `count`. */
const countLeads = async (start: string, end: string) => {
  const { count } = await opsGet<{ count?: number }>(`/api/ops/leads?start=${start}&end=${end}&limit=1&options=0`);
  if (typeof count !== "number") throw new Error("Jumlah lead tidak terbaca");
  return count;
};

/**
 * Cache modul: data terakhir disimpan DI LUAR komponen supaya pindah menu lalu balik ke Beranda
 * tidak menampilkan layar "Memuat…" lagi — data terakhir langsung tampil, lalu disegarkan di
 * belakang. Tanggalnya ikut disimpan; kalau harinya (WIB) sudah berganti, data lama tetap tampil
 * sebentar sambil versi hari barunya diambil.
 */
let panelCache: { day: string; orders: TxRow[]; variants: VariantRow[]; leads: LeadCounts | null } | null = null;

export default function PanelAdminHome() {
  const [loading, setLoading] = useState(!panelCache);
  const [error, setError] = useState<string | null>(null);
  const [orders, setOrders] = useState<TxRow[]>(panelCache?.orders ?? []);
  const [variants, setVariants] = useState<VariantRow[]>(panelCache?.variants ?? []);
  const [leads, setLeads] = useState<LeadCounts | null>(panelCache?.leads ?? null);
  // Gagal dibaca = baris ini tidak ditampilkan; kartu lain tidak terpengaruh.
  const [pendaftar, setPendaftar] = useState<Pendaftar | null>(null);
  useEffect(() => {
    opsGet<Pendaftar>("/api/admin/open-order-reminders").then(setPendaftar).catch(() => {});
  }, []);
  // Kunci tanggal WIB hari ini — ikut berubah otomatis saat lewat tengah malam WIB.
  const today = useWibToday();
  const greeting = useWibGreeting();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // 60 hari terakhir: cukup untuk pesanan hari ini, "perlu dikirim" yang masih terbuka,
        // dan pembanding kemarin.
        const start = wibDateOffset(-60);
        const end = today;
        const kemarin = wibDateOffset(-1);
        const [tx, vr, nextLeads] = await Promise.all([
          opsGet<{ items?: TxRow[] }>(`/api/ops/transaksi?start=${start}&end=${end}`),
          opsGet<{ items?: VariantRow[] }>("/api/ops/product-variants"),
          // Lead gagal dibaca tidak boleh menggagalkan kartu lain; kartunya cukup tampil "-".
          Promise.all([countLeads(today, today), countLeads(kemarin, kemarin), countLeads(`${today.slice(0, 7)}-01`, today)])
            .then(([hariIni, sebelumnya, bulan]): LeadCounts => ({ today: hariIni, yesterday: sebelumnya, month: bulan }))
            .catch(() => null),
        ]);
        if (cancelled) return;
        const nextOrders = Array.isArray(tx.items) ? tx.items : [];
        const nextVariants = Array.isArray(vr.items) ? vr.items : [];
        panelCache = { day: today, orders: nextOrders, variants: nextVariants, leads: nextLeads };
        setOrders(nextOrders);
        setVariants(nextVariants);
        setLeads(nextLeads);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Gagal memuat data");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [today]);

  const yesterday = wibDateOffset(-1);
  const quote = dailyQuotes[dailyIndexForDate(today, dailyQuotes.length)];

  const todayOrders = orders.filter((o) => o.date_wib === today);
  const yestOrders = orders.filter((o) => o.date_wib === yesterday);
  const omsetToday = todayOrders.filter((o) => isSale(o.status)).reduce((a, o) => a + orderRevenue(o), 0);
  const omsetYest = yestOrders.filter((o) => isSale(o.status)).reduce((a, o) => a + orderRevenue(o), 0);
  const deltaOmset = omsetYest > 0 ? Math.round(((omsetToday - omsetYest) / omsetYest) * 100) : omsetToday > 0 ? 100 : 0;
  /** Jumlah TRANSAKSI hari ini — aturan bersama `SALE_STATUSES`, angka yang SAMA dengan laporan. */
  const transaksiToday = saleCount(todayOrders);
  const transaksiYest = saleCount(yestOrders);
  /** Tren kartu "Pesanan masuk" membandingkan himpunan yang SAMA dengan angka besarnya (transaksi
   *  diakui), persis seperti chip tren kartu "Pesanan Masuk" di dashboard admin. */
  const deltaMasuk =
    transaksiYest > 0 ? Math.round(((transaksiToday - transaksiYest) / transaksiYest) * 100) : transaksiToday > 0 ? 100 : 0;

  const perluResi = orders.filter((o) => o.status === "diproses" && !o.awb_no);
  const perluDikirim = perluResi.length;
  /** Pre-order yang barangnya belum ready: ikut terhitung di angka besar, tapi belum bisa dikirim. */
  const poMenunggu = perluResi.filter((o) => o.preorder_waiting === true).length;
  const siapKirim = perluDikirim - poMenunggu;
  // "Stok menipis" — varian pensiun (is_sellable = false) TIDAK dihitung, dan varian
  // berkomponen tidak ikut (stoknya milik komponen). Harus sama dengan Daftar Produk.
  const lowStock = variants.filter((v) => {
    if (varianPensiun(v) || varianKomponen(v)) return false;
    const total = sumStock(v.stock_efektif);
    return total > 0 && total <= 5;
  });

  const deltaLead = !leads
    ? 0
    : leads.yesterday > 0
      ? Math.round(((leads.today - leads.yesterday) / leads.yesterday) * 100)
      : leads.today > 0
        ? 100
        : 0;

  const latest = [...orders]
    .sort((a, b) => `${b.date_wib} ${b.time_wib ?? ""}`.localeCompare(`${a.date_wib} ${a.time_wib ?? ""}`))
    .slice(0, 5);

  const metrics: MetricCard[] = [
    {
      label: "Omset hari ini",
      value: rupiah(omsetToday),
      caption: "Dari kemarin",
      note: "Hanya harga produk (tanpa ongkir)",
      delta: `${deltaOmset >= 0 ? "↗" : "↘"} ${Math.abs(deltaOmset)}%`,
      down: deltaOmset < 0,
      icon: "bag",
      iconColor: "var(--panel-metric-revenue, currentColor)",
    },
    {
      // Kartu ini mengikuti kartu "Pesanan Masuk" di dashboard admin persis (permintaan pemilik
      // 2026-10-24: "ikut Admin persis") — angka besarnya transaksi diakui (`saleCount`), dan
      // keterangannya memakai kalimat yang sama dengan dashboard admin / menu Transaksi
      // (`SALE_BASIS_NOTE` = "Di luar batal & belum bayar", permintaan pemilik 2026-10-24).
      // Rincian hariannya (mis. "0 dari 2 pesanan masuk hari ini") ada di tooltip kartu.
      label: "Pesanan masuk",
      value: String(transaksiToday),
      caption: SALE_BASIS_NOTE,
      delta: `${deltaMasuk >= 0 ? "↗" : "↘"} ${Math.abs(deltaMasuk)}%`,
      down: deltaMasuk < 0,
      icon: "basket",
      iconColor: "var(--panel-metric-orders, currentColor)",
      hint: `${transaksiToday} dari ${todayOrders.length} pesanan masuk hari ini (diproses/dikirim/selesai · belum bayar & dibatalkan tidak dihitung)`,
    },
    {
      label: "Perlu dikirim",
      value: String(perluDikirim),
      // Ada Pre-Order yang belum ready: keterangan memisahkan "siap kirim" dari chip Pre-Order.
      caption: poMenunggu > 0 ? `${siapKirim} siap kirim` : "Menunggu resi",
      poChip: poMenunggu > 0 ? `${poMenunggu} PO belum ready` : undefined,
      icon: "truck",
      iconColor: "var(--panel-metric-shipping, currentColor)",
      hint:
        poMenunggu > 0
          ? `${perluDikirim} pesanan menunggu resi: ${siapKirim} siap kirim + ${poMenunggu} Pre-Order yang barangnya belum ready`
          : undefined,
    },
    {
      label: "Lead hari ini",
      value: leads ? leads.today.toLocaleString("id-ID") : "-",
      caption: leads ? "Dari kemarin" : "Gagal memuat lead",
      note: leads ? `Bulan ini ${leads.month.toLocaleString("id-ID")} lead` : undefined,
      delta: leads ? `${deltaLead >= 0 ? "↗" : "↘"} ${Math.abs(deltaLead)}%` : undefined,
      down: deltaLead < 0,
      icon: "lead",
      iconColor: "var(--panel-metric-orders, currentColor)",
      hint: leads ? `Lead dari bot dan admin. Kemarin seharian: ${leads.yesterday}` : undefined,
    },
  ];

  return (
    <>
      <section className={styles.hero}>
        <div className={styles.heroText}>
          <h2 className={styles.heroTitle}>
            <span>{greeting}</span>
            <Hand />
          </h2>
          <p className={styles.heroSub}>
            {quote} <Heart />
          </p>
        </div>
        <div className={styles.quote}>Terima kasih sudah menjadi bagian dari SAMAQU.</div>
      </section>

      {error ? <div className={styles.alert}>{error}</div> : null}

      <section className={styles.stats}>
        {metrics.map((m) => (
          <div key={m.label} className={`${styles.card} ${styles[`st_${m.icon}`] ?? ""}`} title={m.hint}>
            <div className={styles.stHead}>
              <span className={styles.stIcon} style={{ color: m.iconColor }}>
                <StatIcon name={m.icon} />
              </span>
              <span className={styles.stLabel}>{m.label}</span>
            </div>
            <div className={styles.stValue}>
              {loading ? "—" : m.value}
            </div>
            {m.note ? <div className={styles.stNote}>{m.note}</div> : null}
            <div className={styles.stFoot}>
              {m.delta ? (
                <span
                  className={styles.delta}
                  style={
                    m.down
                      ? { background: "var(--panel-down-bg, #fdecec)", color: "var(--panel-down-fg, #c2255c)" }
                      : { background: "var(--panel-up-bg, #e3f7ea)", color: "var(--panel-up-fg, #2f9e5b)" }
                  }
                >
                  {m.delta}
                </span>
              ) : null}
              {m.poChip ? (
                <span
                  className={styles.delta}
                  style={{ background: PO_TONE.bg, color: PO_TONE.color, border: `1px solid ${PO_TONE.border}` }}
                >
                  {m.poChip}
                </span>
              ) : null}
              <span>{m.caption}</span>
            </div>
          </div>
        ))}
      </section>

      {pendaftar ? (
        <section className={styles.grid2} style={{ gridTemplateColumns: "1fr" }}>
          <PendaftarOpenOrder jumlah={pendaftar} />
        </section>
      ) : null}

      <section className={styles.grid2}>
        <div className={styles.card}>
          <div className={styles.ph}>
            <div
              className={styles.ic}
              style={{ background: "var(--panel-soon-bg, #fde4ec)", color: "var(--panel-soon-fg, #d6336c)" }}
            >
              <StatIcon name="bag" />
            </div>
            <div>
              <b>Pesanan terbaru</b>
              <small>Pesanan terakhir dari semua sumber.</small>
            </div>
            <Link href="/panel-admin/transaksi" className={styles.all}>Lihat semua ›</Link>
          </div>

          {loading ? (
            <div className={styles.empty}>
              <p>Memuat pesanan…</p>
            </div>
          ) : latest.length === 0 ? (
            <div className={styles.empty}>
              <div className={styles.emptyBox}>
                <EmptyOrdersArt />
              </div>
              <b>Belum ada pesanan</b>
              <p>Pesanan akan muncul di sini begitu ada transaksi.</p>
              <Link href="/panel-admin/transaksi" className={styles.btn}>Buka Transaksi</Link>
            </div>
          ) : (
            <div className={styles.list}>
              {latest.map((o) => (
                <div key={o.order_number} className={styles.listRow}>
                  <div className={styles.listMain}>
                    <b>
                      {o.order_number}
                      {o.is_preorder ? (
                        <span
                          className={styles.poTag}
                          style={{ background: PO_TONE.bg, color: PO_TONE.color, borderColor: PO_TONE.border }}
                          title="Pre-Order"
                        >
                          PO
                        </span>
                      ) : null}
                    </b>
                    <small>
                      {o.customer_name || "-"}
                      {o.item_summary ? ` · ${o.item_summary}` : ""}
                    </small>
                  </div>
                  <div className={styles.listVal}>
                    {rupiah(o.total)}
                    <small style={{ color: STATUS_TONE[orderStatusKey(o)] ?? "var(--mut)" }}>
                      {statusLabel(orderStatusKey(o))}
                    </small>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className={styles.card}>
          <div className={styles.ph}>
            <div className={styles.ic} style={{ background: "#fff1db", color: "#e8890c" }}>
              <StatIcon name="box" />
            </div>
            <div>
              <b>Stok menipis</b>
              <small>Varian dengan sisa stok ≤ 5 unit.</small>
            </div>
            <Link href="/panel-admin/produk" className={styles.all}>Lihat semua ›</Link>
          </div>

          {loading ? (
            <div className={styles.empty}>
              <p>Memuat stok…</p>
            </div>
          ) : lowStock.length === 0 ? (
            <div className={styles.empty}>
              <div className={styles.emptyBox}>
                <EmptyStockArt />
              </div>
              <b>Semua stok aman</b>
              <p>Tidak ada varian yang perlu segera diisi ulang.</p>
            </div>
          ) : (
            <div className={styles.list}>
              {lowStock.slice(0, 5).map((v) => {
                // Urutan sama dengan ringkasan item di "Pesanan terbaru": series · kain · warna.
                const parts = [
                  v.series_name,
                  v.jenis_kain_name,
                  v.color && v.color !== "default" ? v.color : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <div key={v.id} className={styles.listRow}>
                    <div className={styles.listMain}>
                      <b>{v.product_name || v.id}</b>
                      <small>{parts || "-"}</small>
                    </div>
                    <div className={styles.listVal} style={{ color: "var(--panel-danger, #e8365d)" }}>
                      {sumStock(v.stock_efektif)} unit
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <BotSwitchCard />
    </>
  );
}
