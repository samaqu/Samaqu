"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { maskPhoneLast4 } from "@/lib/mask-phone";
import { fetchPaymentMethodById, isPaymentMethodId, legacyPaymentType, normalizeMethodType } from "@/lib/payment-methods";
import {
  sumWeightGramsBySize,
  productWeightMapFromRows,
  variantWeightMapFromRows,
  FALLBACK_ITEM_WEIGHT_GRAMS,
} from "@/lib/shipping-weight";
import { jntServiceCodeFromShippingMethod } from "@/lib/jnt/layanan";
import { labelItemName } from "@/lib/item-label";
import { gosendCaption, isGosend } from "@/lib/gosend";
import { isCustomCourier, parseCustomCourier } from "@/lib/custom-courier";

interface OrderData {
  order_number: string;
  customer_name: string;
  customer_whatsapp: string;
  shipping_address: string;
  shipping_city: string;
  shipping_postal_code: string;
  shipping_notes: string;
  shipping_method: string;
  shipping_cost: number;
  payment_method: string;
  total: number;
  weight: number | null;
  awb_no: string | null;
  status: string;
  /** `voided` = resi sudah dibatalkan di J&T (kolom `orders.jnt_void_status`). */
  jnt_void_status?: string | null;
  created_at: string;
  /** Pesanan reseller: ganti blok pengirim dengan nama toko + WA saat toggle aktif. */
  show_reseller_name_on_label?: boolean | null;
  reseller?: { store_name: string; owner_name?: string | null; whatsapp?: string | null } | null;
  /** Dari `store_settings` (lewat API). `whatsapp` dipakai di header label. */
  store?: { whatsapp?: string | null; store_name?: string | null } | null;
  order_items?: { product_id?: string; product_name: string; color: string; size: string; series?: string | null; kain?: string | null; quantity: number; price: number }[];
}

const LABEL_SIZES = {
  "100x150": { w: 100, h: 150, label: "100 × 150 mm" },
  "78x100": { w: 78, h: 100, label: "78 × 100 mm" },
} as const;
type LabelSize = keyof typeof LABEL_SIZES;
/** Batas label dalam satu halaman cetak. */
const MAKS_LABEL = 60;
const TENGAH = { display: "flex", justifyContent: "center", alignItems: "center", height: "100vh", fontFamily: "sans-serif" } as const;

/**
 * Halaman label: `/label/<no-pesanan>` untuk satu label, `/label/<no-1>,<no-2>,…` untuk cetak massal (satu label per
 * lembar, sekali print). Tombol cetak baru muncul/menyala setelah semua label selesai dimuat, termasuk barcodenya.
 */
