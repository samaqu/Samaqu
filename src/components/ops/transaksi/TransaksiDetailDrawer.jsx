"use client";

/**
 * Detail transaksi (panel samping) untuk menu Transaksi.
 *
 * Isinya sengaja hanya data yang benar-benar tercatat: info pelanggan, daftar item,
 * ongkir/diskon, total, sumber, status, dan waktu dicatat. Snapshot HPP hanya
 * ditampilkan kalau server mengirimkannya (Owner).
 */

import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowRight, Ban, Check, CreditCard, MapPin, Pencil, Receipt, Scissors, ShoppingBag, Trash2, Truck, X } from "lucide-react";
import { NEUTRAL_ITEM_PHOTO } from "@/lib/order-photo";
import { isPotongPanjangLine } from "@/lib/layanan";
import { isPaketItem, variantName } from "@/lib/item-label";
import { ORDER_STAGE_LABEL, orderStage } from "@/lib/order-flow";
import CopyButton from "@/components/ui/CopyButton";
import { usePaymentMethodName } from "@/lib/use-payment-methods";
import { paymentChannelLabel } from "@/lib/payment-channel";
import { supabase } from "@/lib/supabase";
import { formatWeightExact } from "@/lib/shipping-weight";
import { waNumber } from "@/lib/whatsapp";
import { formatTrackingTime, sortHistoryDesc, trackingRow, trackingSummary } from "@/lib/jnt/track-status";
import { jntServiceTag } from "@/lib/jnt/layanan";
import { gosendCaption, isGosend } from "@/lib/gosend";
import { isCustomCourier, parseCustomCourier } from "@/lib/custom-courier";
import JntBadge from "@/components/JntBadge";
import { SOURCE_STYLES, STATUS_STYLES, formatRupiah, formatTanggalJamID } from "@/components/ops/transaksi/transaksi-format";
import TransaksiResiPanel from "@/components/ops/transaksi/TransaksiResiPanel";
import PanelDetailPesanan, { PanelDetailShell, PanelLacakModal, jamWIB } from "@/components/ops/transaksi/PanelDetailPesanan";
import RefundModal from "@/components/ops/transaksi/RefundModal";
import { Toaster, usePromiseToast } from "@/components/kokonutui/promise-toast";
import ResellerOrderBlock from "@/components/reseller/admin/ResellerOrderBlock";
import { describePayment } from "@/lib/order-shared";
import { lenganModelLabel } from "@/lib/lengan-pendek";
import { PREORDER_CUSTOMER_DAYS, addDaysToDate, daysToDeadline, deadlineText } from "@/lib/preorder";

/** "2026-12-10" → "10 Des 2026". Deadline tersimpan sebagai tanggal (date) saja, tanpa jam. */
function formatDeadlineID(value) {
  const text = String(value || "").slice(0, 10);
  const d = new Date(`${text}T00:00:00`);
  if (Number.isNaN(d.getTime())) return text;
  return d.toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" });
}

