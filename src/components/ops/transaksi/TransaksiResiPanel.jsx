"use client";

/**
 * Panel resi J&T untuk menu Transaksi (ops), dipakai di drawer Detail Transaksi (section "Pengiriman J&T").
 *
 * Isinya: tampilan nomor resi (bisa disalin) + status kirim + tombol cetak dua ukuran, dan tombol
 * "Buat Resi" dengan pra-cek + dialog konfirmasi bila resinya belum ada.
 *
 * Yang SENGAJA tidak dilakukan:
 *  - tidak membuat resi otomatis: pembuatan resi selalu lewat klik eksplisit + konfirmasi,
 *    karena ini aksi sungguhan ke J&T (kurir menjemput, resinya tidak bisa dibatalkan dari sini);
 *  - tidak ada retry otomatis; satu kali klik = satu kali panggil.
 *
 * Endpoint yang dipakai semuanya sudah ada: `Resi.check` (pra-cek baca-saja) dan
 * `Transaction.createResi` (route admin `PATCH /api/admin/orders` aksi `createJnt`, apa adanya).
 */

import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, CheckCircle2, ChevronRight, Clipboard, ClipboardCheck, MapPin, Package, RefreshCw, Truck, User, X } from "lucide-react";
import { base44 } from "@/lib/ops-api";
import { formatWeightExact } from "@/lib/shipping-weight";
import { formatTrackingTime } from "@/lib/jnt/track-status";
import { jntServiceCodeFromShippingMethod } from "@/lib/jnt/layanan";
import { gosendCaption, isGosend } from "@/lib/gosend";
import ConfirmDialog from "@/components/ops/ConfirmDialog";
import { buildCustomCourierMethod, CUSTOM_COURIER_NAME_MAX, CUSTOM_COURIER_SERVICE_MAX, customCourierLabel, isCustomCourier } from "@/lib/custom-courier";

/** Label status kirim yang dipakai layar (nilainya dari `orders.shipping_status`). */
const SHIPPING_STATUS_LABEL = { menunggu_pickup: "Menunggu pickup", dikirim: "Dikirim", selesai: "Selesai" };

/** Pesan khusus dari route createJnt: resi sudah terbit di J&T tapi gagal dicatat di sistem. */
const RESI_ISSUED_NOT_SAVED = "Resi J&T terbit tapi gagal disimpan";

/** Ukuran label terakhir yang dipakai admin — biar tidak memilih lagi tiap kali mencetak. */
const LABEL_SIZE_KEY = "samaqu:ops-label-size";

/** Warna aksen dialog Buat Resi: `--il-1` diisi tema panel admin; di office kosong, jadi warna teks biasa. */
const RESI_ACCENT_STYLE = { color: "var(--il-1, currentColor)" };
const RESI_ICON_STYLE = { ...RESI_ACCENT_STYLE, background: "color-mix(in srgb, var(--il-1, #64748b) 14%, transparent)" };
const RESI_BORDER_STYLE = { borderColor: "var(--il-1, currentColor)" };

/** Judul masalah per pra-cek yang belum lolos (label dari server berbunyi "sudah beres", mis. "Kecamatan terisi"). */
const RESI_PROBLEM_TITLE = {
  receiver_name: "Nama penerima belum terisi",
  receiver_phone: "Nomor WhatsApp penerima belum benar",
  address: "Alamat belum terisi",
  city: "Kota/kabupaten belum terisi",
  district: "Kecamatan belum terisi",
  area_code: "Kecamatan belum dikenali J&T",
  not_cancelled: "Pesanan sudah dibatalkan",
  no_resi: "Pesanan sudah punya nomor resi",
};

function readLabelSize() {
  try {
    const stored = window.localStorage.getItem(LABEL_SIZE_KEY);
    return stored === "78x100" || stored === "100x150" ? stored : "100x150";
  } catch {
    return "100x150";
  }
}

