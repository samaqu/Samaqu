"use client";

import { useCallback, useEffect, useState } from "react";
import { Repeat, ChevronRight, ClipboardList, Settings, ShoppingBag, Store, Tag, Users, type LucideIcon } from "lucide-react";
import PemandanganBanner from "@/components/ops/PemandanganBanner";
import { opsResellerApi, type QueuePayload, type ResellerAdminRow, type ResellerStats } from "./api";
import { rupiah } from "@/lib/reseller/format";
import { LEVELS, type LevelTier } from "@/lib/reseller/level";
import QueueTab from "./QueueTab";
import PriceTab from "./PriceTab";
import ResellersTab from "./ResellersTab";
import ResellerDetailDrawer from "./ResellerDetailDrawer";
import TransaksiDetailDrawer from "@/components/ops/transaksi/TransaksiDetailDrawer";
import { base44 } from "@/lib/ops-api";
import LedgerTab from "./LedgerTab";
import SettingsTab from "./SettingsTab";
import MateriTab from "./MateriTab";
import RiwayatTab from "./RiwayatTab";
import BuatPesananTab from "./BuatPesananTab";
import "@/components/ops/tema-panel.css";
import "@/components/ops/produk.css";
import "./reseller-admin.css";

type TabKey = "perlu-dicek" | "harga" | "data" | "buat" | "riwayat" | "mutasi" | "materi" | "pengaturan";

/** Tab utama. Yang sejenis digabung; `isi` lebih dari satu dipilih lewat tombol kecil di bawah tab. */
const TABS: { label: string; icon: LucideIcon; isi: { key: TabKey; label: string }[] }[] = [
  { label: "Perlu Dicek", icon: ClipboardList, isi: [{ key: "perlu-dicek", label: "Perlu Dicek" }] },
  {
    label: "Pesanan",
    icon: ShoppingBag,
    isi: [
      { key: "riwayat", label: "Riwayat pesanan" },
      { key: "buat", label: "Buat pesanan" },
    ],
  },
  { label: "Data Reseller", icon: Users, isi: [{ key: "data", label: "Data Reseller" }] },
  { label: "Mutasi Saldo", icon: Repeat, isi: [{ key: "mutasi", label: "Mutasi Saldo" }] },
  { label: "Produk & Harga", icon: Tag, isi: [{ key: "harga", label: "Produk & Harga" }] },
  {
    label: "Lainnya",
    icon: Settings,
    isi: [
      { key: "materi", label: "Materi" },
      { key: "pengaturan", label: "Pengaturan" },
    ],
  },
];

/**
 * Halaman admin Reseller — dipakai dashboard ops (`/ops/reseller`) DAN panel
 * admin (`/panel-admin/reseller`) lewat prop `variant`, sama seperti Transaksi.
 */
