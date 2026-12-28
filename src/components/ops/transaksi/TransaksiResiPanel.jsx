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

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, ChevronRight, Clipboard, ClipboardCheck, RefreshCw, Truck } from "lucide-react";
import { base44 } from "@/lib/ops-api";
import { formatWeightExact } from "@/lib/shipping-weight";
import { formatRupiah } from "@/components/ops/transaksi/transaksi-format";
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
  const [packagingPreview, setPackagingPreview] = useState(null);
  const [packagingQty, setPackagingQty] = useState({});
  const [packagingLoading, setPackagingLoading] = useState(false);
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
  /** Pesanan sudah diterima: resi final, opsi ganti/input resi manual ditutup. */
  const resiFinal = cancelled || order.status === "selesai" || shippingStatus === "selesai";
  /** Status Dikirim: link resi manual memakai teks "Ubah nomor resi". */
  const isDikirim = order.status === "dikirim" || shippingStatus === "dikirim";
  // Kurir lain: form resi manual langsung terbuka begitu pesanan Diproses (tanpa tombol "Buat Resi" J&T).
  /** Belum boleh ada resi: menunggu stok, sisa DP belum lunas, atau ongkir belum diisi. */
  const terkunci = !cancelled && (order.preorder_waiting === true || order.dp_pending === true || order.shipping_pending === true);
  const manualFormOpen =
    !terkunci && !resiFinal && (manualOpen || (isHbo && !awb) || (isCustom && !awb && order.status === "diproses"));
  const bisaTandaiDikirim =
    !!awb &&
    !cancelled &&
    order.status !== "dikirim" &&
    order.status !== "selesai" &&
    shippingStatus !== "dikirim" &&
    shippingStatus !== "selesai";

  /** Paket kemasan default dari resep; harga hanya ada kalau pemanggil Owner. */
  const loadPackaging = async () => {
    if (!order.order_number) return;
    setPackagingLoading(true);
    setPackagingPreview(null);
    setPackagingWarning(false);
    try {
      const data = await base44.entities.Transaction.packaging(order.order_number);
      setPackagingPreview(data);
      setPackagingQty(
        Object.fromEntries(
          (data?.items || []).map((item) => [item.component_id, String(item.qty)]),
        ),
      );
    } catch {
      setPackagingPreview(null);
    } finally {
      setPackagingLoading(false);
    }
  };

  const getPackagingPayload = () => {
    if (!packagingPreview || packagingPreview.already_packaged) return undefined;
    return {
      items: (packagingPreview.items || [])
        .map((item) => ({
          component_id: item.component_id,
          qty: Number(packagingQty[item.component_id] ?? item.qty),
        }))
        .filter((item) => Number.isFinite(item.qty) && item.qty > 0),
    };
  };

  useEffect(() => {
    if (!manualFormOpen) return;
    loadPackaging();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manualFormOpen, order.order_number]);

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
    void loadPackaging();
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
      const result = await base44.entities.Transaction.createResi(order.order_number, getPackagingPayload());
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
        getPackagingPayload(),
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

  /** GoSend: buka dialog konfirmasi. "ship" memuat paket kemasan dulu (dipotong saat ditandai dikirim). */
  const openGoConfirm = (kind) => {
    if (goBusy) return;
    setGoError("");
    setGoConfirm(kind);
    if (kind === "ship") void loadPackaging();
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
        const result = await base44.entities.Transaction.gosendShip(order.order_number, getPackagingPayload());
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

  const packagingForm = (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Paket kemasan
        </p>
        {packagingPreview?.already_packaged ? (
          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
            Sudah dikemas
          </span>
        ) : null}
      </div>

      {packagingLoading ? (
        <p className="mt-2 text-[11px] font-semibold text-slate-400">Memuat paket kemasan…</p>
      ) : !packagingPreview ? (
        <p className="mt-2 text-[11px] font-semibold text-slate-400">
          Paket default akan dihitung server saat resi dibuat.
        </p>
      ) : (packagingPreview.items || []).length === 0 ? (
        <p className="mt-2 text-[11px] font-semibold text-slate-400">
          Tidak ada komponen kemasan di resep kategori ini.
        </p>
      ) : (
        <>
          <div className="mt-2 space-y-1.5">
            {(packagingPreview.items || [])
              .map((item) => {
                const qty = Number(packagingQty[item.component_id] ?? item.qty) || 0;
                const shortage = item.stock != null && qty > Number(item.stock);
                return (
                  <div key={item.component_id} className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] font-bold text-slate-700 dark:text-slate-200">
                        {item.component_name}
                      </p>
                      <p className={`text-[9.5px] font-semibold ${shortage ? "text-amber-600 dark:text-amber-400" : "text-slate-400"}`}>
                        {item.stock != null ? `stok ${item.stock} ${item.unit_use || ""}` : item.unit_use || ""}
                        {shortage ? " · akan minus" : ""}
                        {item.real_price != null ? ` · Rp ${formatRupiah(item.real_price)}` : ""}
                      </p>
                    </div>
                    <input
                      type="number"
                      min="0"
                      step="0.0001"
                      value={packagingQty[item.component_id] ?? item.qty}
                      onChange={(event) =>
                        setPackagingQty((current) => ({
                          ...current,
                          [item.component_id]: event.target.value,
                        }))
                      }
                      disabled={packagingPreview.already_packaged}
                      className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-right text-xs font-bold text-slate-800 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                );
              })}
          </div>
        </>
      )}
    </div>
  );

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
      {packagingForm}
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

      {/* Konfirmasi "Buat Resi": hasil pra-cek + peringatan sebelum memanggil J&T */}
      <AnimatePresence>
        {resiCheck && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[10000] bg-black/50 backdrop-blur-sm flex items-center justify-center p-5"
            onClick={closeResiConfirm}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="w-full max-w-md max-h-full overflow-y-auto no-scrollbar rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1a1d28] p-5 shadow-xl"
              onClick={(event) => event.stopPropagation()}
            >
              <h4 className="font-heading font-bold text-slate-900 dark:text-white">Buat resi J&T?</h4>

              <div className="mt-3 rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                <div className="px-3.5 py-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Penerima</p>
                  <p className="font-bold text-slate-900 dark:text-white">{resiCheck.receiver?.name || "-"}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{resiCheck.receiver?.phone || "-"}</p>
                </div>
                <div className="px-3.5 py-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Alamat</p>
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-200 leading-snug">
                    {resiCheck.receiver?.address || "-"}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {[resiCheck.receiver?.kecamatan, resiCheck.receiver?.city, resiCheck.receiver?.postal_code]
                      .filter(Boolean)
                      .join(", ")}
                  </p>
                </div>
                <div className="px-3.5 py-2 flex items-center justify-between gap-3">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Berat estimasi</p>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">{formatWeightExact(resiCheck.weight_grams)}</p>
                </div>
              </div>

              <div className="mt-3">{packagingForm}</div>

              <ul className="mt-3 space-y-1.5">
                {(resiCheck.checks || []).map((check) => (
                  <li key={check.key} className="flex items-start gap-2 text-xs">
                    <span className={check.ok ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}>
                      {check.ok ? "✓" : "!"}
                    </span>
                    <span className="min-w-0">
                      <span className={`font-bold ${check.ok ? "text-slate-700 dark:text-slate-200" : "text-amber-700 dark:text-amber-300"}`}>
                        {check.label}
                      </span>
                      {!check.ok && check.detail ? (
                        <span className="block font-semibold text-amber-700 dark:text-amber-300">{check.detail}</span>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>

              <p className="mt-3 flex items-start gap-1.5 text-xs font-bold text-amber-700 dark:text-amber-300">
                <AlertCircle size={14} className="mt-px shrink-0" />
                <span>Ini membuat order sungguhan di J&T dan kurir akan menjemput. Pastikan alamat dan ongkir sudah benar.</span>
              </p>

              {/* Pengaman aksi tak sengaja: tombol "Buat Resi" baru aktif setelah ini dicentang. */}
              <label className="mt-3 flex items-start gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={siapKirim}
                  onChange={(event) => setSiapKirim(event.target.checked)}
                  disabled={resiBusy}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-slate-900 dark:accent-white"
                />
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  Barang sudah ready dan siap diserahkan ke kurir.
                </span>
              </label>

              {resiError ? <p className="mt-2 text-xs font-semibold text-red-600 dark:text-red-400">{resiError}</p> : null}

              <div className="flex gap-2 mt-4">
                <button
                  type="button"
                  onClick={closeResiConfirm}
                  disabled={resiBusy}
                  className="flex-1 px-4 py-2.5 border-2 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-all"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={submitResi}
                  disabled={resiBusy || !resiCheck.ok || !siapKirim}
                  className="flex-1 px-4 py-2.5 bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold rounded-xl hover:bg-slate-800 dark:hover:bg-slate-100 disabled:opacity-60 transition-all"
                >
                  {resiBusy ? "Membuat resi…" : "Buat Resi"}
                </button>
              </div>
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

              {goConfirm === "ship" ? <div className="mt-3">{packagingForm}</div> : null}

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
