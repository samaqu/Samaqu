"use client";

/**
 * Halaman "Transaksi" dashboard internal (/ops).
 *
 * Tata letaknya memakai layout menu Transaksi panel admin (KPI, tab tahap, filter
 * "belum di packing", pencarian, navigasi bulan, filter tanggal/sumber) tetapi dengan
 * tema dashboard ops (putih/slate + aksen biru), bukan tema berry panel.
 *
 * Datanya BUKAN tabel baru: baris di sini adalah pesanan di tabel `orders` yang sama
 * dengan website (jadi penjualan dari checkout otomatis muncul), ditambah transaksi
 * manual yang dicatat lewat tombol "Tambah Transaksi".
 */

import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, SlidersHorizontal } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { base44 } from "@/lib/ops-api";
import { SALE_BASIS_NOTE, SALE_STATUSES, orderRevenue, saleCount } from "@/lib/transaksi";
import { matchesStage } from "@/lib/order-flow";
import { isGosend } from "@/lib/gosend";
import { daysToDeadline, deadlineText } from "@/lib/preorder";
import PreorderDemandTable from "@/components/ops/transaksi/PreorderDemandTable";
import PreorderRestockPanel from "@/components/ops/transaksi/PreorderRestockPanel";
import PreorderReminderCard from "@/components/ops/transaksi/PreorderReminderCard";
import { countByStage, stageCounts, stageTabsWithCounts } from "@/lib/order-shared";
import DateFilter from "@/components/ops/leads/DateFilter";
import ConfirmDeleteModal from "@/components/ops/ConfirmDeleteModal";
import ConfirmDialog from "@/components/ops/ConfirmDialog";
import PreorderDpDialog from "@/components/ops/transaksi/PreorderDpDialog";
import PreorderReasonDialog from "@/components/ops/transaksi/PreorderReasonDialog";
import TransaksiFormModal from "@/components/ops/transaksi/TransaksiFormModal";
import TransaksiDetailDrawer from "@/components/ops/transaksi/TransaksiDetailDrawer";
import { KartuCekPesanan, LembarResiMassal } from "@/components/ops/transaksi/CetakResiMassal";
import KartuSisaDp from "@/components/ops/transaksi/KartuSisaDp";
import KartuCetakProduksi, { TandaProduksi } from "@/components/ops/transaksi/KartuCetakProduksi";
import { alasanTidakMassal } from "@/lib/resi-massal";
import ResellerEditItemModal from "@/components/ops/transaksi/ResellerEditItemModal";
import { isResellerOrderNumber } from "@/lib/reseller/order-number";
import StageIcon from "@/components/ops/transaksi/StageIcon";
import AnimatedNumber from "@/components/AnimatedNumber";
import CountUp from "@/components/admin/CountUp";
import { MONTHS, SOURCE_STYLES, formatRupiah, formatTanggalSingkatID, itemVariantText, pad } from "@/components/ops/transaksi/transaksi-format";
import { useToast } from "@/components/ops/ui/use-toast";
import "@/app/(internal)/panel-admin/panel-transaksi.css";
import "@/app/(internal)/ops/ops-transaksi.css";

const digits = (value) => String(value ?? "").replace(/\D/g, "");
/** Bandingkan nomor HP tanpa peduli 08… / 628… / 8…. */
const phoneKey = (value) => digits(value).replace(/^0+/, "").replace(/^62/, "");

/** Menu Pre-Order: deadline produksi + sisa hari; merah = terlambat, oranye = hari ini/besok. */
// PO yang paketnya sudah berjalan (dikirim/selesai) dibahas di Transaksi, bukan di menu Pre-Order.
const poSudahJalan = (order) =>
  ["dikirim", "selesai"].includes(order.status) || ["dikirim", "selesai"].includes(order.shipping_status);

/** PO dari website yang customernya belum transfer: belum boleh disiapkan barangnya. */
const poBelumBayar = (order) => order.is_preorder === true && order.status === "pending";

/** PO yang barangnya masih harus dibuat: ikut cetak PDF produksi. */
const poProduksi = (order) => order.preorder_waiting === true && !poBelumBayar(order);

function DeadlineCell({ value }) {
  if (!value) return <span className="resi-empty">Belum diisi</span>;
  const days = daysToDeadline(value);
  const [bg, fg] = days < 0 ? ["#fee2e2", "#b91c1c"] : days <= 1 ? ["#ffedd5", "#c2410c"] : ["#f3e8ff", "#6d28d9"];
  return (
    <>
      <span style={{ display: "block", fontWeight: 700 }}>
        {new Date(`${value}T00:00:00Z`).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}
      </span>
      <span style={{ display: "inline-block", marginTop: 4, padding: "2px 9px", borderRadius: 999, background: bg, color: fg, fontSize: 11, fontWeight: 800, whiteSpace: "nowrap" }}>
        {deadlineText(days)}
      </span>
    </>
  );
}

/**
 * Direfund PENUH dan resinya belum dibuat: tidak ada yang perlu dipacking. Refund sebagian (sebagian barang, atau
 * hanya mengembalikan kelebihan bayar) tetap antre karena barangnya masih harus dikirim.
 */
const refundTanpaKirim = (order) =>
  Boolean(order.refund) &&
  !order.refund.partial &&
  order.refund.total >= orderRevenue(order) &&
  matchesStage(order, "belum_dipacking");

/** Alasan pesanan tidak ikut resi massal; "" = ikut, null = bukan antrean packing. */
const alasanCek = (order) => (refundTanpaKirim(order) ? null : alasanTidakMassal(order));
const jamCek = (iso) => new Date(iso).toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" });

/** Angka kartu ringkasan: selalu menghitung naik dari 0 (`CountUp`), juga saat datanya sudah ada di cache. */
const angkaBulat = (n) => Math.round(n).toLocaleString("id-ID");

