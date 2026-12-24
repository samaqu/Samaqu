"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Cake, CheckCircle, Clock, Download, Loader2, Search, SlidersHorizontal, X } from "lucide-react";
import PemandanganBanner from "@/components/ops/PemandanganBanner";
import CustomerDetailDrawer from "@/components/admin/CustomerDetailDrawer";
import CountUp from "@/components/admin/CountUp";
import { customersToCsv } from "@/lib/customer-csv";
import { useBodyScrollLock } from "@/lib/use-scroll-lock";
import {
  ACCOUNT_FILTERS,
  AKUN_LABEL,
  CUSTOMER_SORTS,
  CUSTOMER_TABS,
  PERIOD_FILTERS,
  countByTab,
  customerMonths,
  filterByMonth,
  distinctCities,
  filterByTab,
  filterCustomers,
  hanyaPesananBatal,
  pernahBelanja,
  sortCustomers,
  type AccountFilter,
  type CustomerSort,
  type CustomerTab,
  type DirectoryCustomer,
  type StatusAkun,
  type PeriodFilter,
} from "@/lib/customer-directory";
import "@/components/ops/tema-panel.css";
import "./pelanggan.css";

/**
 * Daftar pelanggan (presentational) — dipakai panel admin (`/admin` → Pelanggan) **dan**
 * dashboard ops (`/ops/pelanggan`), supaya datanya benar-benar satu pusat.
 *
 * Warnanya dari `.tp` (`tema-panel.css`): ikut tema panel admin, dan punya cadangan netral + gelap untuk
 * dashboard ops dan `/admin`. Detail (alamat + riwayat belanja) dibuka lewat
 * `CustomerDetailDrawer` (drawer itu mandiri, tak bergantung tema).
 */

const BULAN_SHORT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

/** Banyaknya baris yang digambar sekaligus; sisanya lewat tombol "Tampilkan lagi" supaya HP tetap ringan. */
const SEKALI_TAMPIL = 40;

function money(n: number) {
  return "Rp " + (n || 0).toLocaleString("id-ID");
}

/** Label status di bawah nama. Hijau = beres, kuning = perlu dilengkapi, merah = hanya pesanan batal. */
function CustomerBadges({ c }: { c: DirectoryCustomer }) {
  return (
    <span className="plg-label">
      {!c.registered ? <span>Belum daftar</span> : null}
      {c.akun ? <span className={c.akun === "aktif" ? "baik" : "ingat"}>{AKUN_LABEL[c.akun]}</span> : null}
      {hanyaPesananBatal(c) ? <span className="bahaya">Hanya pesanan batal</span> : null}
      {c.addressIncomplete ? (
        <span className="ingat" title="Kecamatan tidak tersimpan di pesanannya (data lama checkout), perlu dilengkapi manual">Alamat belum lengkap</span>
      ) : null}
      {!c.hasAddress ? <span>Belum ada alamat</span> : null}
    </span>
  );
}

const inisial = (nama: string) => nama.trim().split(/\s+/).slice(0, 2).map((kata) => kata.charAt(0).toUpperCase()).join("") || "?";