export default function ResellerAdminPage({ variant = "ops" }: { variant?: "ops" | "panel" }) {
  const [tab, setTab] = useState<TabKey>("perlu-dicek");
  const [stats, setStats] = useState<ResellerStats | null>(null);
  const [queue, setQueue] = useState<QueuePayload | null>(null);
  const [resellers, setResellers] = useState<ResellerAdminRow[]>([]);
  const [defaultDiscount, setDefaultDiscount] = useState(25);
  const [levelTiers, setLevelTiers] = useState<LevelTier[]>([...LEVELS]);
  const [loadingQueue, setLoadingQueue] = useState(true);
  const [loadingList, setLoadingList] = useState(true);
  const [detail, setDetail] = useState<ResellerAdminRow | null>(null);
  const [openResellerId, setOpenResellerId] = useState("");
  // Tab "Buat Pesanan": reseller yang sudah terpilih (tombol per baris di Data Reseller). `key` memaksa formnya mulai bersih.
  const [createFor, setCreateFor] = useState("");
  const [createKey, setCreateKey] = useState(0);
  const [error, setError] = useState("");
  // Detail Transaksi (drawer yang sama dengan menu Transaksi) untuk satu pesanan reseller.
  const [orderDetail, setOrderDetail] = useState<any>(null);
  const transaksiBase = variant === "panel" ? "/panel-admin/transaksi" : "/ops/transaksi";

  const openOrder = useCallback(async (orderNumber: string) => {
    try {
      const found = await base44.entities.Transaction.orderByNumber(orderNumber);
      if (found) setOrderDetail(found);
      else setError(`Pesanan ${orderNumber} tidak ditemukan di Transaksi.`);
    } catch {
      setError("Gagal membuka detail pesanan. Coba lagi.");
    }
  }, []);

  // Aksi ubah/batalkan/hapus dikerjakan di menu Transaksi (di sana alur konfirmasinya lengkap).
  const keTransaksi = useCallback(
    (order: { order_number: string }) => {
      window.location.assign(`${transaksiBase}?order=${encodeURIComponent(order.order_number)}`);
    },
    [transaksiBase]
  );

  // Tab awal bisa dari URL (?tab=data) — dipakai kartu dashboard ops.
  useEffect(() => {
    const param = new URLSearchParams(window.location.search);
    const tabParam = param.get("tab");
    if (TABS.some((item) => item.isi.some((bagian) => bagian.key === tabParam))) setTab(tabParam as TabKey);
    // Tautan dari blok Reseller di Detail Pesanan membuka drawer reseller tertentu.
    const resellerParam = param.get("reseller") || "";
    if (resellerParam) setOpenResellerId(resellerParam);
  }, []);

  useEffect(() => {
    if (!openResellerId) return;
    const found = resellers.find((row) => row.id === openResellerId);
    if (found) {
      setDetail(found);
      setTab("data");
      setOpenResellerId("");
    }
  }, [openResellerId, resellers]);

  const loadStats = useCallback(async () => {
    try {
      setStats(await opsResellerApi.stats());
    } catch {
      /* kartu ringkasan bukan jalur kritis */
    }
  }, []);

  const loadQueue = useCallback(async () => {
    setLoadingQueue(true);
    try {
      setQueue(await opsResellerApi.queue());
      setError("");
    } catch {
      setError("Gagal memuat antrean. Coba lagi.");
    } finally {
      setLoadingQueue(false);
    }
  }, []);

  const loadResellers = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await opsResellerApi.resellers();
      setResellers(res.data);
      if (typeof res.default_discount_percent === "number") setDefaultDiscount(res.default_discount_percent);
      if (Array.isArray(res.levels) && res.levels.length === 3) setLevelTiers(res.levels);
    } catch {
      setError("Gagal memuat daftar reseller.");
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    loadStats();
    loadQueue();
    loadResellers();
  }, [loadStats, loadQueue, loadResellers]);

  const refreshAll = useCallback(() => {
    loadStats();
    loadQueue();
    loadResellers();
  }, [loadStats, loadQueue, loadResellers]);

  const antre = stats?.perlu_dicek ?? 0;
  const tabAktif = TABS.find((item) => item.isi.some((bagian) => bagian.key === tab)) ?? TABS[0];
  const ringkas: { label: string; value: number | undefined; tab: TabKey; icon: LucideIcon; ingat?: boolean }[] = [
    { label: "Perlu dicek", value: stats?.perlu_dicek, tab: "perlu-dicek", icon: ClipboardList, ingat: antre > 0 },
    { label: "Pesanan bulan ini", value: stats?.pesanan_bulan_ini, tab: "riwayat", icon: ShoppingBag },
    { label: "Reseller aktif", value: stats?.aktif, tab: "data", icon: Users },
  ];

  return (
    <div className="tp rsa" data-variant={variant}>
      <div className="rsa-atas">
        <header className="tp-banner rsa-banner">
          <PemandanganBanner jenis="pelabuhan" />
          <div className="rsa-judul">
            <span aria-hidden="true"><Store size={22} /></span>
            <div>
              <h1>Reseller</h1>
              <p>Akun, saldo, dan pesanan reseller</p>
            </div>
          </div>
          <div className="rsa-saldo">
            <span>Saldo titipan semua reseller</span>
            <strong>{stats ? rupiah(stats.total_saldo) : "…"}</strong>
          </div>
        </header>
        <ul className="rsa-ringkas">
          {ringkas.map((item) => {
            const Icon = item.icon;
            return (
              <li key={item.tab}>
                <button type="button" className={item.ingat ? "ingat" : undefined} onClick={() => setTab(item.tab)}>
                  <span className="ikon" aria-hidden="true"><Icon size={20} /></span>
                  <span className="nama">{item.label}</span>
                  <b>{item.value === undefined ? "…" : item.value.toLocaleString("id-ID")}</b>
                  <ChevronRight className="panah" size={18} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <nav className="rsa-tab" aria-label="Bagian menu Reseller">
        {TABS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              aria-current={item === tabAktif ? "page" : undefined}
              onClick={(e) => {
                if (item !== tabAktif) setTab(item.isi[0].key);
                e.currentTarget.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
              }}
            >
              <Icon size={17} aria-hidden="true" />
              {item.label}
              {item.isi[0].key === "perlu-dicek" && antre > 0 ? <em>{antre}</em> : null}
            </button>
          );
        })}
      </nav>

      {tabAktif.isi.length > 1 ? (
        <div className="rsa-saring" role="group" aria-label={`Bagian ${tabAktif.label}`}>
          {tabAktif.isi.map((bagian) => (
            <button key={bagian.key} type="button" aria-pressed={tab === bagian.key} onClick={() => setTab(bagian.key)}>
              {bagian.label}
            </button>
          ))}
        </div>
      ) : null}

      {error ? <p className="rsa-pesan salah" role="alert">{error}</p> : null}

      {tab === "perlu-dicek" ? (
        <QueueTab queue={queue} loading={loadingQueue} onChanged={refreshAll} onOpenOrder={openOrder} />
      ) : tab === "harga" ? (
        <PriceTab />
      ) : tab === "data" ? (
        <ResellersTab
          rows={resellers}
          loading={loadingList}
          defaultDiscount={defaultDiscount}
          levels={levelTiers}
          onChanged={refreshAll}
          onOpenDetail={setDetail}
          onCreateOrder={(row) => {
            setCreateFor(row.id);
            setCreateKey((key) => key + 1);
            setTab("buat");
          }}
        />
      ) : tab === "buat" ? (
        <BuatPesananTab
          key={createKey}
          resellers={resellers}
          initialResellerId={createFor}
          onCreated={refreshAll}
          onGoRiwayat={() => setTab("riwayat")}
        />
      ) : tab === "riwayat" ? (
        <RiwayatTab resellers={resellers} onOpenOrder={openOrder} onChanged={refreshAll} variant={variant} />
      ) : tab === "mutasi" ? (
        <LedgerTab resellers={resellers} onChanged={refreshAll} />
      ) : tab === "materi" ? (
        <MateriTab />
      ) : (
        <SettingsTab onChanged={refreshAll} />
      )}

      {detail ? (
        <ResellerDetailDrawer
          row={detail}
          defaultDiscount={defaultDiscount}
          tema={variant === "panel" ? "warna" : "mono"}
          onClose={() => setDetail(null)}
          onOpenOrder={openOrder}
        />
      ) : null}

      <TransaksiDetailDrawer
        open={!!orderDetail}
        order={orderDetail}
        variant="panel"
        owner={variant === "panel" ? "panel" : "ops"}
        onResiCreated={async (patch: Record<string, unknown>, refreshFromServer = false) => {
          if (refreshFromServer && orderDetail?.order_number) {
            await openOrder(orderDetail.order_number);
            return;
          }
          setOrderDetail((prev: any) => (prev ? { ...prev, ...patch } : prev));
        }}
        onClose={() => setOrderDetail(null)}
        onEdit={keTransaksi}
        onCancel={keTransaksi}
        onDelete={keTransaksi}
      />
    </div>
  );
}