export default function LabelPage() {
  const params = useParams();
  const numbers = useMemo(
    () => [...new Set(decodeURIComponent(String(params.orderNumber || "")).split(",").map((n) => n.trim()).filter(Boolean))].slice(0, MAKS_LABEL),
    [params.orderNumber],
  );
  const banyak = numbers.length > 1;
  const [status, setStatus] = useState<Record<string, "siap" | "gagal">>({});
  const tandai = useCallback((nomor: string, hasil: "siap" | "gagal") => setStatus((s) => (s[nomor] === hasil ? s : { ...s, [nomor]: hasil })), []);
  // Ukuran label yang dipilih: "100x150" (desain existing) atau "78x100" (format baru).
  // Query string `?size=` (mis. dari tombol Cetak Resi di ops) hanya menentukan PILIHAN AWAL;
  // kalau tidak ada atau tidak dikenal, perilakunya sama seperti sebelumnya (default 100x150)
  // dan tombol di toolbar tetap bisa mengganti ukurannya.
  const [size, setSize] = useState<LabelSize>(() => {
    if (typeof window === "undefined") return "100x150";
    const param = new URLSearchParams(window.location.search).get("size");
    return param === "78x100" || param === "100x150" ? param : "100x150";
  });
  const dims = LABEL_SIZES[size];
  const siap = numbers.filter((n) => status[n] === "siap").length;
  const gagal = numbers.filter((n) => status[n] === "gagal").length;
  const selesai = siap + gagal === numbers.length;

  return (
    <>
      <style>{`
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { font-family: Arial, Helvetica, sans-serif; background: #e8e8e8; -webkit-font-smoothing: antialiased; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; color-adjust: exact !important; text-rendering: optimizeLegibility; }
        svg { shape-rendering: crispEdges; }
        /* Ukuran halaman mengikuti pilihan label (100×150 atau 78×100). */
        @page { size: ${dims.w}mm ${dims.h}mm; margin: 0; }
        .label-lembar { margin-bottom: 16px; }
        @media print {
          body { margin: 0 !important; padding: 0 !important; background: white !important; }
          .no-print { display: none !important; }
          .label-lembar { margin: 0 !important; }
          .label-lembar + .label-lembar { break-before: page; }
          .label-wrap { box-shadow: none !important; }
          .label-wrap, .label-wrap * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; color-adjust: exact !important; }
          svg { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        }
      `}</style>
      {banyak || siap > 0 ? (
      <div className="no-print" style={{ padding: "16px", textAlign: "center" }}>
        <div style={{ display: "inline-flex", border: "1px solid #c8c8c8", borderRadius: "8px", overflow: "hidden", marginBottom: "12px" }}>
          {(Object.keys(LABEL_SIZES) as LabelSize[]).map((k) => (
            <button
              key={k}
              onClick={() => setSize(k)}
              style={{
                padding: "9px 18px", fontSize: "13px", cursor: "pointer", border: "none",
                background: size === k ? "#333" : "#fff", color: size === k ? "#fff" : "#333",
                fontWeight: size === k ? 700 : 500,
              }}
            >
              {LABEL_SIZES[k].label}
            </button>
          ))}
        </div>
        <div>
          <button onClick={() => window.print()} disabled={!selesai || siap === 0} style={{ padding: "10px 24px", fontSize: "14px", cursor: selesai ? "pointer" : "progress", background: "#333", color: "#fff", border: "none", borderRadius: "6px", opacity: selesai && siap > 0 ? 1 : 0.5 }}>
            {!banyak ? "Cetak Label" : selesai ? `Cetak ${siap} label` : `Memuat label ${siap + gagal} dari ${numbers.length}`}
          </button>
          <span style={{ marginLeft: "12px", fontSize: "12px", color: "#666" }}>Label {dims.label}</span>
        </div>
        {gagal > 0 && banyak ? <p style={{ marginTop: "10px", fontSize: "13px", fontWeight: 700, color: "#b42318" }}>{gagal} label tidak bisa dimuat dan tidak ikut dicetak. Lihat keterangannya di bawah.</p> : null}
      </div>
      ) : null}
      {numbers.map((nomor) => (
        <div key={nomor} className={banyak ? `label-lembar${status[nomor] === "gagal" ? " no-print" : ""}` : undefined}>
          <LabelLembar orderNumber={nomor} size={size} banyak={banyak} onStatus={tandai} />
        </div>
      ))}
    </>
  );
}