function KurangBayarBox({ order, onDone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const due = Number(order.extra_balance_due) || 0;
  if (due <= 0) return null;

  async function lunas() {
    if (!window.confirm(`Kekurangan Rp ${formatRupiah(due)} sudah diterima?`)) return;
    setBusy(true);
    setError("");
    try {
      const { data } = await supabase.auth.getSession();
      const res = await fetch("/api/ops/transaksi", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token || ""}` },
        body: JSON.stringify({ order_number: order.order_number, action: "settle_extra" }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || "Gagal menyimpan");
      onDone?.({ extra_balance_due: 0 });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between", padding: "12px 14px", margin: "0 0 10px", borderRadius: 14, border: "2px solid #b91c1c", background: "#fff", color: "#0f172a" }}>
      <b style={{ fontSize: 15, color: "#b91c1c" }}>Kurang bayar Rp {formatRupiah(due)}</b>
      <button type="button" disabled={busy} onClick={lunas} style={{ padding: "7px 14px", borderRadius: 999, background: "#0f172a", color: "#fff", fontSize: 12, fontWeight: 800 }}>
        {busy ? "Menyimpan…" : "Tandai lunas"}
      </button>
      {error ? <span style={{ width: "100%", fontSize: 12, color: "#b91c1c" }}>{error}</span> : null}
    </div>
  );
}

function DeadlineBox({ order }) {
  if (!order.is_preorder || !order.preorder_deadline) return null;
  const waiting = order.preorder_waiting;
  const days = daysToDeadline(order.preorder_deadline);
  // Janji ke customer = tanggal catat (WIB) + 21 hari.
  const dicatat = order.created_at ? new Date(Date.parse(order.created_at) + 7 * 3600_000).toISOString() : "";
  const janji = addDaysToDate(dicatat, PREORDER_CUSTOMER_DAYS);
  const tone = !waiting ? "#475569" : days < 0 ? "#b91c1c" : days <= 1 ? "#c2410c" : "#6d28d9";
  return (
    <div
      data-testid="preorder-deadline"
      style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between", padding: "12px 14px", margin: "0 0 10px", borderRadius: 14, border: `2px solid ${tone}`, background: "#fff", color: "#0f172a" }}
    >
      <div>
        <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: ".06em", color: "#64748b" }}>DEADLINE PRODUKSI</div>
        <div style={{ fontSize: 17, fontWeight: 800 }}>{formatDeadlineID(order.preorder_deadline)}</div>
        {janji ? <div style={{ fontSize: 12, color: "#64748b" }}>Janji ke customer: {formatDeadlineID(janji)}</div> : null}
      </div>
      <span style={{ padding: "4px 12px", borderRadius: 999, background: tone, color: "#fff", fontSize: 12, fontWeight: 800 }}>
        {waiting ? deadlineText(days) : "Stok sudah ready"}
      </span>
    </div>
  );
}

/** "2026-12-24T03:32:00Z" → "10.32" (WIB). */
const jamCek = (iso) => new Date(iso).toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" });

/**
 * `cek` (opsional) = pesanan ini ada di antrean cek sebelum resi massal:
 * { posisi, total, adaLanjut, sibuk, onTandai(checked), onLanjut }.
 */
export default function TransaksiDetailDrawer({ cek = null, open, order, variant = "ops", owner = "panel", onClose, onEdit, onCancel, onDelete, onResiCreated, onSettle = undefined, onEditDp = undefined, onRefunded = undefined }) {
  const isPanel = variant === "panel";
  const [refundOpen, setRefundOpen] = useState(false);
  // Tema tampilan baru: panel admin (default) memakai warna pastel, dashboard ops memakai
  // mono hitam-putih supaya sama dengan /admin. Ditentukan pemanggil, bukan ditebak.
  const tema = owner === "ops" ? "mono" : "warna";
  const [statusBusy, setStatusBusy] = useState(false);
  const [statusError, setStatusError] = useState("");
  // Konfirmasi "Proses Pesanan" untuk pesanan belum bayar (menandai lunas + WA ke customer) dan toast hasilnya.
  const [confirmProses, setConfirmProses] = useState(false);
  const prosesToaster = usePromiseToast();
  // Export PDF Produksi (satu PO satu PDF): fetch + unduh blob, sama seperti Export PDF bulanan.
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportPdfError, setExportPdfError] = useState("");
  const handleExportProductionPdf = async () => {
    if (!order?.order_number) return;
    setExportingPdf(true);
    setExportPdfError("");
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      const res = await fetch(`/api/ops/preorder/${encodeURIComponent(order.order_number)}/report`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => null);
        throw new Error(payload?.error || "Gagal membuat PDF produksi.");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `PO-Produksi-${order.order_number}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportPdfError(err?.message || "Gagal membuat PDF produksi. Coba lagi.");
    } finally {
      setExportingPdf(false);
    }
  };
  const status = order ? STATUS_STYLES[order.status] : null;
  const source = order ? SOURCE_STYLES[order.source_key || order.source] : null;
  const resellerHref = order?.reseller_id
    ? `${owner === "ops" ? "/ops/reseller" : "/panel-admin/reseller"}?reseller=${encodeURIComponent(order.reseller_id)}`
    : undefined;

  // Salin nomor (resi / pesanan) di tampilan panel — hanya umpan balik "Tersalin" sesaat.
  const [copied, setCopied] = useState("");
  const salin = async (jenis, nilai) => {
    if (!nilai) return;
    try {
      await navigator.clipboard.writeText(nilai);
      setCopied(jenis);
      window.setTimeout(() => setCopied(""), 1600);
    } catch {
      /* clipboard bisa diblokir browser */
    }
  };
  const copyResi = () => salin("resi", order?.awb_no || "");
  const copyNomor = () => salin("nomor", order?.order_number || "");

  // Nama metode pembayaran: `orders.payment_method` bisa berupa id ke tabel `payment_methods`
  // (pesanan baru) atau string lama ('bank'/'qris'/'cod'/'cash'). Hook ini yang menerjemahkannya.
  const { name: paymentName } = usePaymentMethodName(order?.payment_method);
  // Rincian channel gateway (mis. Mayar → "QRIS" / "BNI Virtual Account"), kalau sudah tercatat.
  const channelLabel = paymentChannelLabel(order?.payment_channel);
  // Pesanan reseller: `orders.payment_method` hanya berisi "reseller" (nilai SUMBER, bukan cara
  // bayar). Labelnya diturunkan dari data pembayaran yang tercatat lewat helper bersama —
  // dipakai juga oleh drawer /admin supaya kedua panel menampilkan hal yang persis sama.
  const isResellerOrder = Boolean(order?.reseller_id) || order?.source_key === "reseller";
  const paymentDetail = isResellerOrder
    ? describePayment({
        is_reseller: true,
        reseller_balance_deduction: order?.reseller_balance_deduction,
        reseller_shortfall_amount: order?.reseller_shortfall_amount,
        reseller_shortfall_status: order?.reseller_shortfall_status,
        reseller_payment: order?.reseller_payment || null,
      })
    : paymentName
      ? `${paymentName}${channelLabel ? ` · ${channelLabel}` : ""}`
      : channelLabel || "-";

  const awb = order?.awb_no || "";
  const totalItemWeight = (order?.items || []).reduce((sum, item) => {
    const grams = Number(item?.weight?.grams) || 0;
    if (!grams || item?.weight?.source === "missing") return sum;
    return sum + grams * (Number(item?.quantity) || 1);
  }, 0);
  const totalWeight = Number(order?.weight) > 0 ? Number(order.weight) : totalItemWeight;

  // Ubah status lewat server lalu minta induk menyegarkan data. Dipakai changeStatus dan prosesPesanan.
  async function patchStatus(next) {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const res = await fetch("/api/admin/orders", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session?.access_token || ""}`,
      },
      body: JSON.stringify({ orderNumber: order.order_number, status: next }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(json?.error || "Gagal memperbarui status");
    await onResiCreated?.({ status: next, updated_at: new Date().toISOString() });
  }

  async function changeStatus(next) {
    if (!order || statusBusy || next === order.status) return;
    if (next === "dibatalkan") {
      onCancel?.(order);
      return;
    }
    setStatusBusy(true);
    setStatusError("");
    try {
      await patchStatus(next);
    } catch (error) {
      setStatusError(error instanceof Error ? error.message : "Gagal memperbarui status");
    } finally {
      setStatusBusy(false);
    }
  }

  // "Proses Pesanan" di footer panel admin: hasilnya tampil sebagai toast (Memproses → Diproses / Gagal + Coba lagi).
  function prosesPesanan() {
    if (!order || statusBusy) return;
    const wasPending = order.status === "pending";
    setConfirmProses(false);
    setStatusError("");
    prosesToaster.show(
      async () => {
        setStatusBusy(true);
        try {
          await patchStatus("diproses");
        } finally {
          setStatusBusy(false);
        }
      },
      {
        loading: "Memproses pesanan…",
        waiting: order.order_number,
        success: [
          "Pesanan diproses",
          wasPending ? "Pembayaran dicatat. WA konfirmasi dikirim otomatis bila berlaku." : order.order_number,
        ],
        error: (error) => ["Gagal memproses pesanan", error instanceof Error ? error.message : "Coba lagi."],
      },
    );
  }

  // Akses ke dialog "Cetak Resi" milik TransaksiResiPanel (panel admin: tombolnya di footer).
  const resiPanelRef = useRef(null);

  // Data lama `order` bisa berubah setelah resi dibuat; panel resi di-reset saat drawer ditutup.
  useEffect(() => {
    if (open) return undefined;
    setConfirmProses(false);
    setTrack({ status: "idle", history: [], error: "", serviceCode: "" });
    setTrackOpen(false);
    setTrackBusy(false);
    setTrackModal(false);
    return undefined;
  }, [open]);

  /** Riwayat pengiriman (Lacak Resi): hasil baca dari endpoint tracking publik — read-only. */
  const [track, setTrack] = useState({ status: "idle", history: [], error: "", serviceCode: "" });
  const [trackOpen, setTrackOpen] = useState(false);
  const [trackBusy, setTrackBusy] = useState(false);
  // Modal Lacak (khusus tampilan panel ala mockup).
  const [trackModal, setTrackModal] = useState(false);
  const trackRows = trackOpen ? sortHistoryDesc(track.history).map(trackingRow) : [];
  // Riwayat urut terbaru → lama (dipakai drawer panel: kotak "scan terakhir" + modal).
  const historyRows = sortHistoryDesc(track.history).map(trackingRow);
  /** Scan terakhir dari J&T — dipakai sama di panel admin & dashboard ops. */
  const lastScan = historyRows[0] || null;
  // Ringkasan sama seperti yang dipakai dashboard admin (mis. "Diterima oleh: Lea").
  const trackSummary = trackOpen ? trackingSummary(track.history) : null;
  // Badge layanan: tracking J&T (EZ/ECO) → teks shipping_method → fallback EZ.
  const serviceTag = jntServiceTag(track.serviceCode || order?.shipping_method);

  /** Ambil riwayat dari J&T. `force` = lewati cache 5 menit di endpoint. Tanpa tulis DB. */
  const loadTrack = async (force = false) => {
    // Resi kurir lain diinput manual: J&T tidak mengenalnya ("Invalid AWB"), jadi tidak ditanyakan ke J&T.
    if (!awb || trackBusy || isCustomCourier(order?.shipping_method)) return;
    setTrackBusy(true);
    setTrack((current) => ({ ...current, status: "loading", error: "" }));
    try {
      // Token admin ops ikut dikirim: endpoint hanya menyertakan data kurir & nama penerima
      // kalau pemintanya admin (versi publik/customer sengaja tanpa data itu).
      const { data: { session: trackSession } } = await supabase.auth.getSession();
      const res = await fetch(`/api/jnt/track?awb=${encodeURIComponent(awb)}${force ? "&refresh=1" : ""}`, {
        cache: "no-store",
        headers: trackSession?.access_token ? { Authorization: `Bearer ${trackSession.access_token}` } : undefined,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) throw new Error(json?.error || "Gagal mengambil riwayat dari J&T.");
      setTrack({
        status: "done",
        history: Array.isArray(json.data?.history) ? json.data.history : [],
        error: "",
        serviceCode: String(json.data?.detail?.services_code || "").toUpperCase(),
      });
    } catch (error) {
      setTrack({
        status: "error",
        history: [],
        error: error instanceof Error ? error.message : "Gagal mengambil riwayat dari J&T.",
        serviceCode: "",
      });
    } finally {
      setTrackBusy(false);
    }
  };

  // Status terbaru J&T SELALU diambil fresh saat drawer dibuka (bypass cache 5 menit),
  // supaya tidak menunggu klik "Lihat" dan tidak kena cache lama/riwayat kosong.
  useEffect(() => {
    if (!open || !awb) return;
    loadTrack(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, awb]);

  /**
   * Buka/tutup panel riwayat. SETIAP kali dibuka, riwayat diambil langsung dari J&T
   * (`refresh=1` → lewati cache 5 menit), jadi yang tampil selalu data terbaru.
   * Ini murni baca — tidak menulis database dan tidak mengubah status pesanan.
   */
  const toggleTrack = () => {
    const next = !trackOpen;
    setTrackOpen(next);
    if (next) loadTrack(true);
  };

  /** Buka modal Lacak (tampilan panel) — ambil riwayat terbaru dari J&T (read-only). */
  const openTrackModal = () => {
    setTrackModal(true);
    loadTrack(true);
  };

  // Scroll halaman dikunci selama drawer terbuka supaya scrollbar halaman tidak menimpa
  // tepi kanan drawer.
  useEffect(() => {
    if (!open) return undefined;
    const { body, documentElement } = document;
    const gap = window.innerWidth - documentElement.clientWidth;
    const previousOverflow = body.style.overflow;
    const previousPadding = body.style.paddingRight;
    body.style.overflow = "hidden";
    if (gap > 0) body.style.paddingRight = `${gap}px`;
    return () => {
      body.style.overflow = previousOverflow;
      body.style.paddingRight = previousPadding;
    };
  }, [open]);

  // ── Tampilan PANEL (ala marketplace) ──
  // Semua data & aksi di blok ini SAMA dengan tampilan lama; yang berubah hanya markah/gayanya.
  if (isPanel && order) {
    const stage = orderStage(order);
    const panelWa = waNumber(order.customer_whatsapp || "");
    const canHubungiPanel = /^628[1-9][0-9]{6,10}$/.test(panelWa);
    const canDelete = (!order.awb_no || order.status === "dibatalkan") && order.source !== "website";
    // GoSend tidak punya resi, tapi tetap punya label (barcode dari nomor pesanan).
    const orderGosend = isGosend(order.shipping_method);
    const canPrint = (Boolean(awb) || orderGosend) && order.status !== "dibatalkan";
    const isSelesai = order.status === "selesai" || order.shipping_status === "selesai";
    const customerWa = waNumber(order.customer_whatsapp || "");
    const canHubungiCustomer = /^628[1-9][0-9]{6,10}$/.test(customerWa);
    const region = [order.shipping_kecamatan, order.kota, order.shipping_province, order.shipping_postal_code].filter(Boolean).join(", ");

    // Resi kosong: keterangan yang sesuai tahap.
    const resiKosong =
      stage === "belum_bayar"
        ? "Menunggu pembayaran"
        : stage === "dibatalkan"
          ? "Resi tidak tersedia"
          : stage === "menunggu_stok"
            ? "Menunggu stok (pre-order)"
            : "Resi belum dibuat";

    const itemsTampilan = (order.items || []).map((item, index) => {
      // Chip varian: kain & series berwarna biru, ukuran/qty netral (seperti mockup).
      const kain = item.kain ? { teks: `Kain ${item.kain}`, jenis: "kain" } : null;
      const series = variantName(item.series) ? { teks: variantName(item.series), jenis: "kain" } : null;
      const ukuranQty = { teks: `${item.size || ""}${item.size ? " · " : ""}x${item.quantity}`, jenis: "netral" };
      // Koko yang punya model Pendek: tampilkan modelnya (Lengan Panjang / Lengan Pendek).
      const modelLengan = lenganModelLabel(item);
      const model = modelLengan ? { teks: modelLengan, jenis: "kain" } : null;
      const chips = isPaketItem(item)
        ? [kain, variantName(item.color) ? { teks: variantName(item.color), jenis: "kain" } : null, ukuranQty]
        : [
            kain,
            series,
            variantName(item.color) ? { teks: variantName(item.color), jenis: "kain" } : null,
            model,
            ukuranQty,
          ];
      return {
        key: `${item.product_id}-${item.color}-${item.size}-${index}`,
        nama: item.product_name,
        chips: chips.filter(Boolean),
        harga: `Rp ${formatRupiah(item.price * item.quantity)}`,
        foto: item.product_image || NEUTRAL_ITEM_PHOTO,
      };
    });

    // Alasan tombol Ubah mati — server mengirim `edit_reason` dari guard yang SAMA
    // (termasuk untuk pesanan reseller), jadi UI tidak menebak sendiri.
    const editLockedReason = !order.can_edit
      ? order.edit_reason ||
        (order.status === "dikirim" || order.status === "selesai"
          ? "Pesanan sudah dikirim, item tidak bisa diubah lagi."
          : order.shipping_status === "dikirim" || order.shipping_status === "selesai"
            ? "Paket sudah berjalan, item tidak bisa diubah lagi."
            : order.status === "dibatalkan"
              ? "Pesanan sudah dibatalkan."
              : "Item pesanan ini terkunci.")
      : "";

    // Footer: bahaya (Batalkan) → sekunder (Ubah) → utama paling lebar, sesuai mockup.
    const aksi = [];
    if (order.can_cancel) aksi.push({ key: "batal", label: "Batalkan", jenis: "bahaya", onClick: () => onCancel?.(order) });
    if (order.can_edit) aksi.push({ key: "ubah", label: "Ubah", jenis: "sekunder", onClick: () => onEdit?.(order) });
    // Pesanan yang lolos cek status dasar tapi kunci karena stok/pengiriman: tampilkan
    // tombolnya dalam keadaan mati + alasan, supaya tidak terlihat seperti tombol hilang.
    else if (order.edit_warning || editLockedReason) {
      aksi.push({
        key: "ubah-terkunci",
        label: "Ubah",
        jenis: "sekunder",
        disabled: true,
        hint: editLockedReason,
        onClick: () => {},
      });
    }
    // Proses: pending → diproses (verifikasi pembayaran manual), sama dengan chip status di /admin.
    // Tidak ditampilkan untuk pesanan yang sudah diproses/lunas. Ditaruh sebagai aksi
    // utama kalau belum ada aksi utama lain (mis. pesanan belum bayar tanpa tombol bayar).
    // Berlaku juga untuk PO website yang dibayar transfer: setelah lunas, PO masuk "Menunggu stok".
    const bisaProses = !order.dp_pending && order.status === "pending";
    if (bisaProses && order.status !== stage) {
      aksi.push({
        key: "proses",
        label: statusBusy ? "Memproses…" : "Proses Pesanan",
        jenis: "sekunder",
        disabled: statusBusy,
        loading: statusBusy,
        // Hanya muncul untuk pesanan belum bayar: minta konfirmasi dulu (menandai lunas + kirim WA ke customer).
        // Pesanan yang sudah lunas/diproses tidak punya tombol ini (tidak ada yang perlu diverifikasi).
        onClick: () => setConfirmProses((v) => !v),
      });
    }
    if (isSelesai) {
      aksi.push({
        key: "hubungi",
        label: "Hubungi Customer",
        jenis: "utama",
        disabled: !canHubungiCustomer,
        onClick: () => {
          if (canHubungiCustomer) window.open(`https://wa.me/${customerWa}`, "_blank", "noopener,noreferrer");
        },
      });
    } else if (order.dp_pending && order.status !== "dibatalkan") {
      // PO ber-DP: yang harus dilakukan berikutnya adalah pelunasan, bukan resi. Tombol "Cetak Resi" yang
      // mati tidak ditampilkan di sini supaya admin tidak mengira ada yang rusak.
      aksi.push({
        key: "lunas",
        label: "Catat Pelunasan",
        jenis: "utama",
        hint: `Sisa Rp ${formatRupiah(order.balance_due)} sudah dibayar customer`,
        onClick: () => onSettle?.(order),
      });
    } else if (cek) {
      // Antrean cek: tandai lalu otomatis pindah ke pesanan berikutnya. "Lewati" = pindah tanpa menandai.
      if (!order.packing_checked_at) {
        if (cek.adaLanjut) aksi.push({ key: "lewati", label: "Lewati", jenis: "sekunder", disabled: cek.sibuk, onClick: cek.onLanjut });
        aksi.push({
          key: "cek",
          label: cek.adaLanjut ? "Sudah dicek, lanjut" : "Sudah dicek",
          jenis: "utama",
          ikon: <Check size={15} strokeWidth={2.8} />,
          loading: cek.sibuk,
          disabled: cek.sibuk,
          onClick: () => cek.onTandai(true),
        });
      } else {
        aksi.push({ key: "batal-cek", label: "Tandai belum", jenis: "sekunder", loading: cek.sibuk, disabled: cek.sibuk, onClick: () => cek.onTandai(false) });
        if (cek.adaLanjut) aksi.push({ key: "lanjut", label: "Pesanan berikutnya", jenis: "utama", ikon: <ArrowRight size={15} strokeWidth={2.6} />, disabled: cek.sibuk, onClick: cek.onLanjut });
      }
    } else if (canPrint) {
      aksi.push({ key: "cetak", label: orderGosend || isCustomCourier(order.shipping_method) ? "Cetak Label" : "Cetak Resi", jenis: "utama", onClick: () => resiPanelRef.current?.print() });
    } else if (order.status !== "dibatalkan") {
      // Resi belum ada: tombol tetap ditampilkan (mati) supaya admin tidak mengira fiturnya
      // hilang — alasannya muncul sebagai tooltip.
      aksi.push({
        key: "cetak",
        label: "Cetak Resi",
        jenis: "utama",
        disabled: true,
        hint: order.preorder_waiting
          ? "Pre-order menunggu stok. Tandai “Stok sudah ready” di menu Pre-Order dulu."
          : "Resi belum dibuat. Terbitkan resi dulu (Atur Pesanan / input resi HBO).",
        onClick: () => {},
      });
    }
    // Refund uang saja (barang tidak kembali ke stok). Hanya pesanan yang sudah lunas.
    if (["diproses", "dikirim", "selesai"].includes(order.status) && !order.is_preorder) {
      aksi.push({ key: "refund", label: "Refund", jenis: "bahaya", onClick: () => setRefundOpen(true) });
    }
    if (canDelete) aksi.push({ key: "hapus", label: "Hapus", jenis: "sekunder", onClick: () => onDelete?.(order) });

    // Pop-up Lacak: pakai komponen bersama (sama dengan /admin), bukan markup lokal lagi.
    const lacakModal = (
      <PanelLacakModal
        open={trackModal}
        onClose={() => setTrackModal(false)}
        resi={awb}
        loading={track.status === "loading"}
        error={track.status === "error" ? track.error : ""}
        riwayat={historyRows.map((row, index) => ({
          key: `${row.dateTime}-${index}`,
          status: row.status,
          meta: [row.location, formatTrackingTime(row.dateTime)].filter(Boolean).join(" · "),
          note: row.note,
          receiver: row.receiver,
          receivedByThirdParty: row.receivedByThirdParty,
          handoverNote: row.handoverNote,
          terbaru: index === 0,
        }))}
      />
    );

    // PO ber-DP yang sisanya belum dibayar: pengingat pelunasan lewat WhatsApp (nomor pesanan + sisa).
    if (order.dp_pending && canHubungiPanel) {
      const pesanDp = `Halo Ka, pre-order ${order.order_number} di SAMAQU sudah kami catat dengan DP. Sisa pembayarannya Rp ${formatRupiah(order.balance_due)}. Yuk dilunasi ya Ka supaya pesanan bisa segera kami kirim setelah barangnya siap. Terima kasih!`;
      aksi.push({
        key: "ingatkan-lunas",
        label: "Ingatkan Pelunasan",
        jenis: "sekunder",
        onClick: () => window.open(`https://wa.me/${panelWa}?text=${encodeURIComponent(pesanDp)}`, "_blank", "noopener,noreferrer"),
      });
    }

    // PO ber-DP yang sisanya belum dibayar: koreksi nominal DP (salah ketik) + opsi kabari pembeli lewat WA.
    if (order.dp_pending && onEditDp) {
      aksi.push({
        key: "ubah-dp",
        label: "Ubah DP",
        jenis: "sekunder",
        onClick: () => onEditDp(order),
      });
    }

    // Khusus belum bayar: aksi utama "Ingatkan Bayar" (WhatsApp berisi nomor pesanan & total).
    if (stage === "belum_bayar" && canHubungiPanel) {
      const pesan = `Halo Kak, pesanan ${order.order_number} di SAMAQU sudah masuk. Totalnya Rp ${formatRupiah(order.total)}. Yuk diselesaikan pembayarannya supaya bisa segera kami proses. Terima kasih!`;
      aksi.push({
        key: "ingatkan",
        label: "Ingatkan Bayar",
        jenis: "utama",
        onClick: () => window.open(`https://wa.me/${panelWa}?text=${encodeURIComponent(pesan)}`, "_blank", "noopener,noreferrer"),
      });
    }

    return (
      <>
      <PanelDetailShell open={open} onClose={onClose} tema={tema}>
        {/* key: pindah pesanan tanpa menutup drawer harus mulai dari atas dan membuang resi/isian pesanan sebelumnya. */}
        <PanelDetailPesanan
          key={order.order_number}
          tema={tema}
          sumber={
            cek
              ? `Pesanan ${cek.posisi} dari ${cek.total} · ${order.packing_checked_at ? `Dicek ${order.packing_checked_by} ${jamCek(order.packing_checked_at)}` : "Belum dicek"}`
              : order.is_preorder ? `${order.source_label} · Pre-Order` : order.source_label
          }
          tahap={stage}
          createdAt={order.created_at}
          onClose={onClose}
          nama={order.customer_name}
          telepon={order.customer_whatsapp || ""}
          alamat={[order.shipping_address, region].filter(Boolean).join(", ")}
          kurir={orderGosend ? "GoSend" : parseCustomCourier(order.shipping_method)?.name || "J&T Express"}
          layanan={
            orderGosend
              ? gosendCaption(order.shipping_method)
              : parseCustomCourier(order.shipping_method) ? parseCustomCourier(order.shipping_method).service || "Kurir lain" : jntServiceTag(track.serviceCode || order.shipping_method).replace(/^Service\s+/i, "")
          }
          resi={awb}
          resiKosong={orderGosend && stage !== "belum_bayar" && stage !== "dibatalkan" ? "Tanpa resi (GoSend)" : resiKosong}
          onLacak={openTrackModal}
          onSalinResi={copyResi}
          resiTersalin={copied === "resi"}
          berat={totalWeight > 0 ? formatWeightExact(totalWeight) : "-"}
          statusKirim={
            orderGosend
              ? order.status === "selesai" || order.shipping_status === "selesai"
                ? "Diterima (ditandai admin)"
                : order.status === "dikirim" || order.shipping_status === "dikirim"
                  ? "Dikirim lewat GoSend"
                  : undefined
              : lastScan?.status
          }
          statusKirimMeta={
            orderGosend
              ? ""
              : lastScan
                ? [lastScan.location, lastScan.dateTime ? formatTrackingTime(lastScan.dateTime) : ""].filter(Boolean).join(" · ")
                : ""
          }
          items={itemsTampilan}
          subtotal={order.subtotal}
          ongkir={order.shipping_cost}
          ongkirAsli={order.shipping_cost_original}
          ongkirDiskon={order.shipping_discount}
          ongkirPromoJenis={order.shipping_promo_kind}
          diskon={order.discount}
          refund={order.refund}
          total={order.total}
          metodeBayar={paymentDetail}
          waktuPesan={jamWIB(order.created_at)}
          waktuBayar={order.paid_at ? jamWIB(order.paid_at) : null}
          nomorPesanan={order.order_number}
          onSalinNomor={copyNomor}
          nomorTersalin={copied === "nomor"}
          onChat={() => {
            if (canHubungiCustomer) window.open(`https://wa.me/${customerWa}`, "_blank", "noopener,noreferrer");
          }}
          aksi={aksi}
          ekstra={
            /* Hanya dikirim kalau memang ada isinya — fragment kosong membuat kartu putih
               kosong menggantung di atas footer. */
            confirmProses || order.created_notify_status || order.items_edited_after_resi || order.notes || statusError || order.is_preorder || (editLockedReason && order.status !== "dibatalkan") ? (
              <>
                <AnimatePresence initial={false}>
                  {confirmProses ? (
                    <motion.div
                      key="konfirmasi-proses"
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.2, ease: "easeOut" }}
                      style={{ overflow: "hidden" }}
                    >
                      <div className="dp-warning" role="alertdialog" aria-label="Konfirmasi proses pesanan">
                        <b>Tandai lunas dan proses pesanan ini?</b>
                        <br />
                        Pembayaran dicatat dan customer dikabari lewat WhatsApp (kecuali COD atau reseller). Tidak bisa ditarik kembali.
                        <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                          <button type="button" className="dp-tombol sekunder" onClick={() => setConfirmProses(false)}>
                            Batal
                          </button>
                          <button type="button" className="dp-tombol utama" style={{ width: "auto", flex: "1 1 0", height: 34 }} onClick={prosesPesanan}>
                            Ya, proses
                          </button>
                        </div>
                      </div>
                    </motion.div>
                  ) : null}
                </AnimatePresence>
                {order.created_notify_status ? (
                  <p className={order.created_notify_status === "sent" ? "dp-catatan" : "dp-error"}>
                    WA ke pembeli: <b>{order.created_notify_status === "sent" ? "Terkirim" : "Gagal terkirim"}</b>
                  </p>
                ) : null}
                {order.is_preorder && order.preorder_dp_amount ? (
                  order.dp_pending ? (
                    <div className="dp-warning" role="status" data-testid="preorder-dp-info">
                      <b>DP sudah diterima Rp {formatRupiah(order.preorder_dp_amount)}.</b> Sisa{" "}
                      <b>Rp {formatRupiah(order.balance_due)}</b> belum dibayar. Resi dan pengiriman dibuka setelah pelunasan dicatat.
                    </div>
                  ) : (
                    <p className="dp-catatan" data-testid="preorder-dp-info">
                      DP Rp {formatRupiah(order.preorder_dp_amount)} dan pelunasan sudah dicatat
                      {order.preorder_settled_at ? ` (${jamWIB(order.preorder_settled_at)})` : ""}. Pesanan sudah lunas.
                    </p>
                  )
                ) : null}
                {order.is_preorder ? (
                  <p className="dp-catatan" data-testid="preorder-info">
                    Pre-order · estimasi barang siap: {order.preorder_estimate || "21 hari"}
                    {order.preorder_deadline ? (
                      <>
                        {" "}
                        · deadline <b>{formatDeadlineID(order.preorder_deadline)}</b>
                      </>
                    ) : null}
                    . {order.preorder_waiting
                      ? "Dikirim bersamaan setelah semua barang tersedia. Pesanan tidak dapat dibatalkan ke customer."
                      : "Stok sudah ready; diproses seperti pesanan biasa."}
                  </p>
                ) : null}
                {order.is_preorder ? (
                  <div>
                    <button
                      type="button"
                      data-testid="preorder-export-pdf"
                      onClick={handleExportProductionPdf}
                      disabled={exportingPdf}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 border-2 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-all disabled:opacity-60"
                    >
                      {exportingPdf ? "Menyiapkan…" : "Export PDF Produksi"}
                    </button>
                    {exportPdfError ? <p className="dp-error">{exportPdfError}</p> : null}
                  </div>
                ) : null}
                {order.items_edited_after_resi && awb ? (
                  <div className="dp-warning" role="status">
                    Item diubah setelah resi terbit. Cetak ulang label dan beri tahu tim packing. Label lama jangan dipakai.
                    Nomor resi tetap <b>{awb}</b>.
                  </div>
                ) : null}
                {order.notes ? <p className="dp-catatan">Catatan pembeli: {order.notes}</p> : null}
                {editLockedReason && order.status !== "dibatalkan" ? (
                  <p className="dp-catatan">Ubah terkunci: {editLockedReason}</p>
                ) : null}
                {statusError ? <p className="dp-error">{statusError}</p> : null}
              </>
            ) : null
          }
        >
          <KurangBayarBox key={order.order_number} order={order} onDone={onResiCreated} />
          <DeadlineBox order={order} />
          {/* Blok reseller — hanya untuk pesanan ber-reseller_id (EP-/RSL-). */}
          {order.reseller_id ? <ResellerOrderBlock order={order} resellerHref={resellerHref} /> : null}
          {/* Panel resi asli: buat resi, resi HBO, tandai dikirim, cetak (logic lama, tidak diubah).
              `compact` karena nomor resi sudah tampil di blok resi bergradasi. */}
          <TransaksiResiPanel
            ref={resiPanelRef}
            order={order}
            onResiCreated={onResiCreated}
            hidePrintButton
            compact
            latestTracking={lastScan}
            trackingState={track.status}
          />
        </PanelDetailPesanan>
        {lacakModal}
        {refundOpen ? (
          <RefundModal
            order={order}
            onClose={() => setRefundOpen(false)}
            onDone={() => {
              setRefundOpen(false);
              onRefunded?.(order);
            }}
          />
        ) : null}
      </PanelDetailShell>
      {/* top-16: tepat di bawah tombol tutup (X) panel supaya tidak tertutup toast. */}
      <div className="pointer-events-none fixed top-16 right-4 z-[10000] w-[min(360px,calc(100vw-2rem))]">
        <Toaster toaster={prosesToaster} position="top" className="pointer-events-none [&_li]:pointer-events-auto" />
      </div>
      </>
    );
  }

  return (
    <AnimatePresence>
      {open && order && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[9998]"
            onClick={onClose}
          />
          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "tween", duration: 0.22 }}
            className="fixed inset-y-0 right-0 z-[9999] w-full sm:max-w-md bg-white dark:bg-[#1a1d28] shadow-2xl flex flex-col"
            role="dialog"
            aria-label="Detail transaksi"
          >
            <div className="flex shrink-0 items-start justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <div className="flex min-w-0 items-center gap-3">
                <div className="w-10 h-10 shrink-0 bg-slate-100 dark:bg-slate-800 rounded-xl flex items-center justify-center">
                  <Receipt size={19} className="text-slate-700 dark:text-slate-200" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-heading font-bold text-slate-900 dark:text-white truncate">Detail Transaksi</h3>
                  <p className="inline-flex min-w-0 items-center gap-1 text-xs font-bold text-slate-500 dark:text-slate-400">
                    <span className="truncate">{order.order_number}</span>
                    <CopyButton value={order.order_number} label="nomor pesanan" />
                  </p>
                </div>
              </div>
              <button
                onClick={onClose}
                className="shrink-0 p-2 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Tutup"
              >
                <X size={18} className="text-slate-500 dark:text-slate-400" />
              </button>
            </div>

            <div className="transaksi-body flex-1 overflow-y-auto px-5 py-4 space-y-3.5" style={{ scrollbarWidth: "none" }}>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold ${status?.badge || ""}`}>
                  {status?.icon ? <status.icon size={12} /> : null}
                  {ORDER_STAGE_LABEL[orderStage(order)]}
                </span>
                <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold ${source?.badge || ""}`}>
                  {source?.icon ? <source.icon size={14} /> : null}
                  {order.source_label}
                </span>
                {order.is_preorder ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-purple-100 text-purple-800">
                    Pre-Order{order.preorder_estimate ? ` · ${order.preorder_estimate}` : ""}
                  </span>
                ) : null}
              </div>

              {/* Blok reseller — hanya untuk pesanan ber-reseller_id (EP-/RSL-). */}
              {order.reseller_id ? <ResellerOrderBlock order={order} resellerHref={resellerHref} /> : null}

              <KurangBayarBox key={order.order_number} order={order} onDone={onResiCreated} />
              <DeadlineBox order={order} />

              {/* Pre-order yang menunggu stok: status diatur lewat menu Pre-Order, bukan chip di sini. */}
              {order.status !== "dibatalkan" && !order.preorder_waiting ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                    Atur Status Pesanan
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { value: "pending", label: "Belum Bayar" },
                      { value: "diproses", label: "Lunas" },
                      { value: "selesai", label: "Selesai" },
                      { value: "dibatalkan", label: "Batalkan" },
                    ].map((option) => {
                      const active = order.status === option.value;
                      const danger = option.value === "dibatalkan";
                      return (
                        <button
                          key={option.value}
                          type="button"
                          disabled={statusBusy || active}
                          onClick={() => changeStatus(option.value)}
                          className={`rounded-xl border px-3 py-2 text-xs font-bold transition-colors disabled:opacity-50 ${
                            active
                              ? "border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900"
                              : danger
                                ? "border-red-200 text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:text-red-400 dark:hover:bg-red-900/20"
                                : "border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                          }`}
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                  {statusError ? (
                    <p className="mt-2 text-[11px] font-semibold text-red-600 dark:text-red-400">{statusError}</p>
                  ) : null}
                </div>
              ) : null}

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                <Row label="Pelanggan" value={order.customer_name} />
                <Row label="Nomor HP" value={order.customer_whatsapp || "-"} />
                {order.created_notify_status ? (
                  <Row
                    label="WA ke pembeli"
                    value={order.created_notify_status === "sent" ? "Terkirim" : "Gagal terkirim"}
                  />
                ) : null}
                <Row label="Waktu dicatat" value={formatTanggalJamID(order.created_at)} />
                <Row label="No. Order" value={order.order_number} mono />
                <Row label="Berat kirim" value={totalWeight > 0 ? formatWeightExact(totalWeight) : "-"} />
                <Row label="Metode pembayaran" value={paymentDetail} />
                <Row
                  label="Waktu pembayaran"
                  value={order.paid_at ? formatTanggalJamID(order.paid_at) : "-"}
                />
                {order.notes ? <Row label="Catatan" value={order.notes} /> : null}
              </div>

              {order.shipping_address ? (
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                    Alamat Pengiriman
                  </p>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5">
                    <p className="text-[13px] font-semibold text-slate-900 dark:text-white leading-snug">{order.shipping_address}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {[order.shipping_kecamatan, order.kota, order.shipping_province, order.shipping_postal_code]
                        .filter(Boolean)
                        .join(", ") || "Kelengkapan alamat belum terisi"}
                    </p>
                  </div>
                </div>
              ) : null}

              {/* Pengiriman & resi J&T (murni tampilan + aksi resi) */}
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                  {isGosend(order.shipping_method) ? "Pengiriman GoSend" : isCustomCourier(order.shipping_method) ? "Pengiriman Kurir Lain" : "Pengiriman J&T"}
                </p>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-3 space-y-2.5">
                  {/* Nomor resi + tombol cetak + tombol Buat Resi. */}
                  <TransaksiResiPanel
                    order={order}
                    onResiCreated={onResiCreated}
                    latestTracking={lastScan}
                    trackingState={track.status}
                  />

                  {/* Lacak Resi cuma relevan kalau resinya sudah ada */}
                  {awb ? (
                    <>

                      {/* Lacak Resi: riwayat asli J&T (teks & catatan apa adanya, tanpa parafrase) */}
                      <div className="pt-0.5">
                        <button
                          type="button"
                          onClick={toggleTrack}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-[13px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                        >
                          <Truck size={15} /> {trackOpen ? "Tutup riwayat" : "Lacak Resi"}
                        </button>

                        {trackOpen ? (
                          <div className="mt-2 rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
                            {/* Ringkasan penerima — sama seperti yang tampil di dashboard admin. */}
                            {track.status === "done" && trackSummary?.receiver ? (
                              <p className="px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 border-b border-slate-100 dark:border-slate-800">
                                Diterima oleh: {trackSummary.receiver}
                              </p>
                            ) : null}
                            {track.status === "loading" ? (
                              <p className="px-3 py-2.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                                Memuat riwayat dari J&T…
                              </p>
                            ) : track.status === "error" ? (
                              <p className="px-3 py-2.5 text-xs font-semibold text-red-600 dark:text-red-400">{track.error}</p>
                            ) : trackRows.length === 0 ? (
                              <p className="px-3 py-2.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                                Belum ada riwayat dari J&T.
                              </p>
                            ) : (
                              <ul className="max-h-[196px] overflow-y-auto no-scrollbar divide-y divide-slate-100 dark:divide-slate-800">
                                {trackRows.map((row, index) => (
                                  <li key={`${row.dateTime}-${index}`} className="px-3 py-2">
                                    <p
                                      className={`text-xs font-bold ${
                                        row.warning ? "text-amber-600 dark:text-amber-400" : "text-slate-800 dark:text-slate-100"
                                      }`}
                                    >
                                      {row.status}
                                    </p>
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                      {[row.location, formatTrackingTime(row.dateTime)].filter(Boolean).join(" • ")}
                                    </p>
                                    {row.note ? (
                                      <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                        Catatan: {row.note}
                                      </p>
                                    ) : null}
                                    {row.driver ? (
                                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Kurir: {row.driver}</p>
                                    ) : null}
                                    {/* Nama penerima dari J&T apa adanya — mis. siapa yang menerima paket. */}
                                    {row.receiver ? (
                                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Diterima oleh: {row.receiver}</p>
                                    ) : null}
                                    {row.receivedByThirdParty ? (
                                      <p className="text-[11px] text-slate-500 dark:text-slate-400">Diterima oleh: {row.receivedByThirdParty}</p>
                                    ) : null}
                                    {row.handoverNote ? (
                                      <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">{row.handoverNote}</p>
                                    ) : null}
                                  </li>
                                ))}
                              </ul>
                            )}

                            <div className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 dark:bg-slate-900">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                {trackRows.length > 0 ? `${trackRows.length} riwayat` : "Riwayat J&T"}
                              </span>
                              {trackBusy ? (
                                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                                  Memuat…
                                </span>
                              ) : null}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    </>
                  ) : null}
                </div>
              </div>

              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                  Produk ({order.items?.length || 0} item)
                </p>
                <div className="space-y-1.5">
                  {(order.items || []).map((item, index) => (
                    <div
                      key={`${item.product_id}-${item.color}-${item.size}-${index}`}
                      className="flex gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 p-2.5"
                    >
                      <div className="w-12 h-14 shrink-0 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800">
                        <img
                          src={item.product_image || NEUTRAL_ITEM_PHOTO}
                          alt={item.product_name}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                          {isPotongPanjangLine(item) ? <Scissors size={14} aria-hidden /> : null}
                          {item.product_name}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {isPaketItem(item)
                            ? [item.kain ? `Kain ${item.kain}` : null, variantName(item.color) || variantName(item.series) || null].filter(Boolean).join(" · ")
                            : [
                                item.kain ? `Kain ${item.kain}` : null,
                                item.series,
                                item.color && item.color !== "default" ? item.color : null,
                                item.size,
                              ]
                                .filter(Boolean)
                                .join(" · ")}{" "}
                          × {item.quantity}
                        </p>
                        {item.weight && item.weight.source !== "service" ? (
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            Berat:{" "}
                            <b className="text-slate-700 dark:text-slate-200">
                              {item.weight.source === "missing" ? "-" : formatWeightExact(item.weight.grams)}
                            </b>
                            {item.weight.source !== "variant" ? (
                              <span className="font-bold text-amber-600 dark:text-amber-400">
                                {" "}
                                ·{" "}
                                {item.weight.source === "product"
                                  ? "berat memakai fallback produk"
                                  : "berat per ukuran belum diisi"}
                              </span>
                            ) : null}
                          </p>
                        ) : null}
                        <p className="text-sm font-bold text-slate-900 dark:text-white mt-1">
                          Rp {formatRupiah(item.price * item.quantity)}
                        </p>
                        {item.customer_price && item.minimum_price ? (
                          <p className="text-xs font-semibold" style={{ color: "#B4552F" }}>
                            Min: Rp {formatRupiah(item.minimum_price)} · Dipilih: Rp {formatRupiah(item.customer_price)}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  ))}
                  {(order.items || []).length === 0 && (
                    <p className="text-sm text-slate-500 dark:text-slate-400">Tidak ada produk tercatat.</p>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
                <Row label="Subtotal produk" value={`Rp ${formatRupiah(order.subtotal)}`} />
                <Row label="Ongkir" value={`Rp ${formatRupiah(order.shipping_cost)}`} />
                {order.discount > 0 ? <Row label="Diskon" value={`- Rp ${formatRupiah(order.discount)}`} /> : null}
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <span className="text-sm font-bold text-slate-900 dark:text-white">Total</span>
                  <span className="text-base font-black font-heading text-slate-900 dark:text-white whitespace-nowrap">
                    Rp {formatRupiah(order.total)}
                  </span>
                </div>
              </div>

            </div>

            {(order.can_edit || order.can_cancel || canHubungiPanel || canDeletePanel) && (
              <div className="shrink-0 flex flex-wrap gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800">
                {canDeletePanel && (
                  <button
                    type="button"
                    onClick={() => onDelete(order)}
                    className="flex-1 min-w-[calc(50%-0.25rem)] flex items-center justify-center gap-2 px-4 py-2.5 border-2 border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 font-bold rounded-xl hover:bg-red-50 dark:hover:bg-red-900/20 transition-all"
                  >
                    <Trash2 size={16} /> Hapus
                  </button>
                )}
                {order.can_edit && (
                  <button
                    onClick={() => onEdit(order)}
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold rounded-xl hover:bg-slate-800 dark:hover:bg-slate-100 transition-all"
                  >
                    <Pencil size={16} /> Ubah
                  </button>
                )}
                {canHubungiPanel && (
                  <button
                    type="button"
                    onClick={() => window.open(`https://wa.me/${panelWa}`, "_blank", "noopener,noreferrer")}
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 border-2 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 transition-all"
                  >
                    Hubungi
                  </button>
                )}
                {order.can_cancel && (
                  <button
                    onClick={() => onCancel(order)}
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 border-2 border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 font-bold rounded-xl hover:bg-red-50 dark:hover:bg-red-900/20 transition-all"
                  >
                    <Ban size={16} /> Batalkan
                  </button>
                )}
              </div>
            )}
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

function PackagingWarning({ warning }) {
  if (!warning) return null;
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-800 dark:border-amber-900/40 dark:bg-amber-900/20 dark:text-amber-200">
      Stok komponen kemasan sempat kurang saat pesanan dikemas. Cek stok komponen di menu Produksi.
    </div>
  );
}

function Row({ label, value, mono }) {
  return (
    <div className="flex items-start justify-between gap-3 px-3.5 py-2">
      <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">{label}</span>
      <span className={`text-sm font-semibold text-slate-900 dark:text-white text-right ${mono ? "font-mono" : ""}`}>
        {value}
      </span>
    </div>
  );
}