const monthLabel = (ym: string) =>
  new Date(`${ym}-15T00:00:00Z`).toLocaleDateString("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });

const AKUN_CARDS: { key: StatusAkun; label: string; tone: string; icon: typeof Clock }[] = [
  { key: "aktif", label: "Sudah aktivasi", tone: "#17805a", icon: CheckCircle },
  { key: "belum_password", label: "Belum buat password", tone: "#b26a00", icon: Clock },
  { key: "link_kedaluwarsa", label: "Link kedaluwarsa, kirim ulang", tone: "#c0332b", icon: AlertTriangle },
];

function parseBirth(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return null;
  return { y, m, d };
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}

function exportCsv(rows: DirectoryCustomer[]) {
  const blob = new Blob([customersToCsv(rows)], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `pelanggan-samaqu-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function BarisPelanggan({ c, currentMonth, onDetail }: { c: DirectoryCustomer; currentMonth: number; onDetail: () => void }) {
  const lahir = c.birthDate ? parseBirth(c.birthDate) : null;
  const hariIni = !!lahir && lahir.m === currentMonth && lahir.d === new Date().getDate();
  return (
    <li>
      <button type="button" className="plg-baris" onClick={onDetail}>
        <span className="plg-foto" aria-hidden="true">{inisial(c.name)}</span>
        <span className="plg-nama">
          <b>{c.name}</b>
          <small>{c.whatsapp || "Tanpa nomor"}</small>
        </span>
        <span className="plg-kolom" title={c.cities.join(", ")}>
          {c.cities[0] || "-"}
          {c.cities.length > 1 ? ` +${c.cities.length - 1}` : ""}
        </span>
        <span className="plg-kolom">{c.lastOrderAt ? formatDate(c.lastOrderAt) : "-"}</span>
        <span className={`plg-kolom lahir${lahir && lahir.m === currentMonth ? " dekat" : ""}`}>
          {hariIni ? "Hari ini" : lahir ? `${lahir.d} ${BULAN_SHORT[lahir.m - 1]} ${lahir.y}` : "-"}
        </span>
        <span className="plg-uang">
          <b>{money(c.totalSpend)}</b>
          <small>
            {c.ordersCount} pesanan{c.ordersCount > c.paidOrdersCount ? `, ${c.paidOrdersCount} lunas` : ""}
          </small>
        </span>
        <CustomerBadges c={c} />
      </button>
    </li>
  );
}

export default function CustomerDirectoryView({
  customers,
  loading = false,
  showExport = false,
  emptyText = "Belum ada pelanggan",
  initialQuery = "",
}: {
  customers: DirectoryCustomer[];
  loading?: boolean;
  /** Tampilkan tombol Export CSV (dipakai panel admin). */
  showExport?: boolean;
  emptyText?: string;
  /** Pencarian awal — dipakai tautan dari menu lain (mis. Database Kota → profil pelanggan). */
  initialQuery?: string;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [account, setAccount] = useState<AccountFilter>("all");
  const [period, setPeriod] = useState<PeriodFilter>("all");
  const [city, setCity] = useState("all");
  const [birthday, setBirthday] = useState(false);
  const [sort, setSort] = useState<CustomerSort>("newest");
  const [tab, setTab] = useState<CustomerTab>("all");
  const [month, setMonth] = useState("all");
  const [selected, setSelected] = useState<DirectoryCustomer | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [limit, setLimit] = useState(SEKALI_TAMPIL);

  const currentMonth = new Date().getMonth() + 1;

  // Tab memisahkan pelanggan; hitungannya diambil dari data yang sama dengan yang ditampilkan.
  const months = useMemo(() => customerMonths(customers), [customers]);
  const inMonth = useMemo(() => filterByMonth(customers, month), [customers, month]);
  const tabCounts = useMemo(() => countByTab(inMonth), [inMonth]);

  /**
   * Ringkasan cepat SEBELUM difilter: berapa total, berapa yang punya akun, berapa yang
   * belum daftar, dan berapa yang sudah/belum pernah belanja. Angkanya dari data yang sama
   * dengan tab & tabel, jadi tidak mungkin berbeda.
   */
  const summary = useMemo(() => {
    const total = inMonth.length;
    const registered = inMonth.filter((c) => c.registered).length;
    const buyers = inMonth.filter(pernahBelanja).length;
    // Pelanggan yang SELURUH pesanannya dibatalkan — bukan pembeli, tapi juga bukan
    // "belum pernah transaksi". Dipisah supaya angka batal tidak menumpuk di satu kolom.
    const cancelled = inMonth.filter(hanyaPesananBatal).length;
    return {
      total,
      registered,
      guest: total - registered,
      buyers,
      cancelled,
      nonBuyers: total - buyers - cancelled,
    };
  }, [inMonth]);

  const akunCount = (key: StatusAkun) => inMonth.filter((c) => c.akun === key).length;
  const akunTotal = tabCounts.activation;
  const aktifPersen = akunTotal > 0 ? Math.round((akunCount("aktif") / akunTotal) * 100) : 0;

  const inTab = useMemo(() => filterByTab(inMonth, tab), [inMonth, tab]);
  const cities = useMemo(() => distinctCities(inTab), [inTab]);

  const visible = useMemo(() => {
    const rows = sortCustomers(filterCustomers(inTab, { query, account, period, city, birthdayThisMonth: birthday }), sort);
    // Tab aktivasi: yang masih perlu ditindaklanjuti di atas (sort stabil, urutan pilihan tetap).
    return tab === "activation" ? rows.sort((a, b) => Number(a.akun === "aktif") - Number(b.akun === "aktif")) : rows;
  }, [inTab, query, account, period, city, birthday, sort, tab]);

  // Hasil pencarian/filter baru selalu mulai dari atas.
  useEffect(() => setLimit(SEKALI_TAMPIL), [visible]);

  // Tautan dari menu lain (?q=) baru terbaca setelah halaman terpasang.
  useEffect(() => {
    if (initialQuery) setQuery(initialQuery);
  }, [initialQuery]);

  useBodyScrollLock(filterOpen);
  useEffect(() => {
    if (!filterOpen) return undefined;
    const tutup = (event: KeyboardEvent) => event.key === "Escape" && setFilterOpen(false);
    window.addEventListener("keydown", tutup);
    return () => window.removeEventListener("keydown", tutup);
  }, [filterOpen]);

  const jumlahFilter = [account !== "all", period !== "all", city !== "all", birthday].filter(Boolean).length;
  const resetFilter = () => {
    setQuery("");
    setAccount("all");
    setPeriod("all");
    setCity("all");
    setBirthday(false);
  };

  if (loading) {
    return (
      <div className="tp plg">
        <p className="plg-kosong"><Loader2 size={22} className="mx-auto mb-2 animate-spin" /> Memuat pelanggan…</p>
      </div>
    );
  }

  const pembagian = [
    { label: "Pernah belanja", value: summary.buyers, warna: "var(--ra)" },
    { label: "Belum belanja", value: summary.nonBuyers, warna: "color-mix(in srgb, var(--ra) 45%, #fff)" },
    { label: "Hanya pesanan batal", value: summary.cancelled, warna: "var(--rk)" },
  ];

  return (
    <div className="tp plg">
      <div className="plg-atas">
        {/* Angka, tab, dan daftar di bawah mengikuti bulan yang dipilih. */}
        <section className="plg-total" aria-label="Jumlah pelanggan">
          <div className="tp-banner plg-banner">
            <PemandanganBanner jenis="toko" />
            <div className="baris">
              <span>{month === "all" ? "Total pelanggan" : "Belanja atau daftar"}</span>
              <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Pilih bulan">
                <option value="all">Semua bulan</option>
                {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
              </select>
            </div>
            <strong><CountUp value={summary.total} format={(n) => Math.round(n).toLocaleString("id-ID")} duration={900} /></strong>
          </div>
          <div className="plg-bagi">
            <div className="plg-batang" aria-hidden="true">
              {pembagian.filter((p) => p.value > 0).map((p) => (
                <i key={p.label} style={{ flex: p.value, "--w": p.warna } as React.CSSProperties} />
              ))}
            </div>
            <ul className="plg-legenda">
              {pembagian.map((p) => (
                <li key={p.label} style={{ "--w": p.warna } as React.CSSProperties}>
                  <b>{p.value.toLocaleString("id-ID")}</b>
                  <span>{p.label}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="plg-akun" aria-label="Akun website">
          <h2>{summary.registered.toLocaleString("id-ID")} pelanggan punya akun website</h2>
          <p>
            {summary.guest.toLocaleString("id-ID")} belum daftar. Dari {akunTotal.toLocaleString("id-ID")} akun nomor WhatsApp, {aktifPersen}% sudah aktivasi.
          </p>
          <ul>
            {AKUN_CARDS.map((item) => {
              const active = tab === "activation" && account === item.key;
              const Icon = item.icon;
              return (
                <li key={item.key}>
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setTab("activation");
                      setAccount(active ? "all" : item.key);
                    }}
                  >
                    <Icon size={18} color={item.tone} aria-hidden="true" />
                    <span>{item.label}</span>
                    <b>{akunCount(item.key).toLocaleString("id-ID")}</b>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      <div className="plg-alat">
        <div className="plg-cari">
          <div>
            <Search size={18} aria-hidden="true" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cari nama atau nomor" aria-label="Cari nama atau nomor WhatsApp" />
            {query ? (
              <button type="button" className="plg-hapus" onClick={() => setQuery("")} aria-label="Hapus pencarian"><X size={18} /></button>
            ) : null}
          </div>
          <button type="button" className="plg-tombol plg-buka" onClick={() => setFilterOpen(true)} aria-label={`Filter${jumlahFilter ? `, ${jumlahFilter} aktif` : ""}`}>
            <SlidersHorizontal size={18} aria-hidden="true" />
            {jumlahFilter ? <em>{jumlahFilter}</em> : null}
          </button>
          {showExport ? (
            <button type="button" className="plg-tombol" onClick={() => exportCsv(visible)} disabled={visible.length === 0} title="Unduh daftar pelanggan (Nama, No WA, Tanggal Lahir)">
              <Download size={16} aria-hidden="true" /> Export
            </button>
          ) : null}
        </div>

        <div className="plg-tab" role="group" aria-label="Kelompok pelanggan">
          {CUSTOMER_TABS.map((item) => (
            <button
              key={item.key}
              type="button"
              title={item.hint}
              aria-pressed={item.key === tab}
              onClick={() => {
                setTab(item.key);
                setAccount("all");
              }}
            >
              {item.label} <em>{tabCounts[item.key].toLocaleString("id-ID")}</em>
            </button>
          ))}
        </div>

      </div>

      {/* HP: lembar bawah lewat tombol filter. Laptop: sebaris di atas daftar. */}
      <div className={`plg-tirai${filterOpen ? " buka" : ""}`} onClick={(e) => e.target === e.currentTarget && setFilterOpen(false)}>
        <div className="plg-filter" role={filterOpen ? "dialog" : undefined} aria-modal={filterOpen || undefined} aria-label="Filter pelanggan">
          <span className="plg-pegangan" aria-hidden="true" />
          <div className="plg-kepfilter">
            <h2>Filter dan urutan</h2>
            <button type="button" onClick={resetFilter}>Reset</button>
          </div>
          <label>
            <span>Akun</span>
            <select value={account} onChange={(e) => setAccount(e.target.value as AccountFilter)}>
              {ACCOUNT_FILTERS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
            </select>
          </label>
          <label>
            <span>Belanja terakhir</span>
            <select value={period} onChange={(e) => setPeriod(e.target.value as PeriodFilter)}>
              {PERIOD_FILTERS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
            </select>
          </label>
          <label>
            <span>Kota</span>
            <select value={city} onChange={(e) => setCity(e.target.value)}>
              <option value="all">Semua kota</option>
              {cities.map((ct) => <option key={ct} value={ct}>{ct}</option>)}
            </select>
          </label>
          <label>
            <span>Urutan</span>
            <select value={sort} onChange={(e) => setSort(e.target.value as CustomerSort)}>
              {CUSTOMER_SORTS.map((opsi) => <option key={opsi.key} value={opsi.key}>{opsi.label}</option>)}
            </select>
          </label>
          <button type="button" className="plg-tombol plg-ultah" aria-pressed={birthday} onClick={() => setBirthday((v) => !v)}>
            <Cake size={17} aria-hidden="true" /> Ulang tahun bulan ini
          </button>
          <button type="button" className="plg-terap" onClick={() => setFilterOpen(false)}>Lihat {visible.length.toLocaleString("id-ID")} pelanggan</button>
        </div>
      </div>

      <div className="plg-info">
        <span aria-live="polite"><b>{visible.length.toLocaleString("id-ID")}</b> pelanggan</span>
        {jumlahFilter > 0 || query ? <button type="button" onClick={resetFilter}>Hapus filter</button> : null}
      </div>

      {visible.length === 0 ? (
        <p className="plg-kosong">{inTab.length === 0 ? emptyText : "Tidak ada pelanggan yang cocok. Ubah pencarian atau filternya."}</p>
      ) : (
        <>
          <ul className="plg-daftar">
            <li className="plg-kepala" aria-hidden="true">
              <span />
              <span>Pelanggan</span>
              <span>Kota</span>
              <span>Belanja terakhir</span>
              <span>Ulang tahun</span>
              <span>Total belanja</span>
            </li>
            {visible.slice(0, limit).map((c) => (
              <BarisPelanggan key={c.key} c={c} currentMonth={currentMonth} onDetail={() => setSelected(c)} />
            ))}
          </ul>
          {visible.length > limit ? (
            <button type="button" className="plg-tombol plg-lagi" onClick={() => setLimit((n) => n + SEKALI_TAMPIL)}>
              Tampilkan lagi, masih ada {(visible.length - limit).toLocaleString("id-ID")}
            </button>
          ) : null}
        </>
      )}

      <CustomerDetailDrawer customer={selected} onClose={() => setSelected(null)} />
    </div>
  );
}