function LabelLembar({ orderNumber, size, banyak, onStatus }: { orderNumber: string; size: LabelSize; banyak: boolean; onStatus: (nomor: string, hasil: "siap" | "gagal") => void }) {
  const [order, setOrder] = useState<OrderData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** Kode layanan J&T dari tracking (EZ/ECO) — untuk pesanan lama yang shipping_method-nya "reguler". */
  const [trackedService, setTrackedService] = useState("");
  const [paymentType, setPaymentType] = useState<string | null>(null);
  const dims = LABEL_SIZES[size];
  const barcodeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    async function fetchOrder() {
      // Baca lewat API ber-guard: halaman label memuat data penerima & isi paket, jadi tidak
      // boleh lagi dibaca langsung dari browser dengan anon key.
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/ops/orders?order_number=${encodeURIComponent(orderNumber)}`, {
        headers: { Authorization: `Bearer ${session?.access_token || ""}` },
      });
      const json = await res.json().catch(() => ({}));
      let data: any = json?.order;
      let fetchErr: string | null = res.ok ? null : json?.error || "Gagal memuat pesanan";

      // Nomor retur memakai halaman label yang sama. Kalau bukan pesanan, ambil
      // record retur + item penggantinya, lalu bentuk data label yang sama.
      if (!data) {
        const returnRes = await fetch(`/api/ops/returns?return_number=${encodeURIComponent(orderNumber)}`, {
          headers: { Authorization: `Bearer ${session?.access_token || ""}` },
        });
        const returnJson = await returnRes.json().catch(() => ({}));
        const record = returnRes.ok ? returnJson?.item : null;

        if (record) {
          let recipient = record;
          if (!record.shipping_address && record.order_number) {
            const sourceRes = await fetch(
              `/api/ops/orders?order_number=${encodeURIComponent(record.order_number)}`,
              { headers: { Authorization: `Bearer ${session?.access_token || ""}` } },
            );
            const sourceJson = await sourceRes.json().catch(() => ({}));
            const source = sourceRes.ok ? sourceJson?.order : null;
            if (source) {
              recipient = {
                ...record,
                shipping_address: source.shipping_address || record.shipping_address,
                shipping_city: source.shipping_city || record.shipping_city,
                shipping_kecamatan: source.shipping_kecamatan || record.shipping_kecamatan,
                shipping_postal_code: source.shipping_postal_code || record.shipping_postal_code,
              };
            }
          }

          if (!record.shipping_out_awb) {
            setError("Resi pengganti belum dibuat.");
            setLoading(false);
            return;
          }

          data = {
            order_number: record.return_number,
            customer_name: recipient.customer_name,
            customer_whatsapp: recipient.customer_whatsapp,
            shipping_address: recipient.shipping_address,
            shipping_city: recipient.shipping_city,
            shipping_postal_code: recipient.shipping_postal_code,
            shipping_notes: "",
            shipping_method: "EZ",
            shipping_cost: Number(record.shipping_out_cost) || 0,
            payment_method: "bank",
            total: 0,
            weight: null,
            awb_no: record.shipping_out_awb,
            status: record.status,
            created_at: record.created_at,
            order_items: (record.items || []).map((item: any) => ({
              product_id: item.replacement_product_id || item.product_id,
              product_name: item.replacement_product_name || item.product_name,
              color: (item.replacement_product_id ? item.replacement_color : item.color) || "default",
              size: item.replacement_size || item.size,
              series: item.replacement_series || null,
              kain: item.replacement_kain || null,
              quantity: Number(item.qty) || 1,
              price: Number(item.price) || 0,
            })),
          };
          fetchErr = null;
        }
      }

      if (fetchErr || !data) {
        setError(res.status === 401 ? "Login admin dulu untuk membuka label resi." : "Label tidak ditemukan");
        setLoading(false);
        return;
      }

      // Resi yang sudah di-void tidak boleh dicetak: label mati yang ditempel ke paket bisa
      // menyangkut di sortir J&T. Nomor resinya tetap tersimpan sebagai jejak audit.
      if (data.status === "dibatalkan" || data.jnt_void_status === "voided") {
        setError(
          isGosend(data.shipping_method)
            ? "Pesanan ini sudah dibatalkan, jadi labelnya tidak bisa dicetak lagi."
            : "Resi pesanan ini sudah dibatalkan di J&T, jadi labelnya tidak bisa dicetak lagi."
        );
        setLoading(false);
        return;
      }

      // Berat kosong (pesanan lama) → hitung dari berat per ukuran (`product_variants.weight`),
      // dengan berat produk sebagai cadangan — fungsi pusat yang sama dengan checkout.
      if (!data.weight && data.order_items && data.order_items.length > 0) {
        const productIds = [...new Set(data.order_items.map((item: any) => item.product_id).filter(Boolean))];
        if (productIds.length > 0) {
          const [pRes, vRes] = await Promise.all([
            supabase.from("products").select("id, weight").in("id", productIds),
            supabase.from("product_variants").select("product_id, color, size, weight").in("product_id", productIds),
          ]);
          const { grams, missingQty } = sumWeightGramsBySize(
            data.order_items.map((item: any) => ({
              productId: item.product_id,
              color: item.color,
              size: item.size,
              quantity: item.quantity,
            })),
            productWeightMapFromRows(pRes.data),
            variantWeightMapFromRows(vRes.data)
          );
          data.weight = Math.max(300, grams + missingQty * FALLBACK_ITEM_WEIGHT_GRAMS);
        }
      }

      // Metode pembayaran: pesanan baru simpan id metode, pesanan lama simpan 'bank'/'qris'/'cod'
      if (isPaymentMethodId(data.payment_method)) {
        const pm = await fetchPaymentMethodById(data.payment_method);
        setPaymentType(pm ? normalizeMethodType(pm.method_type) : null);
      } else {
        setPaymentType(legacyPaymentType(data.payment_method));
      }

      setOrder(data);
      setLoading(false);
    }
    fetchOrder().catch(() => {
      setError("Label gagal dimuat. Muat ulang halaman ini.");
      setLoading(false);
    });
  }, [orderNumber]);

  useEffect(() => {
    // Pesanan GoSend tidak punya nomor resi: barcode dibuat dari nomor pesanan supaya label
    // tetap bisa discan/dicocokkan. Pesanan J&T dan label retur tetap memakai nomor resi.
    const barcodeValue = order ? (isGosend(order.shipping_method) ? order.order_number : order.awb_no) : null;
    if (order && !barcodeValue) onStatus(orderNumber, "siap");
    if (!barcodeValue || !barcodeRef.current) return;
    barcodeRef.current.innerHTML = "";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    barcodeRef.current.appendChild(svg);
    // @ts-ignore
    import("jsbarcode").then((mod) => {
      const JsBarcode = mod.default;
      const base = {
        format: "CODE128",
        height: size === "78x100" ? 38 : 50,
        displayValue: true,
        font: "monospace",
        fontSize: size === "78x100" ? 12 : 15,
        fontOptions: "bold",
        textMargin: 2,
        margin: 0,
        background: "#FFFFFF",
        lineColor: "#000000",
      };
      if (size === "78x100") {
        // Label 100x150 punya lebar 2.5px/bar dan muat; label 78mm TIDAK — lebar bar
        // dihitung dari lebar area cetak sebenarnya (78mm dikurangi padding kiri-kanan
        // 2.5mm) supaya barcode berada penuh di dalam label, tidak terpotong.
        const availPx = ((dims.w - 5) / 25.4) * 96;
        JsBarcode(svg, barcodeValue, { ...base, width: 1 });
        const measured = Number(svg.getAttribute("width")) || svg.getBoundingClientRect().width || 0;
        const barWidth = measured > 0 ? Math.min(2.5, (availPx * 0.98) / measured) : 1.5;
        JsBarcode(svg, barcodeValue, { ...base, width: barWidth });
      } else {
        JsBarcode(svg, barcodeValue, { ...base, width: 2.5 });
      }
      onStatus(orderNumber, "siap");
    });
  }, [order, size, dims.w, orderNumber, onStatus]);

  useEffect(() => {
    if (error) onStatus(orderNumber, "gagal");
  }, [error, orderNumber, onStatus]);

  // Layanan J&T sebenarnya: tracking menang (EZ/ECO), lalu teks shipping_method, lalu fallback EZ.
  useEffect(() => {
    if (!order?.awb_no || isCustomCourier(order.shipping_method)) {
      setTrackedService("");
      return;
    }
    let cancelled = false;
    fetch(`/api/jnt/track?awb=${encodeURIComponent(order.awb_no)}`)
      .then((res) => res.json())
      .then((json) => {
        if (!cancelled) setTrackedService(String(json?.data?.detail?.services_code || "").toUpperCase());
      })
      .catch(() => {
        if (!cancelled) setTrackedService("");
      });
    return () => { cancelled = true; };
  }, [order?.awb_no, order?.shipping_method]);

  if (loading) return banyak ? null : <div style={TENGAH}>Memuat label...</div>;
  if (error || !order) {
    const pesan = error || "Pesanan tidak ditemukan";
    return banyak ? (
      <p className="no-print" style={{ textAlign: "center", fontSize: "13px", color: "#b42318" }}>{orderNumber}: {pesan}</p>
    ) : (
      <div style={{ ...TENGAH, color: "red" }}>{pesan}</div>
    );
  }

  const isCod = paymentType === "cod";
  const weightKg = order.weight ? (order.weight / 1000).toFixed(2) : "1.00";
  const printDate = new Date().toLocaleString("id-ID", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const serviceCode = trackedService || jntServiceCodeFromShippingMethod(order.shipping_method) || "EZ";
  const serviceLabel = `Service ${serviceCode}`;
  // GoSend: header "GOSEND", HP penerima LENGKAP (driver perlu menghubungi), ongkir tidak dicatat.
  const isGo = isGosend(order.shipping_method);
  const goCaption = gosendCaption(order.shipping_method);
  const phoneText = isGo ? String(order.customer_whatsapp || "") : maskPhoneLast4(order.customer_whatsapp);
  // Kurir lain (Paxel dsb.): label memakai nama kurirnya, bukan J&T.
  const lain = parseCustomCourier(order.shipping_method);
  const luar = isGo ? { title: "GOSEND", sub: goCaption } : lain ? { title: lain.name.toUpperCase(), sub: lain.service || "Kurir lain" } : null;
  const layananText = isGo ? `GoSend · ${goCaption}` : lain ? [lain.name, lain.service].filter(Boolean).join(" · ") : serviceLabel;
  const ongkirText = isGo ? "-" : `Rp ${order.shipping_cost.toLocaleString("id-ID")}`;
  // Label reseller: pengirim = nama toko + WA reseller (resi tetap atas nama SAMAQU).
  const resellerSender =
    order.show_reseller_name_on_label === true && order.reseller?.store_name ? order.reseller : null;
  // Nomor toko di header label: ikut `store_settings.whatsapp`. Kalau kosong (mis. pesanan
  // retur yang tidak membawa data toko), tetap tampilkan teks lama supaya label tidak bolong.
  const storePhone = String(order.store?.whatsapp || "").trim() || "0812-3456-7890";

  return (
    <>
      {size === "100x150" ? (
      <div className="label-wrap" style={{
        width: "100mm", minHeight: "150mm", margin: "0 auto", background: "#fff",
        boxShadow: "0 2px 8px rgba(0,0,0,.15)", display: "flex", flexDirection: "column",
        overflow: "hidden", fontSize: "9px", lineHeight: "1.3", color: "#000",
      }}>
        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", padding: "3mm 3.5mm 2mm", borderBottom: "2.5px solid #000" }}>
          <div>
            {resellerSender ? (
              <>
                <div style={{ fontSize: "16px", fontWeight: "900", lineHeight: 1.1, wordBreak: "break-word", maxWidth: "60mm" }}>
                  {resellerSender.store_name}
                </div>
                <div style={{ fontSize: "7px", color: "#333", marginTop: "0.5px" }}>
                  Pengirim{resellerSender.whatsapp ? `: ${resellerSender.whatsapp}` : ""}
                </div>
              </>
            ) : (
              <>
                <div style={{ fontSize: "20px", fontWeight: "900", letterSpacing: "2px" }}>SAMAQU</div>
                <div style={{ fontSize: "7px", color: "#333", marginTop: "0.5px" }}>@samaqu.id | {storePhone}</div>
              </>
            )}
          </div>
          {luar ? (
            <div style={{ textAlign: "right" }}>
              <div style={{ fontSize: "14px", fontWeight: "900", letterSpacing: "1px" }}>{luar.title}</div>
              <div style={{ marginTop: "1px" }}>
                <span style={{ fontSize: "7.5px", fontWeight: "700", background: "#000", color: "#fff", padding: "0.4mm 2mm", borderRadius: "1.2mm" }}>{luar.sub}</span>
              </div>
            </div>
          ) : (
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: "14px", fontWeight: "900" }}>J&T <span style={{ fontSize: "9px", fontWeight: "400" }}>EXPRESS</span></div>
            <div style={{ marginTop: "1px" }}>
              <span style={{ fontSize: "7.5px", fontWeight: "700", background: "#000", color: "#fff", padding: "0.4mm 2mm", borderRadius: "1.2mm" }}>{serviceLabel}</span>
              <span style={{ fontSize: "7px", marginLeft: "2px", fontWeight: "600" }}>REGULAR SERVICE</span>
            </div>
          </div>
          )}
        </div>

        {/* Barcode */}
        <div style={{ textAlign: "center", padding: "2mm 3.5mm", borderBottom: "1.5px solid #ddd", display: "flex", justifyContent: "center" }}>
          <div ref={barcodeRef} style={{ lineHeight: 0 }} />
        </div>

        {/* Penerima */}
        <div style={{ padding: "2mm 3.5mm", border: "2px solid #000", margin: "1.5mm 3.5mm", borderRadius: "1.5mm" }}>
          <div style={{ display: "inline-block", fontSize: "7.5px", fontWeight: "800", background: "#000", color: "#fff", padding: "0.4mm 2mm", borderRadius: "1mm", marginBottom: "1.5mm", textTransform: "uppercase" }}>Penerima</div>
          <div style={{ fontSize: "14px", fontWeight: "800", marginBottom: "1mm" }}>{order.customer_name}</div>
          <div style={{ fontSize: "10px", fontWeight: "700", marginBottom: "1mm" }}>{phoneText}</div>
          <div style={{ fontSize: "9px", fontWeight: "600", wordBreak: "break-word", lineHeight: "1.35" }}>
            {order.shipping_address}, {order.shipping_city}{order.shipping_postal_code ? ` ${order.shipping_postal_code}` : ""}
          </div>
        </div>

        {/* ISI KIRIMAN + BERAT */}
        <div style={{ display: "flex", margin: "0 3.5mm", borderTop: "2px dashed #000", borderBottom: "2px dashed #000" }}>
          <div style={{ flex: 1, padding: "1.5mm 3mm 1.5mm 0", borderRight: "2px dashed #000" }}>
            <div style={{ display: "inline-block", fontSize: "7.5px", fontWeight: "800", background: "#000", color: "#fff", padding: "0.4mm 2mm", borderRadius: "1mm", marginBottom: "0.8mm" }}>Isi Kiriman</div>
            <div style={{ fontSize: "10px", fontWeight: "700" }}>Pakaian</div>
          </div>
          <div style={{ flex: 1, padding: "1.5mm 0 1.5mm 3mm" }}>
            <div style={{ display: "inline-block", fontSize: "7.5px", fontWeight: "800", background: "#000", color: "#fff", padding: "0.4mm 2mm", borderRadius: "1mm", marginBottom: "0.8mm" }}>Berat</div>
            <div style={{ fontSize: "10px", fontWeight: "700" }}>{weightKg} KG</div>
          </div>
        </div>

        {/* Pesanan — satu blok per item (nama tebal + baris varian/ukuran/qty) */}
        <div style={{ padding: "1.6mm 3.5mm", borderBottom: "2px dashed #000" }}>
          <div style={{ display: "inline-block", fontSize: "7.5px", fontWeight: "800", background: "#000", color: "#fff", padding: "0.4mm 2mm", borderRadius: "1mm", marginBottom: "0.5mm" }}>Pesanan</div>
          <div>
            {(order.order_items || []).map((it, i) => {
              const rawColor = it.color && it.color !== "default" && it.color !== "-" ? it.color : "";
              const showColor = rawColor && !it.product_name.toLowerCase().includes(rawColor.toLowerCase());
              const meta = [
                it.kain ? `Varian: ${it.kain}` : null,
                showColor ? `Warna: ${rawColor}` : null,
                it.size ? `Ukuran: ${it.size}` : null,
                `Qty: ${it.quantity}`,
              ].filter(Boolean).join(" · ");
              return (
                <div
                  key={i}
                  style={{
                    display: "flex",
                    gap: "1.2mm",
                    alignItems: "flex-start",
                    paddingTop: i > 0 ? "0.9mm" : "0.3mm",
                    marginTop: i > 0 ? "0.9mm" : 0,
                    borderTop: i > 0 ? "0.6px dotted #999" : "none",
                  }}
                >
                  <span style={{ fontSize: "9px", fontWeight: "800", lineHeight: "1.2", minWidth: "3.2mm" }}>{i + 1}.</span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: "10px", fontWeight: "800", lineHeight: "1.2", wordBreak: "break-word" }}>
                      {labelItemName(it)}
                    </div>
                    <div style={{ fontSize: "8px", fontWeight: "600", color: "#222", lineHeight: "1.25", marginTop: "0.3mm", wordBreak: "break-word" }}>
                      {meta}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Catatan pengiriman (mis. titip satpam) - hanya tampil kalau ada isinya */}
        {order.shipping_notes && order.shipping_notes.trim() ? (
          <div style={{ padding: "1.4mm 3.5mm", borderBottom: "2px dashed #000" }}>
            <div style={{ display: "inline-block", fontSize: "7.5px", fontWeight: "800", background: "#000", color: "#fff", padding: "0.4mm 2mm", borderRadius: "1mm", marginBottom: "0.6mm" }}>Catatan</div>
            <div style={{ fontSize: "9.5px", fontWeight: "800", lineHeight: "1.25", wordBreak: "break-word", whiteSpace: "pre-line" }}>{order.shipping_notes.trim()}</div>
          </div>
        ) : null}

        {/* Info Grid */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", margin: "0 3.5mm", borderBottom: "2px solid #000" }}>
          <div style={{ padding: "1.5mm 3mm 1.5mm 0", borderRight: "1.5px solid #000" }}>
            <div style={{ fontSize: "7px", fontWeight: "700", color: "#333", textTransform: "uppercase", letterSpacing: "0.3px" }}>Order ID</div>
            <div style={{ fontSize: "9px", fontWeight: "800", fontFamily: "'Courier New', monospace" }}>{order.order_number}</div>
          </div>
          <div style={{ padding: "1.5mm 0 1.5mm 3mm" }}>
            <div style={{ fontSize: "7px", fontWeight: "700", color: "#333", textTransform: "uppercase", letterSpacing: "0.3px" }}>Layanan</div>
            <div style={{ fontSize: "9px", fontWeight: "800" }}>{layananText}</div>
          </div>
          <div style={{ padding: "1.5mm 3mm 1.5mm 0", borderRight: "1.5px solid #000", borderTop: "1.5px solid #000" }}>
            <div style={{ fontSize: "7px", fontWeight: "700", color: "#333", textTransform: "uppercase", letterSpacing: "0.3px" }}>Biaya (Ongkir)</div>
            <div style={{ fontSize: "9px", fontWeight: "800" }}>{ongkirText}</div>
          </div>
          <div style={{ padding: "1.5mm 0 1.5mm 3mm", borderTop: "1.5px solid #000" }}>
            <div style={{ fontSize: "7px", fontWeight: "700", color: "#333", textTransform: "uppercase", letterSpacing: "0.3px" }}>Tanggal Cetak</div>
            <div style={{ fontSize: "9px", fontWeight: "800" }}>{printDate}</div>
          </div>
        </div>

        {/* Footer */}
        <div style={{ padding: "2mm 3.5mm", display: "flex", alignItems: "center", gap: "1.5mm", marginTop: "auto" }}>
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="2.5"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
          <div style={{ fontSize: "7px", fontWeight: "600", color: "#000", lineHeight: "1.25" }}>Pastikan label ditempel pada paket dengan rapi dan tidak terlipet agar barcode dapat terbaca dengan baik.</div>
        </div>
      </div>
      ) : (
      <div className="label-wrap label-wrap--78" style={{
        width: "78mm", margin: "0 auto", background: "#fff",
        display: "flex", flexDirection: "column",
        fontSize: "8px", lineHeight: "1.25", color: "#000",
      }}>
        {/* Header ringkas — nama toko + layanan J&T sebaris */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "1.1mm 2.5mm 0.9mm", borderBottom: "2px solid #000" }}>
          {resellerSender ? (
            <div style={{ minWidth: 0, maxWidth: "46mm" }}>
              <div style={{ fontSize: "10px", fontWeight: "900", lineHeight: 1.1, wordBreak: "break-word" }}>
                {resellerSender.store_name}
              </div>
              {resellerSender.whatsapp ? (
                <div style={{ fontSize: "6.5px", fontWeight: "700", marginTop: "0.2mm" }}>{resellerSender.whatsapp}</div>
              ) : null}
            </div>
          ) : (
            <div style={{ fontSize: "12px", fontWeight: "900", letterSpacing: "1px" }}>SAMAQU</div>
          )}
          {luar ? (
            <div style={{ textAlign: "right", lineHeight: "1.12" }}>
              <div style={{ fontSize: "8px", fontWeight: "900", letterSpacing: "0.5px" }}>{luar.title}</div>
              <div style={{ fontSize: "6px", fontWeight: "700", marginTop: "0.1mm" }}>{luar.sub}</div>
            </div>
          ) : (
          <div style={{ textAlign: "right", lineHeight: "1.12" }}>
            <div style={{ fontSize: "8px", fontWeight: "900" }}>J&amp;T <span style={{ fontSize: "6px", fontWeight: "400" }}>EXPRESS</span></div>
            <div style={{ fontSize: "6px", fontWeight: "700", marginTop: "0.1mm" }}>{serviceLabel} · REGULAR SERVICE</div>
          </div>
          )}
        </div>

        {/* Barcode + nomor resi */}
        <div style={{ textAlign: "center", padding: "1mm 2.5mm", borderBottom: "1.5px solid #000", display: "flex", justifyContent: "center" }}>
          <div ref={barcodeRef} style={{ lineHeight: 0 }} />
        </div>

        {/* Penerima */}
        <div style={{ padding: "1.1mm 2.5mm", border: "1.5px solid #000", margin: "1mm 2.5mm", borderRadius: "1mm" }}>
          <div style={{ display: "inline-block", fontSize: "6px", fontWeight: "800", background: "#000", color: "#fff", padding: "0.25mm 1.5mm", borderRadius: "0.8mm", marginBottom: "0.6mm", textTransform: "uppercase" }}>Penerima</div>
          <div style={{ fontSize: "11px", fontWeight: "800", lineHeight: "1.15", wordBreak: "break-word" }}>{order.customer_name}</div>
          <div style={{ fontSize: "9px", fontWeight: "700", marginTop: "0.3mm" }}>{phoneText}</div>
          <div style={{ fontSize: "8px", fontWeight: "600", marginTop: "0.3mm", lineHeight: "1.2", wordBreak: "break-word" }}>
            {order.shipping_address}, {order.shipping_city}{order.shipping_postal_code ? ` ${order.shipping_postal_code}` : ""}
          </div>
        </div>

        {/* Isi kiriman + berat */}
        <div style={{ display: "flex", margin: "0 2.5mm", borderTop: "1.5px solid #000", borderBottom: "1.5px solid #000" }}>
          <div style={{ flex: 1, padding: "0.7mm 2mm 0.7mm 0", borderRight: "1px solid #000" }}>
            <div style={{ fontSize: "6px", fontWeight: "800", textTransform: "uppercase", letterSpacing: "0.3px" }}>Isi Kiriman</div>
            <div style={{ fontSize: "8.5px", fontWeight: "700", marginTop: "0.2mm" }}>Pakaian</div>
          </div>
          <div style={{ flex: 1, padding: "0.7mm 0 0.7mm 2mm" }}>
            <div style={{ fontSize: "6px", fontWeight: "800", textTransform: "uppercase", letterSpacing: "0.3px" }}>Berat</div>
            <div style={{ fontSize: "8.5px", fontWeight: "700", marginTop: "0.2mm" }}>{weightKg} KG</div>
          </div>
        </div>

        {/* Pesanan — daftar ringkas, tinggi menyesuaikan jumlah item */}
        <div style={{ padding: "1mm 2.5mm", borderBottom: "1.5px solid #000" }}>
          <div style={{ fontSize: "6px", fontWeight: "800", textTransform: "uppercase", letterSpacing: "0.3px", marginBottom: "0.4mm" }}>Pesanan</div>
          {(order.order_items || []).map((it, i) => {
            const rawColor = it.color && it.color !== "default" && it.color !== "-" ? it.color : "";
            const showColor = rawColor && !it.product_name.toLowerCase().includes(rawColor.toLowerCase());
            const meta = [
              it.kain ? `Varian: ${it.kain}` : null,
              showColor ? `Warna: ${rawColor}` : null,
              it.size ? `Ukuran: ${it.size}` : null,
              `Qty: ${it.quantity}`,
            ].filter(Boolean).join(" · ");
            return (
              <div
                key={i}
                style={{
                  display: "flex", gap: "1mm", alignItems: "flex-start",
                  paddingTop: i > 0 ? "0.5mm" : "0.15mm", marginTop: i > 0 ? "0.5mm" : 0,
                  borderTop: i > 0 ? "0.5px dotted #999" : "none",
                }}
              >
                <span style={{ fontSize: "8px", fontWeight: "800", lineHeight: "1.15", minWidth: "2.4mm" }}>{i + 1}.</span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: "8px", fontWeight: "800", lineHeight: "1.15", wordBreak: "break-word" }}>
                    {labelItemName(it)}
                  </div>
                  <div style={{ fontSize: "6.5px", fontWeight: "600", color: "#222", lineHeight: "1.15", marginTop: "0.15mm", wordBreak: "break-word" }}>
                    {meta}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Catatan pengiriman (mis. titip satpam) - hanya tampil kalau ada isinya */}
        {order.shipping_notes && order.shipping_notes.trim() ? (
          <div style={{ padding: "0.9mm 2.5mm", borderBottom: "1.5px solid #000" }}>
            <div style={{ fontSize: "6px", fontWeight: "800", textTransform: "uppercase", letterSpacing: "0.3px", marginBottom: "0.3mm" }}>Catatan</div>
            <div style={{ fontSize: "8px", fontWeight: "800", lineHeight: "1.2", wordBreak: "break-word", whiteSpace: "pre-line" }}>{order.shipping_notes.trim()}</div>
          </div>
        ) : null}

        {/* Info grid */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", margin: "0 2.5mm" }}>
          <div style={{ padding: "0.8mm 2mm 0.8mm 0", borderRight: "1px solid #000", borderBottom: "1.5px solid #000" }}>
            <div style={{ fontSize: "5.5px", fontWeight: "700", color: "#333", textTransform: "uppercase", letterSpacing: "0.3px" }}>Order ID</div>
            <div style={{ fontSize: "7.5px", fontWeight: "800", fontFamily: "'Courier New', monospace", wordBreak: "break-all" }}>{order.order_number}</div>
          </div>
          <div style={{ padding: "0.8mm 0 0.8mm 2mm", borderBottom: "1.5px solid #000" }}>
            <div style={{ fontSize: "5.5px", fontWeight: "700", color: "#333", textTransform: "uppercase", letterSpacing: "0.3px" }}>Layanan</div>
            <div style={{ fontSize: "7.5px", fontWeight: "800" }}>{layananText}</div>
          </div>
          <div style={{ padding: "0.8mm 2mm 0.8mm 0", borderRight: "1px solid #000" }}>
            <div style={{ fontSize: "5.5px", fontWeight: "700", color: "#333", textTransform: "uppercase", letterSpacing: "0.3px" }}>Biaya (Ongkir)</div>
            <div style={{ fontSize: "7.5px", fontWeight: "800" }}>{ongkirText}</div>
          </div>
          <div style={{ padding: "0.8mm 0 0.8mm 2mm" }}>
            <div style={{ fontSize: "5.5px", fontWeight: "700", color: "#333", textTransform: "uppercase", letterSpacing: "0.3px" }}>Tanggal Cetak</div>
            <div style={{ fontSize: "7.5px", fontWeight: "800" }}>{printDate}</div>
          </div>
        </div>
      </div>
      )}
    </>
  );
}
