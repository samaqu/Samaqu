import type { ButtonHTMLAttributes } from "react";
import { ArrowRight } from "lucide-react";

/**
 * Bar bawah selebar layar: total di kiri, tombol di kanan. HP saja (< md), dipakai panel keranjang,
 * halaman /cart, dan checkout. Tingginya 80px = `--checkout-bar-h` di globals.css.
 */
export default function CheckoutBar({ label, total, children, ...tombol }: { label: string; total: number } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <div
      className="flex items-center gap-4 bg-white px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] rounded-t-3xl"
      style={{ boxShadow: "0 -1px 0 rgba(0,0,0,.06), 0 -10px 28px -14px rgba(0,0,0,.18)" }}
    >
      <div className="min-w-0 flex-1">
        <p className="text-[12.5px] font-ui" style={{ color: "#666" }}>{label}</p>
        <p className="text-[19px] font-ui font-semibold leading-tight tabular-nums whitespace-nowrap" style={{ color: "#000" }}>
          Rp {total.toLocaleString("id-ID")}
        </p>
      </div>
      <button
        type="button"
        {...tombol}
        className="shrink-0 h-[52px] px-6 rounded-full flex items-center gap-2.5 text-[15px] font-ui font-semibold transition-transform duration-200 active:scale-[0.97] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
        style={{ background: "#000", color: "#fff" }}
      >
        {children}
        <ArrowRight size={18} strokeWidth={2} aria-hidden />
      </button>
    </div>
  );
}