export default function Transaksi({ variant = "ops", mode = "reguler" }) {
  // `variant="panel"` merender tampilan ala mockup (panel admin). Default "ops" = tak berubah.
  const isPanel = variant === "panel";
  // `mode="preorder"` = menu Pre-Order: halaman yang SAMA, tapi daftar hanya PO + ringkasan kebutuhan
  // + tombol "Stok sudah ready". Default "reguler": PO yang masih menunggu stok disembunyikan dari tabel.
  const isPoPage = mode === "preorder";
  const now = new Date();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [month, setMonth] = useState(now.getMonth());
  const [year, setYear] = useState(now.getFullYear());
  const [searchInput, setSearchInput] = useState("");
  const search = useDeferredValue(searchInput).trim();
  const [sourceFilter, setSourceFilter] = useState("all");
  // HP: tanggal, sumber, dan export disembunyikan di balik tombol filter.
  const [filterBuka, setFilterBuka] = useState(false);
  // Filter TAHAP (`order-flow`: Belum Bayar / Belum di Packing / …).
  const [stageFilter, setStageFilter] = useState("semua");

  // Filter TANGGAL (satu hari, WIB) — disimpan di URL seperti halaman Leads.
  const [selectedDate, setSelectedDate] = useState("");
  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get("tanggal") || "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(param)) {
      setSelectedDate(param);
      setYear(Number(param.slice(0, 4)));
      setMonth(Number(param.slice(5, 7)) - 1);
    }
  }, []);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (selectedDate) params.set("tanggal", selectedDate);
    else params.delete("tanggal");
    const qs = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
  }, [selectedDate]);

  const start = `${year}-${pad(month + 1)}-01`;
  const end = `${year}-${pad(month + 1)}-${pad(new Date(year, month + 1, 0).getDate())}`;

  const { data: orders = [], isLoading } = useQuery({
    queryKey: ["transaksi", "orders", start, end],
    queryFn: () => base44.entities.Transaction.orders({ start, end }),
    initialData: [],
    // Status bisa berubah dari cron tracking J&T tanpa interaksi halaman ini.
    refetchInterval: 120_000,
    refetchOnWindowFocus: true,
  });

  // Daftar yang tampil di halaman ini. Tabel reguler TIDAK memuat pre-order yang masih menunggu stok
  // (belum ada yang bisa dikerjakan); setelah "stok sudah ready" PO muncul di sini seperti pesanan biasa.
  // KPI Total/Omset tetap dihitung dari SEMUA pesanan (`orders`).
  const listOrders = useMemo(
    () => (isPoPage ? orders.filter((order) => order.is_preorder) : orders.filter((order) => !order.preorder_waiting)),
    [orders, isPoPage],
  );
  // Menu Pre-Order: chip Menunggu stok / Siap dikirim / Semua (pengganti tab tahap).
  const [poFilter, setPoFilter] = useState("menunggu");

  const { data: poSummary, isLoading: poSummaryLoading } = useQuery({
    queryKey: ["transaksi", "preorder-summary"],
    queryFn: () => base44.entities.Preorder.summary(),
    enabled: isPoPage,
    refetchInterval: 120_000,
  });

  const visibleOrders = useMemo(() => {
    const query = search.toLowerCase();
    const queryPhone = phoneKey(search);
    return listOrders.filter((order) => {
      if (sourceFilter !== "all" && (order.source_key || order.source) !== sourceFilter) return false;
      if (isPoPage) {
        if (poFilter === "bayar" && !poBelumBayar(order)) return false;
        if (poFilter === "menunggu" && (!order.preorder_waiting || poBelumBayar(order))) return false;
        // PO yang sudah dikirim/selesai tinggal di Transaksi: tidak dibahas lagi di menu Pre-Order.
        if (poFilter === "ready" && (order.preorder_waiting || order.status === "dibatalkan" || poSudahJalan(order))) return false;
        if (poFilter === "semua" && poSudahJalan(order)) return false;
        // Sisa DP belum dibayar (menunggu pelunasan), apa pun status stoknya.
        if (poFilter === "dp" && !order.dp_pending) return false;
      } else if (!matchesStage(order, stageFilter)) {
        // Saring per TAHAP (order-flow, sama seperti halaman Pesanan admin).
        return false;
      } else if (stageFilter === "belum_dipacking" && refundTanpaKirim(order)) {
        return false;
      }
      if (selectedDate && order.date_wib !== selectedDate) return false;
      if (!query) return true;
      if (String(order.customer_name || "").toLowerCase().includes(query)) return true;
      if (String(order.order_number || "").toLowerCase().includes(query)) return true;
      if (String(order.customer_whatsapp || "").includes(search)) return true;
      // Cari juga lewat isi kolom Produk (nama produk + kain/series/ukuran) — sumber datanya
      // sama dengan kolom itu, jadi yang terlihat di tabel itulah yang bisa dicari.
      if ((order.items || []).some((item) => `${item.product_name || ""} ${itemVariantText(item)}`.toLowerCase().includes(query))) return true;
      return queryPhone.length >= 4 && phoneKey(order.customer_whatsapp).includes(queryPhone);
    });
  }, [listOrders, isPoPage, poFilter, search, sourceFilter, stageFilter, selectedDate]);

  // Opsi filter diambil dari data yang benar-benar ada di bulan itu.
  const sourceOptions = useMemo(() => [...new Set(listOrders.map((o) => o.source_key || o.source))], [listOrders]);

  const markedDates = useMemo(() => [...new Set(listOrders.map((o) => o.date_wib).filter(Boolean))], [listOrders]);

  const filtersActive =
    Boolean(search) ||
    sourceFilter !== "all" ||
    stageFilter !== "semua" ||
    Boolean(selectedDate);

  const resetFilters = () => {
    setSearchInput("");
    setSourceFilter("all");
    setStageFilter("semua");
    setSelectedDate("");
  };

  const prevMonth = () => {
    setSelectedDate("");
    if (month === 0) {
      setMonth(11);
      setYear(year - 1);
    } else setMonth(month - 1);
  };
  const nextMonth = () => {
    setSelectedDate("");
    if (month === 11) {
      setMonth(0);
      setYear(year + 1);
    } else setMonth(month + 1);
  };

  // Export PDF: mengikuti BULAN yang dipilih (bukan filter lain). PDF dibuat server dari data yang sama dengan tabel.
  const [exportingPdf, setExportingPdf] = useState(false);
  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      const bulan = `${year}-${pad(month + 1)}`;
      const res = await fetch(`/api/ops/transaksi/report?bulan=${bulan}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => null);
        throw new Error(payload?.error || `Gagal membuat PDF (${res.status})`);
      }
      const blob = await res.blob();
      const match = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = match?.[1] || `Laporan-Transaksi-SAMAQU-${MONTHS[month]}-${year}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast({ title: "Export PDF gagal", description: err?.message || "Coba lagi sebentar.", variant: "destructive" });
    } finally {
      setExportingPdf(false);
    }
  };

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [resellerEdit, setResellerEdit] = useState(null);
  const [detail, setDetail] = useState(null);

  // ── Cek pesanan lalu buat resi sekaligus (hanya menu Transaksi, bukan menu Pre-Order) ──
  // Antrean mengikuti daftar yang tampil, jadi filter tanggal/sumber/pencarian ikut berlaku.
  const antreanCek = useMemo(() => (isPoPage ? [] : visibleOrders.filter((order) => alasanCek(order) === "")), [isPoPage, visibleOrders]);
  const dilewatiCek = useMemo(() => (isPoPage ? 0 : visibleOrders.filter((order) => alasanCek(order)).length), [isPoPage, visibleOrders]);
  const [resiMassal, setResiMassal] = useState(null);
  const posisiCek = detail ? antreanCek.findIndex((order) => order.order_number === detail.order_number) : -1;
  /** Pesanan belum dicek berikutnya setelah `nomor`, memutar ke awal daftar. */
  const cekBerikutnya = (nomor = "") => {
    const i = antreanCek.findIndex((order) => order.order_number === nomor);
    return [...antreanCek.slice(i + 1), ...antreanCek.slice(0, Math.max(i, 0))].find((order) => !order.packing_checked_at) || null;
  };
  const cekMutation = useMutation({
    mutationFn: ({ order, checked }) => base44.entities.Transaction.packingCheck(order.order_number, checked, order.packing_key),
    onSuccess: (hasil, { order, checked }) => {
      const patch = { packing_checked_at: hasil.packing_checked_at, packing_checked_by: hasil.packing_checked_by };
      queryClient.setQueryData(["transaksi", "orders", start, end], (rows) =>
        Array.isArray(rows) ? rows.map((row) => (row.order_number === order.order_number ? { ...row, ...patch } : row)) : rows,
      );
      if (!checked) {
        setDetail((current) => (current?.order_number === order.order_number ? { ...current, ...patch } : current));
        return;
      }
      const lanjut = cekBerikutnya(order.order_number);
      setDetail(lanjut);
      if (!lanjut) toast({ title: "Semua pesanan sudah dicek", description: "Resinya bisa dibuat sekaligus.", variant: "success" });
    },
    onError: (error) => {
      queryClient.invalidateQueries({ queryKey: ["transaksi"] });
      toast({ title: "Gagal menyimpan tanda cek", description: error instanceof Error ? error.message : "Coba lagi.", variant: "destructive" });
    },
  });

  // ── Cetak PDF produksi (menu Pre-Order). Yang dihitung hanya pilihan yang sedang tampil, jadi filter tidak menyembunyikan
  // PO yang ikut tercetak.
  const [pilihanProduksi, setPilihanProduksi] = useState(() => new Set());
  const daftarProduksi = useMemo(() => (isPoPage ? visibleOrders.filter(poProduksi) : []), [isPoPage, visibleOrders]);
  const terpilihProduksi = daftarProduksi.filter((order) => pilihanProduksi.has(order.order_number));
  const pilihProduksi = (nomor) =>
    setPilihanProduksi((lama) => {
      const baru = new Set(lama);
      if (!baru.delete(nomor)) baru.add(nomor);
      return baru;
    });

  // Drawer yang sedang terbuka ikut memakai baris terbaru setelah polling.
  useEffect(() => {
    if (!detail) return;
    const fresh = orders.find((o) => o.order_number === detail.order_number);
    if (fresh && fresh !== detail) setDetail(fresh);
  }, [orders, detail]);

  /**
   * Buka detail langsung dari tautan `?order=NOMOR-PESANAN`.
   *
   * Dipakai menu Retur (`ReturnsView`) supaya "No. Pesanan" pada detail retur bisa diklik dan
   * membuka pesanan aslinya di sini. Tanpa ini parameter diabaikan dan admin mendarat di daftar
   * tanpa tahu pesanan mana yang dimaksud.
   *
   * Dibaca sekali saat halaman dibuka. `getOrder` membaca langsung ke database (bukan menunggu
   * daftar bulan berjalan), jadi pesanan lama tetap terbuka walau bulannya sudah berganti.
   */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const wanted = String(new URLSearchParams(window.location.search).get("order") || "").trim();
    if (!wanted) return;
    let cancelled = false;
    base44.entities.Transaction.getOrder(wanted)
      .then((found) => {
        if (!cancelled && found) setDetail(found);
      })
      .catch(() => {
        // Pesanan tidak ditemukan / gagal dibaca: daftar tetap tampil normal tanpa drawer.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const [cancelTarget, setCancelTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);

  // Pre-order: batal/hapus lewat dialog alasan wajib (bukan konfirmasi biasa).
  const cancelMutation = useMutation({
    mutationFn: ({ order, why }) => base44.entities.Transaction.cancel(order.order_number, why),
    onSuccess: (result) => {
      // Stok dikembalikan oleh jalur pembatalan yang sama dengan panel admin.
      queryClient.invalidateQueries({ queryKey: ["transaksi"] });
      toast({ title: "✅ Transaksi dibatalkan", description: `No. Order ${result?.order_number ?? ""}`, variant: "success" });
      setCancelTarget(null);
      setDetail(null);
    },
    onError: (error) =>
      toast({
        title: "Gagal membatalkan",
        description: error instanceof Error ? error.message : "Coba lagi.",
        variant: "destructive",
      }),
  });

  /**
   * Hapus transaksi manual (untuk membuang data uji). Server menolak kalau pesanan sudah punya
   * resi J&T atau kalau itu pesanan website, dan mengembalikan stok lebih dulu.
   */
  const deleteMutation = useMutation({
    mutationFn: ({ order, why }) => base44.entities.Transaction.deleteOrder(order.order_number, why),
    onSuccess: (result, { order }) => {
      queryClient.invalidateQueries({ queryKey: ["transaksi"] });
      setDeleteTarget(null);
      setDetail((current) => (current?.order_number === order.order_number ? null : current));
      toast({
        title: "✅ Transaksi dihapus",
        description: `${result?.order_number || order.order_number} · stok sudah dikembalikan`,
        variant: "success",
      });
    },
    onError: (error) =>
      toast({
        title: "Gagal menghapus",
        description: error instanceof Error ? error.message : "Coba lagi.",
        variant: "destructive",
      }),
  });

  /**
   * "Catat pelunasan" sisa DP satu PO. Tidak ada uang yang diproses sistem: ini hanya mencatat bahwa
   * sisanya sudah dibayar (diterima di luar sistem), lalu resi dan pengiriman dibuka. Selalu lewat
   * dialog konfirmasi supaya tidak tercatat lunas karena klik tak sengaja.
   */
  const [settleTarget, setSettleTarget] = useState(null);
  const settleMutation = useMutation({
    mutationFn: (order) => base44.entities.Preorder.settle(order.order_number),
    onSuccess: (_result, order) => {
      setSettleTarget(null);
      // Drawer yang sedang terbuka untuk pesanan ini langsung berubah jadi lunas; daftar disegarkan dari server.
      const patch = { preorder_settled_at: new Date().toISOString(), dp_pending: false, balance_due: 0, status_label: "Lunas" };
      setDetail((current) => (current && current.order_number === order.order_number ? { ...current, ...patch } : current));
      queryClient.invalidateQueries({ queryKey: ["transaksi"] });
      toast({ title: "✅ Pelunasan dicatat", description: `${order.order_number} · sudah lunas, resi dan pengiriman dibuka`, variant: "success" });
    },
    onError: (error) => {
      setSettleTarget(null);
      toast({ title: "Gagal mencatat pelunasan", description: error instanceof Error ? error.message : "Coba lagi.", variant: "destructive" });
    },
  });

  /**
   * "Ubah DP": koreksi nominal DP PO yang sisanya belum lunas (salah ketik). Simpan dulu, lalu (kalau dicentang)
   * kirim WA "DP diperbarui". Gagal kirim WA tidak membatalkan DP yang sudah tersimpan.
   */
  const [dpTarget, setDpTarget] = useState(null);
  const dpMutation = useMutation({
    mutationFn: async ({ order, amount, notify }) => {
      const saved = await base44.entities.Preorder.setDp(order.order_number, amount);
      let notified = null;
      let notifyError = "";
      if (notify) {
        try {
          await base44.entities.Preorder.notifyDp(order.order_number);
          notified = true;
        } catch (error) {
          notified = false;
          notifyError = error instanceof Error ? error.message : "WA gagal terkirim.";
        }
      }
      return { saved, notified, notifyError };
    },
    onSuccess: ({ saved, notified, notifyError }, { order }) => {
      setDpTarget(null);
      const patch = { preorder_dp_amount: saved.dp_amount, balance_due: saved.balance_due };
      setDetail((current) => (current && current.order_number === order.order_number ? { ...current, ...patch } : current));
      queryClient.invalidateQueries({ queryKey: ["transaksi"] });
      toast({
        title: "✅ DP diperbarui",
        description: `${order.order_number} · DP Rp ${formatRupiah(saved.dp_amount)}, sisa Rp ${formatRupiah(saved.balance_due)}${
          notified === true ? " · WA ke pembeli terkirim" : notified === false ? ` · WA GAGAL: ${notifyError} Kirim manual lewat Ingatkan Pelunasan.` : ""
        }`,
        variant: notified === false ? "destructive" : "success",
      });
    },
    onError: (error) => {
      toast({ title: "Gagal mengubah DP", description: error instanceof Error ? error.message : "Coba lagi.", variant: "destructive" });
    },
  });

  /** Proses semua PO yang stoknya cukup, urut siapa transfer duluan; yang belum cukup dilewati. */
  const [readyAllOpen, setReadyAllOpen] = useState(false);
  // Panel "Barang datang": isi stok + tandai ready + cetak resi tanpa pindah halaman.
  const [restockOpen, setRestockOpen] = useState(false);
  const readyAllMutation = useMutation({
    mutationFn: () => base44.entities.Preorder.readyAll(),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["transaksi"] });
      setReadyAllOpen(false);
      const done = result?.readied?.length || 0;
      const skipped = result?.skipped?.length || 0;
      const failed = result?.failed?.length || 0;
      toast({
        title: done > 0 ? `✅ ${done} pre-order ditandai ready` : "Tidak ada yang diproses",
        description: [skipped ? `${skipped} dilewati (stok belum cukup)` : "", failed ? `${failed} gagal` : ""].filter(Boolean).join(" · ") || undefined,
        variant: failed ? "destructive" : "success",
      });
    },
    onError: (error) => {
      setReadyAllOpen(false);
      toast({ title: "Gagal memproses", description: error instanceof Error ? error.message : "Coba lagi.", variant: "destructive" });
    },
  });

  /**
   * Setelah aksi resi di drawer Detail:
   * - sukses → baris yang sedang dibuka langsung diperbarui (nomor resi + status kirim), lalu
   *   daftar disegarkan supaya penanda resi muncul tanpa reload;
   * - kondisi "resi terbit tapi gagal dicatat" → data transaksi diambil ulang dari server
   *   supaya admin melihat kondisi sebenarnya.
   */
  const handleResiCreated = async (patch, refreshFromServer = false) => {
    if (patch && !refreshFromServer) {
      setDetail((current) => (current ? { ...current, ...patch } : current));
      // Perbarui baris tabel SEKARANG, tanpa menunggu refetch. Dulu tabel baru berubah
      // setelah reload karena cache daftar masih dianggap segar (staleTime 60 detik).
      queryClient.setQueryData(["transaksi", "orders", start, end], (rows) =>
        Array.isArray(rows)
          ? rows.map((row) => (row.order_number === detail?.order_number ? { ...row, ...patch } : row))
          : rows,
      );
    }
    try {
      // `staleTime: 0` memaksa ambil data server — bukan mengembalikan cache yang masih segar.
      const fresh = await queryClient.fetchQuery({ queryKey: ["transaksi", "orders", start, end], staleTime: 0 });
      if (refreshFromServer) {
        const found = (fresh || []).find((row) => row.order_number === detail?.order_number);
        if (found) setDetail(found);
      }
    } catch {
      // daftar tetap disegarkan lewat invalidasi di bawah
    }
    queryClient.invalidateQueries({ queryKey: ["transaksi"] });
  };

  // ── Data KPI tampilan transaksi ──
  // KPI dihitung dari SELURUH data bulan (bukan hasil filter) — sama seperti mockup.
  // Omset tetap memakai aturan `SALE_STATUSES` (bukan sekadar "bukan batal") supaya angkanya
  // sama dengan menu lain, bukan angka karangan.
  //
  // Jumlah TRANSAKSI memakai aturan bersama `saleCount()` (diproses/dikirim/selesai) — sama angka
  // dengan kartu "Total Transaksi" di dashboard ops dan "N transaksi" di Laporan Keuangan. Dulu
  // kartu ini menghitung SEMUA baris bulan itu, termasuk yang belum bayar & dibatalkan, jadi
  // angkanya beda sendiri dari layar lain.
  const panelKpis = useMemo(() => {
    const sold = orders.filter((order) => SALE_STATUSES.includes(order.status));
    // Hitungan per tahap memakai SATU helper bersama (`stageCounts`) — angka di sini, di
    // chip "Belum di packing", dan di tab selalu berasal dari hitungan yang sama, supaya
    // tidak mungkin lagi ada chip 0 padahal barisnya ada (kasus pesanan reseller).
    const counts = stageCounts(orders);
    return {
      total: saleCount(orders),
      // Hanya kartu OMSET yang mengikuti filter tanggal (permintaan pemilik 2026-11-13): saat
      // satu tanggal dipilih, omset = penjualan tanggal itu (`date_wib`, basis WIB yang sama
      // dengan pengelompokan bulan). Tanpa tanggal, tetap omset sebulan. Kartu lain tidak berubah.
      revenue: (selectedDate ? sold.filter((order) => order.date_wib === selectedDate) : sold).reduce(
        (sum, order) => sum + orderRevenue(order),
        0,
      ),
      unpaid: counts.belum_bayar,
      toProcess: counts.perlu_diproses - orders.filter(refundTanpaKirim).length,
    };
  }, [orders, selectedDate]);

  // Naik turun omset. Bulan berjalan dibandingkan dengan tanggal yang SAMA bulan lalu (1-26 Des vs 1-26 Nov), satu tanggal
  // dibandingkan dengan hari sebelumnya. Rumus omsetnya sama dengan kartu.
  const bulanLalu = new Date(Date.UTC(year, month, 0)); // hari terakhir bulan lalu
  const kunciLalu = bulanLalu.toISOString().slice(0, 7);
  const { data: ordersLalu } = useQuery({
    queryKey: ["transaksi", "orders", `${kunciLalu}-01`, bulanLalu.toISOString().slice(0, 10)],
    queryFn: () => base44.entities.Transaction.orders({ start: `${kunciLalu}-01`, end: bulanLalu.toISOString().slice(0, 10) }),
    enabled: !isPoPage,
    staleTime: 10 * 60_000,
  });
  const pembanding = useMemo(() => {
    if (!ordersLalu) return null;
    const hariIni = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    if (start > hariIni) return null;
    const omset = (list, cocok) =>
      list.filter((o) => SALE_STATUSES.includes(o.status) && cocok(o.date_wib)).reduce((sum, o) => sum + orderRevenue(o), 0);
    let dulu;
    let label;
    let penuh = null; // bulan berjalan: total bulan lalu sebulan penuh, supaya tidak disangka itu pembandingnya
    if (selectedDate) {
      const kemarin = new Date(Date.parse(`${selectedDate}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
      dulu = omset(kemarin >= start ? orders : ordersLalu, (d) => d === kemarin);
      label = "hari sebelumnya";
    } else {
      const namaBulan = MONTHS[bulanLalu.getUTCMonth()].slice(0, 3);
      const berjalan = start.slice(0, 7) === hariIni.slice(0, 7);
      const sampai = berjalan ? Math.min(Number(hariIni.slice(8)), bulanLalu.getUTCDate()) : 31;
      dulu = omset(ordersLalu, (d) => Number(String(d).slice(8)) <= sampai);
      if (berjalan) penuh = { nama: MONTHS[bulanLalu.getUTCMonth()], omset: omset(ordersLalu, () => true) };
      label = berjalan ? `1 sampai ${sampai} ${namaBulan}` : MONTHS[bulanLalu.getUTCMonth()];
    }
    return dulu > 0 ? { omset: dulu, persen: ((panelKpis.revenue - dulu) / dulu) * 100, label, penuh } : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- bulanLalu ditentukan oleh year + month (lewat start)
  }, [ordersLalu, orders, selectedDate, start, panelKpis.revenue]);

  // Tab = TAHAP resmi aplikasi (`ORDER_STAGE_TABS_VISIBLE` order-flow — SAMA dengan halaman
  // Pesanan admin). "Belum di Packing" SENGAJA tidak jadi tab: ia sub-status dari `diproses`
  // dan tampil sebagai chip filter di baris filter (lihat `belumDipacking` di bawah).
  // Angkanya tetap dari helper yang sama, jadi chip dan isi tabel tidak mungkin berbeda.
  // Dihitung dari daftar yang TAMPIL (tanpa PO menunggu stok) supaya angka tab = isi tabel.
  const stageTabs = useMemo(() => stageTabsWithCounts(listOrders), [listOrders]);

  const belumDipacking = useMemo(() => countByStage(listOrders.filter((order) => !refundTanpaKirim(order)), "belum_dipacking"), [listOrders]);

  // Ringkasan menu Pre-Order (dari semua PO bulan terpilih + antrean stok dari server).
  const poStats = useMemo(() => {
    const bayar = listOrders.filter(poBelumBayar).length;
    const waiting = listOrders.filter((order) => order.preorder_waiting && !poBelumBayar(order)).length;
    // "Siap dikirim": stok sudah ready, belum dikirim. Yang sudah dikirim/selesai tinggal di Transaksi.
    const ready = listOrders.filter((order) => order.is_preorder && !order.preorder_waiting && order.status !== "dibatalkan" && !poSudahJalan(order)).length;
    const aktif = listOrders.filter((order) => !poSudahJalan(order)).length;
    // PO ber-DP yang sisanya belum dilunasi (nominalnya di KartuSisaDp).
    const dp = listOrders.filter((order) => order.dp_pending).length;
    return { bayar, waiting, ready, aktif, total: listOrders.length, dp };
  }, [listOrders]);

  // Tab "Belum lunas" hilang saat pelunasan terakhir dicatat: jangan tinggal di filter yang kosong.
  useEffect(() => {
    if (poFilter === "dp" && poStats.dp === 0) setPoFilter("semua");
  }, [poFilter, poStats.dp]);

  // Warna badge STATUS pesanan (bukan tahap packing) untuk tabel panel.
  const PANEL_STATUS_COLOR = { pending: "bayar", diproses: "siap", dikirim: "kirim", selesai: "selesai", dibatalkan: "batal" };

  // Modal/overlay dipakai bersama oleh tampilan ops & panel supaya tidak ada logika kembar.
  const overlays = (
    <>
      <TransaksiFormModal
        isOpen={formOpen}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
        }}
        initialData={editing}
        onSaved={() => queryClient.invalidateQueries({ queryKey: ["transaksi"] })}
        variant={isPanel ? "panel" : "ops"}
        presetPreorder={isPoPage}
      />

      <TransaksiDetailDrawer
        open={!!detail}
        order={detail}
        cek={
          posisiCek >= 0
            ? {
                posisi: posisiCek + 1,
                total: antreanCek.length,
                adaLanjut: Boolean(cekBerikutnya(detail.order_number)),
                sibuk: cekMutation.isPending,
                onTandai: (checked) => cekMutation.mutate({ order: detail, checked }),
                onLanjut: () => setDetail(cekBerikutnya(detail.order_number)),
              }
            : null
        }
        variant="panel"
        owner={isPanel ? "panel" : "ops"}
        onResiCreated={handleResiCreated}
        onClose={() => setDetail(null)}
        onEdit={(order) => {
          setDetail(null);
          if (order.source_key === "reseller" || isResellerOrderNumber(order.order_number)) {
            setResellerEdit(order);
            return;
          }
          setEditing(order);
          setFormOpen(true);
        }}
        onCancel={(order) => setCancelTarget(order)}
        onDelete={(order) => setDeleteTarget(order)}
        onSettle={(order) => setSettleTarget(order)}
        onEditDp={(order) => setDpTarget(order)}
        onProduksiDicetak={() => queryClient.invalidateQueries({ queryKey: ["transaksi"] })}
        onRefunded={() => {
          setDetail(null);
          queryClient.invalidateQueries({ queryKey: ["transaksi"] });
          toast({ title: "Refund dicatat", variant: "success" });
        }}
      />

      <LembarResiMassal
        orders={resiMassal}
        onClose={() => setResiMassal(null)}
        onSelesai={() => queryClient.invalidateQueries({ queryKey: ["transaksi"] })}
      />

      {resellerEdit ? (
        <ResellerEditItemModal
          order={resellerEdit}
          onClose={() => setResellerEdit(null)}
          onSaved={() => {
            setResellerEdit(null);
            queryClient.invalidateQueries({ queryKey: ["transaksi"] });
            toast({ title: "Ukuran/warna diperbarui", variant: "success" });
          }}
        />
      ) : null}

      {/* Catat pelunasan sisa DP pre-order (konfirmasi dulu; tidak ada uang yang diproses sistem). */}
      <ConfirmDialog
        open={!!settleTarget}
        title="Catat pelunasan?"
        message={
          settleTarget
            ? `Sisa Rp ${formatRupiah(settleTarget.balance_due)} dari ${settleTarget.order_number} (${settleTarget.customer_name}) sudah dibayar customer? Setelah dicatat, pesanan jadi lunas dan resi bisa dibuat. Sistem hanya mencatat; uangnya tidak diproses di sini.`
            : ""
        }
        confirmLabel="Ya, sudah lunas"
        zIndex={10000}
        busy={settleMutation.isPending}
        onConfirm={() => settleTarget && settleMutation.mutate(settleTarget)}
        onCancel={() => setSettleTarget(null)}
      />

      {/* Ubah DP pre-order (koreksi nominal; sistem hanya mencatat angka). */}
      <PreorderDpDialog order={dpTarget} isBusy={dpMutation.isPending} onClose={() => setDpTarget(null)} onConfirm={(payload) => dpMutation.mutate(payload)} />

      {/* Pre-order: batal/hapus wajib beralasan (kebijakan: PO tidak dapat dibatalkan ke customer). */}
      <PreorderReasonDialog
        isOpen={!!cancelTarget?.is_preorder}
        action="batal"
        dpAmount={cancelTarget?.preorder_dp_amount}
        itemName={cancelTarget ? `${cancelTarget.order_number} · ${cancelTarget.customer_name}` : undefined}
        isBusy={cancelMutation.isPending}
        onClose={() => setCancelTarget(null)}
        onConfirm={(why) => cancelMutation.mutate({ order: cancelTarget, why })}
      />
      <PreorderReasonDialog
        isOpen={!!deleteTarget?.is_preorder}
        action="hapus"
        dpAmount={deleteTarget?.preorder_dp_amount}
        itemName={deleteTarget ? `${deleteTarget.order_number} · ${deleteTarget.customer_name}` : undefined}
        isBusy={deleteMutation.isPending}
        onClose={() => setDeleteTarget(null)}
        onConfirm={(why) => deleteMutation.mutate({ order: deleteTarget, why })}
      />

      {isPoPage ? (
        <PreorderRestockPanel
          open={restockOpen}
          onClose={() => setRestockOpen(false)}
          demand={poSummary?.demand || []}
          orders={poSummary?.orders || []}
          onOpenOrder={(orderNumber) => {
            // Drawer detail (z lebih tinggi) terbuka di atas panel; menutupnya kembali ke daftar resi.
            const target = orders.find((order) => order.order_number === orderNumber);
            if (target) setDetail(target);
          }}
        />
      ) : null}

      <ConfirmDeleteModal
        isOpen={isPoPage && readyAllOpen}
        onClose={() => setReadyAllOpen(false)}
        onConfirm={() => readyAllMutation.mutate()}
        title="Proses semua yang stoknya cukup?"
        message={`${poSummary?.ready_now_count || 0} pre-order akan ditandai ready dan stoknya dipotong, urut siapa transfer duluan. Yang stoknya belum cukup dilewati.`}
        confirmLabel="Proses"
        busyLabel="Memproses..."
        isDeleting={readyAllMutation.isPending}
      />

      <ConfirmDeleteModal
        isOpen={!!cancelTarget && !cancelTarget.is_preorder}
        onClose={() => setCancelTarget(null)}
        onConfirm={() => cancelMutation.mutate({ order: cancelTarget })}
        title="Batalkan transaksi ini?"
        itemName={cancelTarget ? `${cancelTarget.order_number} · ${cancelTarget.customer_name}` : undefined}
        message={
          cancelTarget?.awb_no
            ? `Resi J&T ${cancelTarget.awb_no} akan dibatalkan (void) LEBIH DULU di J&T. Kalau paketnya sudah dijemput/diproses J&T, pembatalan akan ditolak dan stok tidak dikembalikan.`
            : "Stok produk dikembalikan kalau pesanannya belum dikirim."
        }
        confirmLabel="Batalkan"
        busyLabel="Membatalkan..."
        isDeleting={cancelMutation.isPending}
      />

      <ConfirmDeleteModal
        isOpen={!!deleteTarget && !deleteTarget.is_preorder}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => deleteMutation.mutate({ order: deleteTarget })}
        title="Hapus transaksi ini?"
        itemName={deleteTarget ? `${deleteTarget.order_number} · ${deleteTarget.customer_name}` : undefined}
        message={
          deleteTarget?.awb_no
            ? "Transaksi, produk, dan riwayat resinya dihapus permanen. Resinya sudah di-void saat pembatalan — kalau ragu, cek dulu di J&T. Tindakan ini tidak bisa dibatalkan."
            : "Transaksi dan produknya dihapus permanen, dan stok dikembalikan lebih dulu. Tindakan ini tidak bisa dibatalkan."
        }
        confirmLabel="Hapus"
        busyLabel="Menghapus..."
        isDeleting={deleteMutation.isPending}
      />
    </>
  );

  return (
    <div className={isPanel ? undefined : "ops-tx"}>
        {isPoPage ? (
          <>
            <section className="ks" data-testid="preorder-kpis">
              <div className="card k">
                <small>Menunggu stok</small>
                <b style={{ color: "#7e22ce" }}>
                  <AnimatedNumber value={isLoading || poSummaryLoading ? 0 : poSummary?.waiting_count ?? poStats.waiting} />
                </b>
                <i>Sudah bayar (Lunas atau DP), belum diproses</i>
              </div>
              <div className="card k">
                <small>Bisa diproses sekarang</small>
                <b style={{ color: "#2e64c9" }}>
                  <AnimatedNumber value={isLoading || poSummaryLoading ? 0 : poSummary?.ready_now_count ?? 0} />
                </b>
                <i>Stok cukup, urut siapa transfer duluan</i>
              </div>
              <div className="card k">
                <small>Siap dikirim</small>
                <b><AnimatedNumber value={isLoading ? 0 : poStats.ready} /></b>
                <i>Stok ready, tinggal cetak resi dan kirim</i>
              </div>
              <div className="card k">
                <small>Total pre-order {MONTHS[month]} {year}</small>
                <b><AnimatedNumber value={isLoading ? 0 : poStats.total} /></b>
                <i>Termasuk yang dibatalkan</i>
              </div>
            </section>

            <PreorderReminderCard />

            {/* Ringkasan kebutuhan barang: apa yang harus datang supaya PO bisa diproses. Baca-saja. */}
            {(poSummary?.demand || []).length > 0 ? <PreorderDemandTable demand={poSummary.demand} onRestock={() => setRestockOpen(true)} /> : null}
          </>
        ) : (
        <section className="ks ks-tx">
          <div className="card k">
            <small>Total transaksi</small>
            <b><CountUp value={isLoading ? 0 : panelKpis.total} format={angkaBulat} duration={1200} /></b>
            {/* Keterangan kartu (permintaan pemilik 2026-10-24): angka besar = transaksi diakui
                (`saleCount`), jadi keterangannya menyebut status yang TIDAK dihitung —
                `SALE_BASIS_NOTE` ("Di luar batal & belum bayar"), kalimat yang sama di dashboard
                admin, panel Order Management, dan beranda panel admin. Keterangan ini selalu
                tampil (tidak berganti jadi teks loading). */}
            <i>{SALE_BASIS_NOTE}</i>
          </div>
          <div className="card k">
            <div className="k-atas">
              <small>Omset {selectedDate ? formatTanggalSingkatID(selectedDate) : `${MONTHS[month]} ${year}`}</small>
              {!isLoading && pembanding ? (
                <span className={`k-persen ${pembanding.persen >= 0 ? "naik" : "turun"}`}>
                  {pembanding.persen >= 0 ? "Naik" : "Turun"} {Math.abs(pembanding.persen).toLocaleString("id-ID", { maximumFractionDigits: 1 })}%
                </span>
              ) : null}
            </div>
            <b><CountUp value={isLoading ? 0 : panelKpis.revenue} format={(n) => `Rp ${formatRupiah(Math.round(n))}`} duration={1200} /></b>
          </div>
          <div className="card k">
            <small>Belum bayar</small>
            <b style={{ color: "#c76f00" }}><CountUp value={isLoading ? 0 : panelKpis.unpaid} format={angkaBulat} duration={1200} /></b>
            <i>Perlu follow-up</i>
          </div>
          <div className="card k">
            <small>Perlu diproses</small>
            <b style={{ color: "#2e64c9" }}><CountUp value={isLoading ? 0 : panelKpis.toProcess} format={angkaBulat} duration={1200} /></b>
            <i>Packing + siap kirim</i>
          </div>
        </section>
        )}
        {!isPoPage ? (
          <dl className="ks-ket">
            {!isLoading && pembanding ? (
              <div>
                <dt>{pembanding.label[0].toUpperCase() + pembanding.label.slice(1)}</dt>
                <dd><b>Rp {formatRupiah(pembanding.omset)}</b> {pembanding.persen >= 0 ? "Naik" : "Turun"} Rp {formatRupiah(Math.abs(panelKpis.revenue - pembanding.omset))}</dd>
              </div>
            ) : null}
            {!isLoading && pembanding?.penuh ? (
              <div>
                <dt>{pembanding.penuh.nama} sebulan penuh</dt>
                <dd>
                  <b>Rp {formatRupiah(pembanding.penuh.omset)}</b>{" "}
                  {panelKpis.revenue < pembanding.penuh.omset
                    ? `Kurang Rp ${formatRupiah(pembanding.penuh.omset - panelKpis.revenue)} lagi`
                    : `Sudah lewat Rp ${formatRupiah(panelKpis.revenue - pembanding.penuh.omset)}`}
                </dd>
              </div>
            ) : null}
            {/* Aturan hitung omset (sama dengan AI Performance): produk saja, tanpa ongkir, tanpa batal. */}
            <div>
              <dt>Cara hitung omset</dt>
              <dd>Harga produk saja, tanpa ongkir dan batal</dd>
            </div>
          </dl>
        ) : null}

        <div className="bar">
          <div className="tabs">
            {isPoPage
              ? [
                  { key: "bayar", label: "Belum bayar", count: poStats.bayar, stage: "belum_bayar" },
                  { key: "menunggu", label: "Menunggu stok", count: poStats.waiting, stage: "menunggu_stok" },
                  { key: "ready", label: "Siap dikirim", count: poStats.ready, stage: "belum_dipacking" },
                  // Muncul hanya kalau ada PO ber-DP yang menunggu pelunasan (tab tidak ramai untuk PO Lunas).
                  ...(poStats.dp > 0 ? [{ key: "dp", label: "Sisa DP belum lunas", count: poStats.dp, stage: "belum_bayar" }] : []),
                  { key: "semua", label: "Semua", count: poStats.aktif, stage: "semua" },
                ].map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    data-testid={`po-tab-${tab.key}`}
                    className={`tab${poFilter === tab.key ? " on" : ""}`}
                    onClick={() => setPoFilter(tab.key)}
                  >
                    <span className="ti">
                      <StageIcon stage={tab.stage} />
                    </span>
                    <span className="tl2">{tab.label}</span>
                    <em>{tab.count}</em>
                  </button>
                ))
              : stageTabs.map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    className={`tab${stageFilter === tab.key ? " on" : ""}`}
                    onClick={() => setStageFilter(tab.key)}
                  >
                    <span className="ti">
                      <StageIcon stage={tab.key} />
                    </span>
                    <span className="tl2">{tab.label}</span>
                    <em>{tab.count}</em>
                  </button>
                ))}
          </div>

          <div className={`f${filterBuka ? " buka" : ""}`}>
            <input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Cari nama, HP, no. pesanan"
              aria-label="Cari transaksi"
            />
            {isPanel ? (
              <button type="button" className="f-buka" aria-expanded={filterBuka} aria-label="Filter lainnya" onClick={() => setFilterBuka((buka) => !buka)}>
                <SlidersHorizontal size={19} aria-hidden="true" />
                {selectedDate || sourceFilter !== "all" ? <em>{(selectedDate ? 1 : 0) + (sourceFilter !== "all" ? 1 : 0)}</em> : null}
              </button>
            ) : null}
            {/* Filter cepat khusus admin: antrean pesanan yang belum dipacking.
                Bukan tab — packing adalah sub-status dari pesanan `diproses`. */}
            {isPoPage ? null : (
              <button
                type="button"
                className={`packf${stageFilter === "belum_dipacking" ? " on" : ""}`}
                onClick={() => setStageFilter((current) => (current === "belum_dipacking" ? "semua" : "belum_dipacking"))}
                aria-pressed={stageFilter === "belum_dipacking"}
                title="Tampilkan hanya pesanan yang belum dipacking"
              >
                Belum di packing
                <em>{belumDipacking}</em>
              </button>
            )}
            <div className="ptx-month">
              <button type="button" onClick={prevMonth} aria-label="Bulan sebelumnya">
                ‹
              </button>
              <b>
                {MONTHS[month]} {year}
              </b>
              <button type="button" onClick={nextMonth} aria-label="Bulan berikutnya">
                ›
              </button>
            </div>
            <DateFilter
              value={selectedDate}
              onChange={setSelectedDate}
              month={month}
              year={year}
              onMonthChange={(nextYear, nextMonthIndex) => {
                setYear(nextYear);
                setMonth(nextMonthIndex);
              }}
              markedDates={markedDates}
              markedLabel="ada transaksi"
            />
            <select value={sourceFilter} onChange={(event) => setSourceFilter(event.target.value)} aria-label="Filter sumber">
              <option value="all">Semua sumber</option>
              {sourceOptions.map((source) => (
                <option key={source} value={source}>
                  {SOURCE_STYLES[source]?.label || source}
                </option>
              ))}
            </select>
            {filtersActive ? (
              <button type="button" className="btn-sec" onClick={resetFilters}>
                Reset
              </button>
            ) : null}
            {isPoPage && poSummary?.ready_now_count > 0 ? (
              <button
                type="button"
                className="btn-sec"
                data-testid="po-ready-all"
                disabled={readyAllMutation.isPending}
                onClick={() => setReadyAllOpen(true)}
                title="Tandai ready semua pre-order yang stoknya cukup, urut siapa transfer duluan"
              >
                Proses yang stoknya cukup ({poSummary.ready_now_count})
              </button>
            ) : null}
            {isPoPage ? null : (
              <button
                type="button"
                className="btn-sec f-export"
                onClick={handleExportPdf}
                disabled={exportingPdf}
                title={`Unduh laporan transaksi ${MONTHS[month]} ${year} (PDF)`}
              >
                {exportingPdf ? "Menyiapkan…" : "Export PDF"}
              </button>
            )}
            <button
              type="button"
              className="btn"
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              {isPoPage ? "Tambah Pre-Order" : "Tambah Transaksi"}
            </button>
          </div>
        </div>

        {stageFilter === "belum_dipacking" && !isLoading ? (
          <KartuCekPesanan
            antrean={antreanCek}
            dilewati={dilewatiCek}
            onCek={() => setDetail(cekBerikutnya())}
            onBuat={() => setResiMassal(antreanCek.filter((order) => order.packing_checked_at))}
          />
        ) : null}

        {isPoPage && poFilter === "dp" && !isLoading ? (
          <KartuSisaDp daftar={visibleOrders} periode={selectedDate ? formatTanggalSingkatID(selectedDate) : `${MONTHS[month]} ${year}`} />
        ) : null}

        {isPoPage && !isLoading ? (
          <KartuCetakProduksi
            daftar={daftarProduksi}
            terpilih={terpilihProduksi}
            onPilih={(daftar) => setPilihanProduksi(new Set(daftar.map((order) => order.order_number)))}
            onSelesai={() => queryClient.invalidateQueries({ queryKey: ["transaksi"] })}
          />
        ) : null}

        <div className="card tw">
          {isLoading ? (
            <div style={{ padding: 48, textAlign: "center", color: "#8a7d83" }}>Memuat…</div>
          ) : visibleOrders.length === 0 ? (
            <div style={{ padding: 48, textAlign: "center", color: "#8a7d83" }}>
              <b style={{ color: "#2a1a22" }}>
                {filtersActive
                  ? "Tidak ada transaksi yang cocok"
                  : isPoPage
                    ? poFilter === "bayar"
                      ? "Tidak ada pre-order yang belum bayar"
                      : poFilter === "menunggu"
                      ? `Tidak ada pre-order yang menunggu stok di ${MONTHS[month]} ${year}`
                      : `Belum ada pre-order di ${MONTHS[month]} ${year}`
                    : `Belum ada transaksi di ${MONTHS[month]} ${year}`}
              </b>
              <p style={{ fontSize: 13, marginTop: 4 }}>
                {filtersActive
                  ? "Ubah pencarian atau filter, atau tampilkan semua."
                  : isPoPage
                    ? 'Klik "Tambah Pre-Order" untuk mencatat pesanan yang customer-nya sudah transfer.'
                    : 'Klik "Tambah Transaksi" untuk mencatat penjualan manual.'}
              </p>
            </div>
          ) : (
            <table>
              {/* Lebar kolom dipatok di sini (`table-layout: fixed`) supaya semua tab tampil sama. */}
              <colgroup>
                {/* Menu Pre-Order: kolom Resi dan Status sedikit lebih lebar (ada "Menunggu stok" dan
                    tombol pelunasan DP) supaya tabel tetap muat tanpa scroll mendatar. */}
                {isPoPage ? (
                  <>
                    <col style={{ width: "21%" }} />
                    <col style={{ width: "15%" }} />
                    <col style={{ width: "19%" }} />
                    <col style={{ width: "11%" }} />
                    <col style={{ width: "15%" }} />
                    <col style={{ width: "16%" }} />
                    <col style={{ width: "3%" }} />
                  </>
                ) : (
                  <>
                    <col style={{ width: "16%" }} />
                    <col style={{ width: "20%" }} />
                    <col style={{ width: "24%" }} />
                    <col style={{ width: "11%" }} />
                    <col style={{ width: "13%" }} />
                    <col style={{ width: "12%" }} />
                    <col style={{ width: "4%" }} />
                  </>
                )}
              </colgroup>
              <thead>
                <tr>
                  <th>No. Pesanan</th>
                  <th>Pelanggan</th>
                  <th>Produk</th>
                  <th style={{ textAlign: "right" }}>Total</th>
                  <th>{!isPoPage ? "No. Resi" : poFilter === "bayar" ? "Pembayaran" : poFilter === "menunggu" ? "Deadline" : "Deadline / Resi"}</th>
                  <th>Status</th>
                  <th className="chev" />
                </tr>
              </thead>
              <tbody>
                {visibleOrders.map((order) => {
                  const firstItem = order.items?.[0] || null;
                  const extraItems = Math.max(0, (order.items?.length || 0) - 1);
                  const variantText = itemVariantText(firstItem);
                  return (
                    <tr key={order.id} onClick={() => setDetail(order)}>
                      <td data-label="No. Pesanan">
                        {isPoPage && poProduksi(order) ? (
                          <label className="cp-pilih" onClick={(event) => event.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={pilihanProduksi.has(order.order_number)}
                              onChange={() => pilihProduksi(order.order_number)}
                              aria-label={`Pilih ${order.order_number} untuk dicetak`}
                            />
                          </label>
                        ) : null}
                        <span className="id">{order.order_number}</span>
                        {/* Lencana di BARISNYA SENDIRI: kolom ini dipaksa satu baris, jadi lencana di samping
                            nomor pesanan melebarkan kolom dan memunculkan scroll mendatar. */}
                        {order.is_preorder && !isPoPage ? (
                          <em
                            data-testid="po-badge"
                            style={{ display: "block", width: "fit-content", marginTop: 2, fontStyle: "normal", fontSize: 10, fontWeight: 800, color: "#7e22ce", background: "#f3e8ff", borderRadius: 6, padding: "1px 6px" }}
                          >
                            PRE-ORDER
                          </em>
                        ) : null}
                        {order.refund ? (
                          <em
                            data-testid="refund-badge"
                            title={`${order.refund.items} direfund Rp ${formatRupiah(order.refund.total)}`}
                            style={{ display: "block", width: "fit-content", marginTop: 2, fontStyle: "normal", fontSize: 10, fontWeight: 800, color: "#b91c1c", background: "#fee2e2", borderRadius: 6, padding: "1px 6px" }}
                          >
                            {order.refund.partial ? "REFUND SEBAGIAN" : "REFUND"}
                          </em>
                        ) : null}
                        <small>
                          {formatTanggalSingkatID(order.date_wib)} · {order.time_wib}
                        </small>
                      </td>
                      <td data-label="Pelanggan">
                        <b>{order.customer_name}</b>
                        <small>{order.customer_whatsapp || "-"}</small>
                      </td>
                      <td data-label="Produk">
                        <span style={{ fontWeight: 600 }}>{firstItem ? firstItem.product_name : order.item_summary}</span>
                        <small>
                          {variantText ? `${variantText} × ${firstItem?.quantity}` : `× ${order.qty_total}`}
                          {extraItems > 0 ? ` · +${extraItems} lainnya` : ""}
                        </small>
                      </td>
                      <td className="mono" style={{ textAlign: "right" }} data-label="Total">
                        Rp {formatRupiah(order.total)}
                        <small style={{ textAlign: "right" }}>
                          {SOURCE_STYLES[order.source_key]?.label || order.source_label}
                        </small>
                      </td>
                      <td data-label={isPoPage && poBelumBayar(order) ? "Pembayaran" : isPoPage && order.preorder_waiting ? "Deadline" : "No. Resi"}>
                        {isPoPage && poBelumBayar(order) ? (
                          <span className="resi-empty">Menunggu transfer</span>
                        ) : isPoPage && order.preorder_waiting ? (
                          <>
                            <DeadlineCell value={order.preorder_deadline} />
                            <TandaProduksi order={order} />
                          </>
                        ) : (
                          <>
                        {order.awb_no ? (
                          <span
                            className={`resi-no${order.status === "dibatalkan" ? " resi-void" : ""}`}
                            title={
                              order.status === "dibatalkan"
                                ? `Resi ${order.awb_no} sudah di-void (pesanan dibatalkan)`
                                : `No. Resi J&T ${order.awb_no}`
                            }
                          >
                            {order.awb_no}
                          </span>
                        ) : isGosend(order.shipping_method) ? (
                          <span
                            style={{ display: "inline-block", padding: "3px 10px", borderRadius: 999, background: "#00880f", color: "#fff", fontSize: 11, fontWeight: 800, whiteSpace: "nowrap" }}
                          >
                            {order.shipping_method}
                          </span>
                        ) : (
                          <span className="resi-empty">–</span>
                        )}
                        {/* Penanda packing khusus pesanan lunas yang belum dikirim:
                            resi sudah dibuat = menunggu dijemput kurir J&T. */}
                        {order.status === "diproses" ? (
                          order.preorder_waiting ? (
                            <small className="pack-todo">Menunggu stok</small>
                          ) : order.dp_pending ? (
                            <small className="pack-todo">Menunggu pelunasan</small>
                          ) : refundTanpaKirim(order) ? (
                            <small>Sudah direfund</small>
                          ) : /* Di antrean packing, tanda cek menggantikan "Belum di packing" (semua barisnya memang belum). */
                            stageFilter === "belum_dipacking" && alasanCek(order) === "" ? (
                              <small className={`cm-tanda${order.packing_checked_at ? " sudah" : ""}`}>
                                {order.packing_checked_at ? <Check size={12} strokeWidth={3} aria-hidden="true" /> : null}
                                {order.packing_checked_at ? `Dicek ${order.packing_checked_by} ${jamCek(order.packing_checked_at)}` : "Belum dicek"}
                              </small>
                            ) : (
                              <small className={order.awb_no ? "pack-done" : "pack-todo"}>
                                {order.awb_no ? "Menunggu pickup" : (stageFilter === "belum_dipacking" && alasanCek(order)) || "Belum di packing"}
                              </small>
                            )
                        ) : null}
                          </>
                        )}
                      </td>
                      <td data-label="Status">
                        <span className={`bd s-${PANEL_STATUS_COLOR[order.status] || "batal"}`}>{order.status_label}</span>
                        {order.extra_balance_due > 0 ? (
                          <small className="pack-todo" style={{ display: "block", marginTop: 2, color: "#b91c1c", fontWeight: 800 }}>
                            Kurang bayar Rp {formatRupiah(order.extra_balance_due)}
                          </small>
                        ) : null}
                        {/* PO ber-DP: sisa tagihan terlihat langsung di baris (tanpa buka detail). */}
                        {order.dp_pending ? (
                          <small data-testid="po-balance" className="pack-todo" style={{ display: "block", marginTop: 2 }}>
                            Sisa Rp {formatRupiah(order.balance_due)}
                          </small>
                        ) : null}
                        {/* Menu Pre-Order: "Catat pelunasan" untuk PO ber-DP yang sisanya sudah dibayar customer. */}
                        {isPoPage && order.dp_pending ? (
                          <button
                            type="button"
                            className="btn-sec"
                            data-testid="po-settle"
                            style={{ display: "block", marginTop: 6, padding: "3px 10px", fontSize: 11, lineHeight: 1.2, whiteSpace: "normal" }}
                            disabled={settleMutation.isPending}
                            title="Customer sudah membayar sisa DP: catat lunas supaya resi dan pengiriman bisa dibuat"
                            onClick={(event) => {
                              event.stopPropagation();
                              setSettleTarget(order);
                            }}
                          >
                            Catat pelunasan
                          </button>
                        ) : null}
                        {isPoPage && order.dp_pending ? (
                          <button
                            type="button"
                            className="btn-sec"
                            data-testid="po-edit-dp"
                            style={{ display: "block", marginTop: 6, padding: "3px 10px", fontSize: 11, lineHeight: 1.2, whiteSpace: "normal" }}
                            title="Nominal DP salah ketik? Koreksi di sini, lalu kabari pembeli"
                            onClick={(event) => {
                              event.stopPropagation();
                              setDpTarget(order);
                            }}
                          >
                            Ubah DP
                          </button>
                        ) : null}
                      </td>
                      <td className="chev" style={{ textAlign: "right" }}>
                        ›
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {overlays}
      </div>
  );
}