const TransaksiResiPanel = forwardRef(function TransaksiResiPanel(
  {
    order,
    onResiCreated,
    hidePrintButton = false,
    latestTracking = null,
    trackingState = "idle",
    /**
     * `compact` hanya untuk drawer panel admin: nomor resi & status terbaru sudah ditampilkan
     * di blok resi bergradasi, jadi panel ini cukup mengeluarkan aksinya (buat resi, ubah resi
     * HBO, tandai dikirim, cetak). Tidak mengubah logic apa pun.
     */
    compact = false,
  },
  ref,
) {
  const [resiCheck, setResiCheck] = useState(null);
  const [resiChecking, setResiChecking] = useState(false);
  const [resiBusy, setResiBusy] = useState(false);
  const [resiError, setResiError] = useState("");
  const [resiIssuedWarning, setResiIssuedWarning] = useState(false);
  /** Pengaman klik tak sengaja: wajib dicentang sebelum resi benar-benar dibuat. */
  const [siapKirim, setSiapKirim] = useState(false);
  const [copied, setCopied] = useState(false);
  /** Resi yang baru saja dibuat dari panel ini (langsung tampil tanpa menunggu muat ulang). */
  const [createdAwb, setCreatedAwb] = useState("");
  const [labelSize, setLabelSize] = useState(readLabelSize);
  /** Ukuran yang sedang dikonfirmasi untuk dicetak ("" = dialog cetak tertutup). */
  const [printSize, setPrintSize] = useState("");
  /** Kunci proses per transaksi: klik beruntun / Enter berulang tidak mengirim dua panggilan. */
  const resiLock = useRef(false);
  /**
   * Resi manual (HBO): pesanannya sudah dibuat admin di J&T VIP, jadi nomor resinya diketik di
   * sini. Form dibuka otomatis kalau layanan tersimpan memang HBO.
   */
  const [manualOpen, setManualOpen] = useState(false);
  const [manualAwb, setManualAwb] = useState("");
  /** Ekspedisi lain (mis. Baraka Express) untuk pesanan J&T/HBO yang dikirim lewat ekspedisi lain. Kosong = resi HBO biasa. */
  const [manualCourier, setManualCourier] = useState("");
  const [manualCourierService, setManualCourierService] = useState("");
  const [manualShipped, setManualShipped] = useState("belum");
  const [confirmLain, setConfirmLain] = useState(false);
  const [manualBusy, setManualBusy] = useState(false);
  const [packagingWarning, setPackagingWarning] = useState(false);
  const [manualError, setManualError] = useState("");
  const [shippingBusy, setShippingBusy] = useState(false);
  // Void resi saja (tanpa membatalkan pesanan): konfirmasi dua langkah, tombol hanya untuk resi API J&T yang belum dijemput.
  const [voidStep, setVoidStep] = useState(false);
  const [voidBusy, setVoidBusy] = useState(false);
  const [voidError, setVoidError] = useState("");
  // ── GoSend (tanpa resi J&T): konfirmasi "ship" / "done", hasil terbaru, dan pesan galat ──
  const [goBusy, setGoBusy] = useState(false);
  const [goError, setGoError] = useState("");
  const [goConfirm, setGoConfirm] = useState("");
  const [goPatch, setGoPatch] = useState(null);

  const awb = createdAwb || order?.awb_no || "";
  const cancelled = order?.status === "dibatalkan";
  /** Resi sudah di-void di J&T (`orders.jnt_void_status`) — labelnya tidak boleh dicetak lagi. */
  const voided = cancelled || order?.jnt_void_status === "voided";
  /** Pesanan GoSend: tidak ada resi, tapi tetap ada label (barcode dari nomor pesanan). */
  const isGo = isGosend(order?.shipping_method);
  /** Kurir lain (ekspedisi di luar J&T): resi diinput manual, tanpa label J&T & tanpa tracking J&T. */
  const isCustom = isCustomCourier(order?.shipping_method);
  const goPrintable = isGo && !cancelled;
  /** Baris kecil di bawah status: lokasi + waktu scan terakhir dari J&T. */
  const trackingMeta = latestTracking
    ? [latestTracking.location, formatTrackingTime(latestTracking.dateTime)].filter(Boolean).join(" · ")
    : "";

  // Panel admin menaruh tombol "Cetak Resi" di footer drawer (sebelah "Ubah"). Aksinya
  // dipanggil dari luar lewat ref, supaya dialog pilih ukuran tetap satu sumber di sini.
  useImperativeHandle(ref, () => ({
    print: () => {
      if ((awb && !voided) || goPrintable) setPrintSize(labelSize);
    },
  }), [awb, voided, labelSize, goPrintable, isCustom]);

  if (!order) return null;

  // Status GoSend terkini: hasil aksi barusan menang atas data pesanan yang dibawa dari induk.
  const goStatus = goPatch?.status ?? order.status;
  const goShip = goPatch?.shipping_status ?? order.shipping_status ?? "";
  const goSelesai = goStatus === "selesai" || goShip === "selesai";
  const goSudahKirim = goSelesai || goStatus === "dikirim" || goShip === "dikirim";
  const goBisaKirim = isGo && !cancelled && goStatus === "diproses" && !goSudahKirim;
  const goBisaSelesai = isGo && !cancelled && goSudahKirim && !goSelesai;

  const shippingStatus = createdAwb ? "menunggu_pickup" : order.shipping_status || "";
  /** Layanan tersimpan — HBO = pesanan dibuat manual di J&T VIP, resinya diinput admin. */
  const isHbo = jntServiceCodeFromShippingMethod(order.shipping_method) === "HBO";
  /** Isi dialog Buat Resi: nama layanan dan pra-cek yang belum lolos. */
  const resiService = jntServiceCodeFromShippingMethod(order.shipping_method);
  const resiProblems = (resiCheck?.checks || []).filter((check) => !check.ok);
  /** Pesanan sudah diterima: resi final, opsi ganti/input resi manual ditutup. */
  const resiFinal = cancelled || order.status === "selesai" || shippingStatus === "selesai";
  /** Status Dikirim: link resi manual memakai teks "Ubah nomor resi". */
  const isDikirim = order.status === "dikirim" || shippingStatus === "dikirim";
  // Kurir lain: form resi manual langsung terbuka begitu pesanan Diproses (tanpa tombol "Buat Resi" J&T).
  const manualFormOpen =
    !resiFinal && (manualOpen || (isHbo && !awb) || (isCustom && !awb && order.status === "diproses"));
  const bisaTandaiDikirim =
    !!awb &&
    !cancelled &&
    order.status !== "dikirim" &&
    order.status !== "selesai" &&
    shippingStatus !== "dikirim" &&
    shippingStatus !== "selesai";

  // Return lebih awal harus SESUDAH semua hook: status bisa berubah selagi drawer terbuka (mis. pelunasan dicatat).
  // Pre-order yang menunggu stok: belum ada barang untuk dikirim, jadi TIDAK ada tombol resi/kirim/GoSend
  // (server juga menolaknya). Dibuka lagi setelah admin menandai "Stok sudah ready" di menu Pre-Order.
  if (order.preorder_waiting === true && !cancelled) {
    return (
      <div
        data-testid="preorder-waiting-panel"
        className="rounded-lg border border-purple-200 bg-purple-50 px-3 py-2.5 text-xs font-semibold text-purple-800 dark:border-purple-900/40 dark:bg-purple-900/20 dark:text-purple-200"
      >
        Pre-order menunggu stok. Resi dan pengiriman dibuka setelah barangnya tersedia: klik “Isi barang datang” di menu Pre-Order.
        {order.dp_pending ? ` Sisa DP Rp ${Math.round(Number(order.balance_due) || 0).toLocaleString("id-ID")} juga harus dilunasi dulu (Catat pelunasan).` : ""}
      </div>
    );
  }

  // Pre-order ber-DP yang stoknya sudah ready tapi sisanya belum dibayar: resi/kirim/GoSend dikunci
  // (server juga menolaknya) sampai admin menekan "Catat pelunasan".
  if (order.dp_pending === true && !cancelled) {
    return (
      <div
        data-testid="preorder-unsettled-panel"
        className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-semibold text-amber-800 dark:border-amber-900/40 dark:bg-amber-900/20 dark:text-amber-200"
      >
        Sisa DP Rp {Math.round(Number(order.balance_due) || 0).toLocaleString("id-ID")} belum dibayar. Resi dan pengiriman dibuka setelah pelunasan dicatat: tekan “Catat Pelunasan” di bawah.
      </div>
    );
  }

  // Pesanan reseller "ongkir menyusul": ongkir belum diisi, jadi belum ada resi/kirim/GoSend (server juga
  // menolaknya). Dibuka setelah admin menekan "Isi Ongkir" di menu Reseller → Riwayat Pesanan.
  if (order.shipping_pending === true && !cancelled) {
    return (
      <div
        data-testid="shipping-pending-panel"
        className="rounded-lg border border-cyan-200 bg-cyan-50 px-3 py-2.5 text-xs font-semibold text-cyan-800 dark:border-cyan-900/40 dark:bg-cyan-900/20 dark:text-cyan-200"
      >
        Ongkir pesanan reseller ini belum diisi. Resi dan pengiriman dibuka setelah ongkir terisi: pakai “Isi Ongkir” di menu Reseller → Riwayat Pesanan.
      </div>
    );
  }

  /** Langkah 1: pra-cek baca-saja (server memeriksa alamat, nomor, kode area J&T, berat). */
  const openResiConfirm = async () => {
    if (resiLock.current || resiChecking) return;
    resiLock.current = true;
    setResiChecking(true);
    setResiError("");
    setResiIssuedWarning(false);
    // Selalu mulai dari belum dicentang — pengaman dari klik tak sengaja.
    setSiapKirim(false);
    setResiCheck(null);
    setPackagingWarning(false);
    try {
      const result = await base44.entities.Resi.check(order.order_number);
      setResiCheck(result);
    } catch (error) {
      setResiError(error instanceof Error ? error.message : "Gagal memeriksa data resi. Coba lagi.");
    } finally {
      setResiChecking(false);
      resiLock.current = false;
    }
  };

  const closeResiConfirm = () => {
    if (resiBusy) return;
    setResiCheck(null);
    setResiError("");
    setSiapKirim(false);
  };

  /** Langkah 2: panggil pembuatan resi (aksi sungguhan ke J&T). Tidak ada retry otomatis. */
  const submitResi = async () => {
    if (resiLock.current || resiBusy) return;
    resiLock.current = true;
    setResiBusy(true);
    setResiError("");
    try {
      const result = await base44.entities.Transaction.createResi(order.order_number);
      const awbNo = result?.awbNo || "";
      setPackagingWarning(Boolean(result?.packagingWarning));
      setCreatedAwb(awbNo);
      setResiBusy(false);
      setResiCheck(null);
      resiLock.current = false;
      onResiCreated?.({
        awb_no: awbNo,
        shipping_status: result?.shippingStatus || "menunggu_pickup",
        ...(result?.serviceCode ? { shipping_method: `J&T ${result.serviceCode}` } : {}),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Gagal membuat resi. Coba lagi.";
      setResiBusy(false);
      resiLock.current = false;
      // Kondisi khusus: resi sudah terbit di J&T tapi gagal dicatat → JANGAN tawarkan coba lagi.
      if (message.includes(RESI_ISSUED_NOT_SAVED)) {
        setResiCheck(null);
        setResiIssuedWarning(true);
        onResiCreated?.(null, true);
        return;
      }
      setResiError(message);
    }
  };

  const copyAwb = async () => {
    if (!awb) return;
    try {
      await navigator.clipboard.writeText(awb);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  /** Buka halaman label yang sudah ada; ukuran terakhir diingat supaya cetak berikutnya cepat. */
  const openLabel = (size) => {
    try {
      window.localStorage.setItem(LABEL_SIZE_KEY, size);
    } catch {
      /* localStorage bisa diblokir — abaikan, cetak tetap jalan */
    }
    setLabelSize(size);
    // Panel admin (admin.samaqu.id → /panel-admin/*) punya halaman label sendiri. Kalau dipaksa
    // "/admin/label", host admin me-rewrite-nya jadi /panel-admin/admin/label → 404.
    const labelBase = window.location.pathname.startsWith("/panel-admin") ? "/panel-admin/label" : "/admin/label";
    window.open(`${labelBase}/${order.order_number}?size=${size}`, "_blank", "noopener,noreferrer");
  };

  const sizeLabel = (size) => (size === "78x100" ? "Cetak 78 × 100 mm" : "Cetak 100 × 150 mm");

  /** Simpan nomor resi yang dibuat manual di J&T VIP (HBO). Bisa dipakai untuk mengedit resi. */
  const submitManualResi = async () => {
    if (manualBusy) return;
    const resi = manualAwb.trim();
    setManualError("");
    if (!resi) {
      setManualError("Nomor resi wajib diisi.");
      return;
    }
    // Ekspedisi lain hanya untuk pesanan yang BELUM kurir lain (yang sudah kurir lain tetap memakai namanya).
    const courierText = isCustom ? "" : manualCourier.trim();
    let courierMethod = "";
    if (courierText) {
      const built = buildCustomCourierMethod(courierText, manualCourierService);
      if (!built.ok) {
        setManualError(built.error);
        return;
      }
      courierMethod = built.method;
    }
    setManualBusy(true);
    try {
      const result = await base44.entities.Transaction.createManualResi(
        order.order_number,
        resi,
        manualShipped === "sudah",
        undefined, // kemasan dihitung server dari resep
        courierText ? { name: courierText, service: manualCourierService } : undefined,
      );
      const awbNo = result?.awbNo || resi;
      setPackagingWarning(Boolean(result?.packagingWarning));
      setCreatedAwb(awbNo);
      setManualOpen(false);
      onResiCreated?.({
        awb_no: awbNo,
        shipping_status: result?.shippingStatus || (manualShipped === "sudah" ? "dikirim" : "menunggu_pickup"),
        ...(result?.status ? { status: result.status } : {}),
        // Kurir lain tetap kurir lain (server juga tidak menimpanya); selain itu resi manual = HBO.
        shipping_method: courierMethod || (isCustom ? order.shipping_method : "J&T HBO"),
      });
    } catch (error) {
      setManualError(error instanceof Error ? error.message : "Gagal menyimpan nomor resi. Coba lagi.");
    } finally {
      setManualBusy(false);
    }
  };

  /** "Tandai Dikirim" untuk resi HBO yang sebelumnya belum dijemput. */
  const tandaiDikirim = async () => {
    if (shippingBusy) return;
    setShippingBusy(true);
    setManualError("");
    try {
      const result = await base44.entities.Transaction.markShipped(order.order_number);
      onResiCreated?.({
        awb_no: result?.awbNo || awb,
        shipping_status: "dikirim",
        ...(result?.status ? { status: result.status } : {}),
      });
    } catch (error) {
      setManualError(error instanceof Error ? error.message : "Gagal menandai dikirim. Coba lagi.");
    } finally {
      setShippingBusy(false);
    }
  };

  /** GoSend: buka dialog konfirmasi. Kemasan dipotong server saat ditandai dikirim. */
  const openGoConfirm = (kind) => {
    if (goBusy) return;
    setGoError("");
    setGoConfirm(kind);
  };

  const submitVoidResi = async () => {
    if (voidBusy) return;
    setVoidBusy(true);
    setVoidError("");
    try {
      await base44.entities.Transaction.voidResi(order.order_number, true);
      setVoidStep(false);
      onResiCreated?.({ status: "selesai", shipping_status: "selesai", jnt_void_status: "voided" });
    } catch (error) {
      setVoidError(error instanceof Error ? error.message : "Gagal void resi. Coba lagi.");
    } finally {
      setVoidBusy(false);
    }
  };

  /** GoSend: "Tandai Dikirim" / "Tandai Selesai". Server idempoten: klik ulang tidak mengulang efek samping. */
  const submitGo = async () => {
    if (goBusy || resiLock.current) return;
    resiLock.current = true;
    setGoBusy(true);
    setGoError("");
    try {
      if (goConfirm === "ship") {
        const result = await base44.entities.Transaction.gosendShip(order.order_number);
        setPackagingWarning(Boolean(result?.packagingWarning));
        const patch = { status: result?.status || "dikirim", shipping_status: result?.shippingStatus || "dikirim" };
        setGoPatch(patch);
        onResiCreated?.(patch);
      } else if (goConfirm === "done") {
        const result = await base44.entities.Transaction.gosendDone(order.order_number);
        const patch = { status: result?.status || "selesai", shipping_status: result?.shippingStatus || "selesai" };
        setGoPatch(patch);
        onResiCreated?.(patch);
      }
      setGoConfirm("");
    } catch (error) {
      setGoError(error instanceof Error ? error.message : "Gagal memperbarui status. Coba lagi.");
    } finally {
      setGoBusy(false);
      resiLock.current = false;
    }
  };

  const inputClass =
    "mt-1 w-full px-3 py-2 bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-700 rounded-lg text-sm font-semibold text-slate-900 dark:text-white focus:border-slate-400 dark:focus:border-slate-500 focus:outline-none disabled:opacity-60";

  const manualForm = (
    <div className="space-y-2.5">
      <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
        {isCustom
          ? `Kurir lain (bukan J&T): ${customCourierLabel(order.shipping_method)}. Masukkan nomor resi dari ekspedisi di sini. Tidak ada tracking otomatis.`
          : "Pesanan HBO dibuat manual di J&T VIP, masukkan nomor resi di sini. Kalau paket dikirim lewat ekspedisi lain (mis. Baraka Express), isi nama ekspedisinya di bawah."}
      </p>
      {!isCustom ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <label className="block">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Ekspedisi lain (opsional)
            </span>
            <input
              type="text"
              value={manualCourier}
              onChange={(event) => setManualCourier(event.target.value)}
              maxLength={CUSTOM_COURIER_NAME_MAX}
              placeholder="Kosongkan untuk resi HBO"
              disabled={manualBusy}
              className={inputClass}
            />
          </label>
          <label className="block">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Layanan (opsional)
            </span>
            <input
              type="text"
              value={manualCourierService}
              onChange={(event) => setManualCourierService(event.target.value)}
              maxLength={CUSTOM_COURIER_SERVICE_MAX}
              placeholder="Mis. Cargo"
              disabled={manualBusy || !manualCourier.trim()}
              className={inputClass}
            />
          </label>
        </div>
      ) : null}
      <label className="block">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {isCustom || manualCourier.trim() ? "Nomor Resi Ekspedisi" : "Nomor Resi HBO"}
        </span>
        <input
          type="text"
          value={manualAwb}
          onChange={(event) => setManualAwb(event.target.value)}
          placeholder="Mis. JP1234567890"
          disabled={manualBusy}
          className={`${inputClass} font-mono`}
        />
      </label>
      <label className="block">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Status paket
        </span>
        <select
          value={manualShipped}
          onChange={(event) => setManualShipped(event.target.value)}
          disabled={manualBusy}
          className={inputClass}
        >
          <option value="belum">Baru dibuat, belum dijemput</option>
          <option value="sudah">Sudah dikirim</option>
        </select>
      </label>
      {manualError ? <p className="text-xs font-semibold text-red-600 dark:text-red-400">{manualError}</p> : null}
      <div className="flex gap-2">
        {awb ? (
          <button
            type="button"
            onClick={() => {
              setManualOpen(false);
              setManualError("");
            }}
            disabled={manualBusy}
            className="flex-1 px-3 py-2.5 border-2 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold rounded-xl text-sm hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-all"
          >
            Batal
          </button>
        ) : null}
        <button
          type="button"
          onClick={submitManualResi}
          disabled={manualBusy}
          className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2.5 bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold rounded-xl text-sm hover:bg-slate-800 dark:hover:bg-slate-100 disabled:opacity-60 transition-all"
        >
          <Truck size={15} /> {manualBusy ? "Menyimpan…" : "Simpan Resi"}
        </button>
      </div>
    </div>
  );

  return (
    <>
      {packagingWarning ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-800 dark:border-amber-900/40 dark:bg-amber-900/20 dark:text-amber-200">
          Kemasan belum tercatat sempurna (stok minus atau gagal simpan). Resi tetap dibuat. Cek menu Produksi.
        </div>
      ) : null}

      {isGo ? (
        /* GoSend: tanpa resi J&T. "Buat Resi" dan input resi HBO sengaja TIDAK ada di sini (server juga menolaknya). */
        <div className="space-y-2.5" data-testid="gosend-panel">
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {cancelled
              ? "Pesanan ini sudah dibatalkan."
              : goSelesai
                ? "Status: Selesai. Paket sudah ditandai diterima."
                : goSudahKirim
                  ? "Status: Dikirim lewat GoSend. Tandai selesai kalau paket sudah diterima."
                  : goStatus === "pending"
                    ? "Pesanan belum lunas. Tandai dikirim baru bisa setelah pesanan Lunas."
                    : `${gosendCaption(order.shipping_method)}. Tanpa resi J&T: setelah driver mengambil paket, tandai dikirim.`}
          </p>

          {goPrintable && !hidePrintButton ? (
            <button
              type="button"
              onClick={() => setPrintSize(labelSize)}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 border-2 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold rounded-xl text-sm hover:bg-slate-50 dark:hover:bg-slate-800 transition-all"
            >
              Cetak Label
            </button>
          ) : null}

          {goBisaKirim ? (
            <button
              type="button"
              onClick={() => openGoConfirm("ship")}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold rounded-xl text-sm hover:bg-slate-800 dark:hover:bg-slate-100 transition-all"
            >
              <Truck size={15} /> Tandai Dikirim
            </button>
          ) : null}

          {goBisaSelesai ? (
            <button
              type="button"
              onClick={() => openGoConfirm("done")}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold rounded-xl text-sm hover:bg-slate-800 dark:hover:bg-slate-100 transition-all"
            >
              Tandai Selesai
            </button>
          ) : null}

          {goError && !goConfirm ? <p className="text-xs font-semibold text-red-600 dark:text-red-400">{goError}</p> : null}
        </div>
      ) : awb ? (
        <>
          {compact ? null : (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Nomor Resi</p>
                  <p className="text-sm font-black font-mono text-slate-900 dark:text-white truncate">{awb}</p>
                </div>
                <button
                  type="button"
                  onClick={copyAwb}
                  className={`shrink-0 inline-flex items-center justify-center p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors ${
                    copied ? "text-emerald-600 dark:text-emerald-400" : "text-slate-600 dark:text-slate-300"
                  }`}
                  aria-label={copied ? "Nomor resi tersalin" : "Salin nomor resi"}
                  title={copied ? "Tersalin" : "Salin nomor resi"}
                >
                  {copied ? <ClipboardCheck size={15} /> : <Clipboard size={15} />}
                </button>
              </div>

              {/* Pesanan yang sudah dibatalkan: `shipping_status` lama masih "menunggu_pickup"
                  (jalur pembatalan tidak mengubah kolom itu), jadi ditampilkan "Dibatalkan". */}
              {cancelled ? (
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Status: <b className="text-red-600 dark:text-red-400">Dibatalkan</b>
                </p>
              ) : latestTracking ? (
                /* Status J&T ditampilkan APA ADANYA (tanpa label karangan) + scan terakhirnya. */
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Status terbaru:{" "}
                    <b className="text-slate-700 dark:text-slate-200">{latestTracking.status}</b>
                  </p>
                  {trackingMeta ? (
                    <p className="mt-0.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">{trackingMeta}</p>
                  ) : null}
                </div>
              ) : shippingStatus || trackingState === "loading" ? (
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Status kirim:{" "}
                  <b className="text-slate-700 dark:text-slate-200">
                    {trackingState === "loading" ? "memuat…" : SHIPPING_STATUS_LABEL[shippingStatus] || shippingStatus}
                  </b>
                </p>
              ) : null}
            </>
          )}

          {!voided && !hidePrintButton ? (
            /* Satu tombol saja (alurnya sama dengan "Buat Resi" / "Atur Pesanan"): klik → popup
               → pilih ukuran label → halaman label dibuka di tab baru. */
            <button
              type="button"
              onClick={() => setPrintSize(labelSize)}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 border-2 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold rounded-xl text-sm hover:bg-slate-50 dark:hover:bg-slate-800 transition-all"
            >
              {isCustom ? "Cetak Label" : "Cetak Resi"}
            </button>
          ) : null}

          {/* Void resi saja: untuk resi API J&T yang terbuat padahal paket diambil sendiri. Pesanan TIDAK dibatalkan,
              stok tidak berubah, status jadi Selesai. Server menolak kalau resi sudah dijemput. */}
          {order?.jnt_order_id && awb && !voided && !resiFinal && !isDikirim && shippingStatus === "menunggu_pickup" ? (
            voidStep ? (
              <div className="rounded-xl border-2 border-red-200 p-3 space-y-2">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Void resi {awb} di J&amp;T, lalu tandai pesanan Selesai (diambil sendiri)? Pesanan tidak dibatalkan dan stok tidak berubah.
                </p>
                <div className="flex gap-2">
                  <button type="button" disabled={voidBusy} onClick={() => { setVoidStep(false); setVoidError(""); }} className="flex-1 px-3 py-2 border-2 border-slate-200 rounded-xl text-sm font-bold">
                    Batal
                  </button>
                  <button type="button" disabled={voidBusy} onClick={submitVoidResi} className="flex-1 px-3 py-2 bg-red-600 text-white rounded-xl text-sm font-bold disabled:opacity-60">
                    {voidBusy ? "Memproses…" : "Ya, void resi"}
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" onClick={() => setVoidStep(true)} className="od-link-hbo">
                <span>Void resi saja (diambil sendiri)</span>
                <ChevronRight size={12} />
              </button>
            )
          ) : null}
          {voidError ? <p className="text-xs font-semibold text-red-600 dark:text-red-400">{voidError}</p> : null}

          {/* Resi HBO: dibuat manual di J&T VIP — admin bisa mengedit nomornya dan menandai
              paket sudah dikirim (notifikasi menyusul lewat jalur yang sama dengan EZ/ECO). */}
          {!resiFinal ? (
            manualOpen ? (
              manualForm
            ) : (
              <button
                type="button"
                onClick={() => {
                  setManualOpen(true);
                  setManualAwb(awb);
                  setManualError("");
                  // Pesanan yang paketnya sudah jalan jangan dimundurkan saat resinya diedit.
                  setManualShipped(shippingStatus === "dikirim" || shippingStatus === "selesai" ? "sudah" : "belum");
                }}
                className="od-link-hbo"
              >
                <RefreshCw size={12} />
                <span>{isHbo || isCustom || isDikirim ? "Ubah nomor resi" : "Ganti ke resi HBO (input manual)"}</span>
                <ChevronRight size={12} />
              </button>
            )
          ) : null}

          {!manualOpen && manualError ? (
            <p className="text-xs font-semibold text-red-600 dark:text-red-400">{manualError}</p>
          ) : null}

          {/* Kurir lain tidak punya scan J&T, jadi statusnya hanya bisa dimajukan manual. */}
          {isCustom && bisaTandaiDikirim && !voided ? (
            <>
              <button
                type="button"
                disabled={shippingBusy}
                onClick={() => setConfirmLain(true)}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold rounded-xl text-sm hover:bg-slate-800 dark:hover:bg-slate-100 transition-all disabled:opacity-60"
              >
                <Truck size={15} /> {shippingBusy ? "Memproses…" : "Tandai Dikirim"}
              </button>
              <ConfirmDialog
                open={confirmLain}
                zIndex={10000}
                title="Tandai pesanan dikirim?"
                message={`Klik hanya kalau paket sudah diambil kurir ${customCourierLabel(order.shipping_method)}. Customer akan dikirimi WA berisi nomor resi.`}
                confirmLabel="Sudah diambil kurir"
                onConfirm={() => { setConfirmLain(false); void tandaiDikirim(); }}
                onCancel={() => setConfirmLain(false)}
              />
            </>
          ) : null}

          {/*
            Tombol "Tandai Dikirim" sengaja TIDAK dirender lagi di semua tampilan (ops, panel
            admin, /admin). Status dikirim/selesai hanya boleh datang dari scan J&T lewat cron
            sync-tracking, supaya status tidak bisa dimundurkan/dimajukan manual.
            Fungsi `tandaiDikirim`/`markShipped` dan API-nya tetap ada (tidak dihapus).
          */}
        </>
      ) : cancelled ? (
        <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
          Pesanan ini sudah dibatalkan, jadi resi tidak dibuat dari sini.
        </p>
      ) : manualFormOpen ? (
        manualForm
      ) : order.status === "diproses" ? (
        <>
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Belum ada resi J&T. Nomor resi dibuat di J&T dan kurir akan menjemput paket.
          </p>
          <button
            type="button"
            onClick={openResiConfirm}
            disabled={resiChecking}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold rounded-xl text-sm hover:bg-slate-800 dark:hover:bg-slate-100 disabled:opacity-60 transition-all"
          >
            <Truck size={15} /> {resiChecking ? "Memeriksa data…" : "Buat Resi"}
          </button>
          {/* Pesanan HBO tidak dibuat lewat API J&T — resinya diinput dari J&T VIP. */}
          <button
            type="button"
            onClick={() => {
              setManualOpen(true);
              setManualAwb("");
              setManualError("");
            }}
            className="w-full text-[11px] font-bold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 transition-colors"
          >
            Input resi manual (HBO / ekspedisi lain)
          </button>
        </>
      ) : (
        /* Di drawer panel admin pesanan website tidak punya aksi resi sama sekali; keterangannya
           sudah diwakili chip "Resi otomatis setelah bayar", jadi kalimat ini tidak diulang. */
        compact ? null : (
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Resi untuk pesanan ini dibuat lewat alur pesanan, bukan dari menu Transaksi.
          </p>
        )
      )}

      {resiError && !resiCheck ? (
        <p className="text-xs font-semibold text-red-600 dark:text-red-400">{resiError}</p>
      ) : null}

      {resiIssuedWarning ? (
        <div className="rounded-lg border-2 border-amber-300 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-900/20 px-3 py-2.5">
          <p className="text-xs font-black text-amber-800 dark:text-amber-200">
            Resi sudah terbit di J&T tetapi belum tercatat di sistem.
          </p>
          <p className="text-xs font-semibold text-amber-800 dark:text-amber-200 mt-1">
            JANGAN klik Buat Resi lagi. Muat ulang halaman untuk melihat apakah resi sudah tercatat, dan hubungi admin
            sistem bila belum.
          </p>
        </div>
      ) : null}

      {/* Konfirmasi "Buat Resi": hasil pra-cek + peringatan sebelum memanggil J&T.
          HP: panel dari bawah layar; layar lebar: kotak di tengah. Warna aksen ikut tema panel (`--il-1`). */}
      <AnimatePresence>
        {resiCheck && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[10000] bg-black/50 flex items-end sm:items-center justify-center sm:p-5"
            onClick={closeResiConfirm}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="buat-resi-judul"
              initial={{ opacity: 0, y: 48 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 48 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
              className="w-full sm:max-w-md max-h-[94%] sm:max-h-full overflow-y-auto no-scrollbar rounded-t-[28px] sm:rounded-[28px] bg-white dark:bg-[#1a1d28] px-5 pt-2.5 sm:pt-5 shadow-xl"
              style={{ paddingBottom: "calc(20px + env(safe-area-inset-bottom))" }}
              onClick={(event) => event.stopPropagation()}
            >
              <div aria-hidden="true" className="sm:hidden mx-auto mb-3.5 h-1 w-10 rounded-full bg-slate-200 dark:bg-slate-700" />

              <div className="flex items-center gap-3">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] dark:text-white" style={RESI_ICON_STYLE}>
                  <Truck size={22} aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <h4 id="buat-resi-judul" className="font-heading text-lg font-extrabold leading-tight text-slate-900 dark:text-white">Buat resi J&T</h4>
                  {resiService ? <p className="text-[13px] font-medium text-slate-500 dark:text-slate-400">Layanan {resiService}</p> : null}
                </div>
                <button
                  type="button"
                  onClick={closeResiConfirm}
                  disabled={resiBusy}
                  aria-label="Tutup"
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 disabled:opacity-60"
                >
                  <X size={20} aria-hidden="true" />
                </button>
              </div>

              <div className="mt-4 rounded-[20px] bg-slate-50 dark:bg-slate-900 px-4 divide-y divide-slate-200 dark:divide-slate-800">
                <div className="flex gap-3 py-3.5">
                  <User size={20} aria-hidden="true" className="mt-0.5 shrink-0" style={RESI_ACCENT_STYLE} />
                  <div className="min-w-0">
                    <p className="text-base font-bold text-slate-900 dark:text-white">{resiCheck.receiver?.name || "-"}</p>
                    <p className="text-sm text-slate-600 dark:text-slate-400">{resiCheck.receiver?.phone || "-"}</p>
                  </div>
                </div>
                <div className="flex gap-3 py-3.5">
                  <MapPin size={20} aria-hidden="true" className="mt-0.5 shrink-0" style={RESI_ACCENT_STYLE} />
                  <div className="min-w-0 text-sm leading-normal">
                    <p className="break-words font-semibold text-slate-800 dark:text-slate-100">{resiCheck.receiver?.address || "-"}</p>
                    <p className="text-slate-600 dark:text-slate-400">
                      {[resiCheck.receiver?.kecamatan, resiCheck.receiver?.city, resiCheck.receiver?.postal_code]
                        .filter(Boolean)
                        .join(", ")}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3 py-3.5">
                  <Package size={20} aria-hidden="true" className="shrink-0" style={RESI_ACCENT_STYLE} />
                  <p className="flex-1 text-sm text-slate-600 dark:text-slate-400">Berat paket</p>
                  <p className="text-base font-extrabold text-slate-900 dark:text-white">{formatWeightExact(resiCheck.weight_grams)}</p>
                </div>
              </div>

              {/* Semua beres = satu baris; ada yang kurang = hanya masalahnya yang tampil. */}
              {resiProblems.length === 0 && resiCheck.ok ? (
                <p className="mt-3.5 flex items-center gap-2.5 text-sm font-bold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 size={20} aria-hidden="true" className="shrink-0" />
                  Data pengiriman sudah lengkap
                </p>
              ) : (
                <div className="mt-3.5 flex gap-2.5 rounded-2xl bg-amber-50 dark:bg-amber-900/20 px-3.5 py-3 text-sm text-amber-800 dark:text-amber-200">
                  <AlertCircle size={20} aria-hidden="true" className="mt-px shrink-0" />
                  <ul className="min-w-0 space-y-2">
                    {resiProblems.length === 0 ? <li className="font-bold">Resi belum bisa dibuat untuk pesanan ini.</li> : null}
                    {resiProblems.map((check) => (
                      <li key={check.key}>
                        <span className="font-bold">{RESI_PROBLEM_TITLE[check.key] || `Belum lolos: ${check.label}`}</span>
                        {check.detail ? <span className="block">{check.detail}</span> : null}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Pengaman aksi tak sengaja: tombol "Buat Resi" baru aktif setelah ini dinyalakan. */}
              <label
                className="mt-3.5 flex min-h-[58px] cursor-pointer select-none items-center gap-3 rounded-[18px] border-[1.5px] border-slate-200 dark:border-slate-700 px-4 py-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-slate-400"
                style={siapKirim ? RESI_BORDER_STYLE : undefined}
              >
                <span className="flex-1 text-[15px] font-bold text-slate-800 dark:text-slate-100">Barang siap diserahkan ke kurir</span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={siapKirim}
                  onChange={(event) => setSiapKirim(event.target.checked)}
                  disabled={resiBusy}
                  className="sr-only"
                />
                <span aria-hidden="true" className={`h-[30px] w-[50px] shrink-0 rounded-full p-[3px] transition-colors ${siapKirim ? "bg-slate-900 dark:bg-emerald-600" : "bg-slate-300 dark:bg-slate-600"}`}>
                  <span className={`block h-6 w-6 rounded-full bg-white transition-transform ${siapKirim ? "translate-x-5" : ""}`} />
                </span>
              </label>

              {resiError ? <p role="alert" className="mt-3 text-sm font-semibold text-red-600 dark:text-red-400">{resiError}</p> : null}

              <button
                type="button"
                onClick={submitResi}
                disabled={resiBusy || !resiCheck.ok || !siapKirim}
                className={`mt-4 h-[54px] w-full rounded-[18px] text-base! font-extrabold! transition-colors ${
                  resiCheck.ok && siapKirim
                    ? "bg-slate-900 dark:bg-white text-white dark:text-slate-900 disabled:opacity-70"
                    : "bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                }`}
              >
                {resiBusy ? "Membuat resi…" : "Buat Resi"}
              </button>
              <p className="mt-3 text-center text-[12.5px] font-medium text-slate-500 dark:text-slate-400">
                Order langsung masuk ke J&T dan kurir akan menjemput. Pastikan alamat dan ongkir sudah benar.
              </p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* GoSend: konfirmasi "Tandai Dikirim" / "Tandai Selesai" — aksi ini memotong kemasan dan mengirim WA ke customer. */}
      <AnimatePresence>
        {goConfirm ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[10000] bg-black/50 backdrop-blur-sm flex items-center justify-center p-5"
            onClick={() => {
              if (!goBusy) setGoConfirm("");
            }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="w-full max-w-md max-h-full overflow-y-auto no-scrollbar rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1a1d28] p-5 shadow-xl"
              onClick={(event) => event.stopPropagation()}
              data-testid="gosend-confirm"
            >
              <h4 className="font-heading font-bold text-slate-900 dark:text-white">
                {goConfirm === "ship" ? "Tandai pesanan dikirim?" : "Tandai pesanan selesai?"}
              </h4>

              <div className="mt-3 rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                <div className="px-3.5 py-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Penerima</p>
                  <p className="font-bold text-slate-900 dark:text-white">{order.customer_name || "-"}</p>
                </div>
                <div className="px-3.5 py-2 flex items-center justify-between gap-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">No. Order</p>
                  <p className="font-mono text-xs font-bold text-slate-900 dark:text-white">{order.order_number}</p>
                </div>
                <div className="px-3.5 py-2 flex items-center justify-between gap-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Kurir</p>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">{order.shipping_method}</p>
                </div>
              </div>

              <p className="mt-3 flex items-start gap-1.5 text-xs font-bold text-amber-700 dark:text-amber-300">
                <AlertCircle size={14} className="mt-px shrink-0" />
                <span>
                  {goConfirm === "ship"
                    ? "Kemasan akan dipotong dari stok, status jadi Dikirim, dan customer menerima WhatsApp bahwa pesanan dikirim lewat GoSend. Pastikan driver sudah mengambil paket."
                    : "Status jadi Selesai dan customer menerima WhatsApp bahwa paket sudah diterima (dengan ajakan ulasan). Pastikan paket benar-benar sudah sampai."}
                </span>
              </p>

              {goError ? <p className="mt-2 text-xs font-semibold text-red-600 dark:text-red-400">{goError}</p> : null}

              <div className="flex gap-2 mt-4">
                <button
                  type="button"
                  onClick={() => setGoConfirm("")}
                  disabled={goBusy}
                  className="flex-1 px-4 py-2.5 border-2 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-all"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={submitGo}
                  disabled={goBusy}
                  className="flex-1 px-4 py-2.5 bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold rounded-xl hover:bg-slate-800 dark:hover:bg-slate-100 disabled:opacity-60 transition-all"
                >
                  {goBusy ? "Memproses…" : goConfirm === "ship" ? "Ya, tandai dikirim" : "Ya, tandai selesai"}
                </button>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* Konfirmasi cetak resi — alurnya sengaja SAMA dengan "Buat Resi": pilih dulu, baru cetak. */}
      <AnimatePresence>
        {printSize ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[10000] bg-black/50 backdrop-blur-sm flex items-center justify-center p-5"
            onClick={() => setPrintSize("")}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="w-full max-w-md max-h-full overflow-y-auto no-scrollbar rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1a1d28] p-5 shadow-xl"
              onClick={(event) => event.stopPropagation()}
            >
              <h4 className="font-heading font-bold text-slate-900 dark:text-white">
                {isGo ? "Cetak label GoSend?" : isCustom ? `Cetak label ${customCourierLabel(order.shipping_method)}?` : "Cetak label J&T?"}
              </h4>

              {/* Irama dialog sengaja sama dengan dialog "Buat resi J&T?": info di atas,
                  peringatan kecil, lalu dua tombol di bawah. */}
              <div className="mt-3 rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                <div className="px-3.5 py-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Penerima</p>
                  <p className="font-bold text-slate-900 dark:text-white">{order.customer_name || "-"}</p>
                </div>
                <div className="px-3.5 py-2 flex items-center justify-between gap-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">{isGo ? "Kurir" : "Nomor Resi"}</p>
                  <p className="font-mono text-xs font-bold text-slate-900 dark:text-white">{isGo ? order.shipping_method : awb || "-"}</p>
                </div>
                <div className="px-3.5 py-2 flex items-center justify-between gap-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">No. Order</p>
                  <p className="font-mono text-xs font-bold text-slate-900 dark:text-white">{order.order_number}</p>
                </div>
              </div>

              <p className="mt-3 flex items-start gap-1.5 text-xs font-bold text-amber-700 dark:text-amber-300">
                <AlertCircle size={14} className="mt-px shrink-0" />
                <span>
                  Halaman label dibuka di tab baru — tinggal tekan "Cetak Label" di sana. Tombol kanan memakai ukuran
                  terakhir: {printSize === "78x100" ? "78 × 100 mm" : "100 × 150 mm"}.
                </span>
              </p>

              <div className="flex gap-2 mt-4">
                <button
                  type="button"
                  onClick={() => setPrintSize("")}
                  className="flex-1 px-4 py-2.5 border-2 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 transition-all"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const size = printSize;
                    setPrintSize("");
                    openLabel(size);
                  }}
                  className="flex-1 px-4 py-2.5 bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold rounded-xl hover:bg-slate-800 dark:hover:bg-slate-100 transition-all"
                >
                  {sizeLabel(printSize)}
                </button>
              </div>

              {/* Ukuran lain tetap bisa dipilih (sekali klik, tanpa menutup dialog dulu). */}
              <button
                type="button"
                onClick={() => setPrintSize(printSize === "78x100" ? "100x150" : "78x100")}
                className="mt-2 w-full text-[11px] font-bold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 transition-colors"
              >
                Pakai ukuran lain: {sizeLabel(printSize === "78x100" ? "100x150" : "78x100")}
              </button>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>
  );
});

export default TransaksiResiPanel;
