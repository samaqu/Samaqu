import { Package } from "lucide-react";
import { WEB_PO_ESTIMATE } from "@/lib/preorder-web";

/** Lencana kecil "Pre-Order 21 hari" untuk keranjang dan ringkasan. */
export function PreorderBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-ui font-semibold ${className}`}
      style={{ background: "#111", color: "#fff" }}
    >
      Pre-Order {WEB_PO_ESTIMATE}
    </span>
  );
}

/**
 * Kartu penjelasan Pre-Order di halaman produk: ukuran yang dipilih sedang kosong, jadi dipesan
 * dulu dan dibuat setelah pembayaran. `readyText` = tanggal perkiraan siap (sudah diformat).
 */
export default function PreorderNotice({ readyText }: { readyText: string }) {
  return (
    <div className="mt-3 rounded-2xl p-4" style={{ background: "#f7f5f0", border: "1px solid rgba(0,0,0,.08)" }} data-testid="preorder-notice">
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full" style={{ background: "#111", color: "#fff" }}>
          <Package size={17} aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="text-[14px] font-ui font-semibold leading-snug" style={{ color: "#000" }}>
            Pre-Order · perkiraan siap {readyText}
          </p>
          <p className="mt-1 text-[12.5px] font-ui leading-relaxed" style={{ color: "rgba(0,0,0,.65)" }}>
            Ukuran ini sedang kosong. Kami buatkan setelah pembayaranmu diterima, perkiraan {WEB_PO_ESTIMATE}.
            Kalau ada barang ready di pesanan yang sama, semuanya dikirim bareng saat Pre-Order siap.
          </p>
          <ul className="mt-2 space-y-1 text-[12px] font-ui" style={{ color: "rgba(0,0,0,.8)" }}>
            <li>• Bayar lunas di muka (tanpa COD)</li>
            <li>• Pre-Order tidak bisa dibatalkan</li>
          </ul>
        </div>
      </div>
    </div>
  );
}

/** Catatan di keranjang bila ada barang Pre-Order; `mixed` = ada juga barang ready di keranjang yang sama. */
export function PreorderCartNote({ mixed, className = "" }: { mixed: boolean; className?: string }) {
  return (
    <div className={`rounded-2xl px-4 py-3 text-[12.5px] font-ui leading-relaxed ${className}`} style={{ background: "#f7f5f0", border: "1px solid rgba(0,0,0,.08)", color: "rgba(0,0,0,.75)" }} data-testid="preorder-cart-note">
      <b style={{ color: "#000" }}>Ada barang Pre-Order.</b> Dibuat setelah pembayaran, perkiraan {WEB_PO_ESTIMATE}, bayar lunas, dan tidak bisa dibatalkan.
      {mixed ? " Barang ready di keranjang ini ikut dikirim bareng saat Pre-Order siap." : ""}
    </div>
  );
}
