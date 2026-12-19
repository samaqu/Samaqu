"use client";

import { useEffect, useState } from "react";
import { Wallet } from "lucide-react";
import { parseEditedPreorderDp } from "@/lib/preorder";

const rupiah = (value) => `Rp ${Math.round(Number(value) || 0).toLocaleString("id-ID")}`;

/**
 * Dialog "Ubah DP" untuk PO ber-DP yang sisanya belum lunas (salah ketik saat dicatat).
 * Aturan nominal memakai fungsi yang SAMA dengan server (`parseEditedPreorderDp`), jadi pesan salahnya sama.
 * Sistem hanya mencatat angka; uangnya tidak diproses di sini.
 */
export default function PreorderDpDialog({ order, onClose, onConfirm, isBusy = false }) {
  const [value, setValue] = useState("");
  const [notify, setNotify] = useState(true);
  const [touched, setTouched] = useState(false);
  const open = !!order;

  // Dibuka ulang → isian bersih, terisi DP lama supaya mudah dikoreksi.
  useEffect(() => {
    if (order) {
      setValue(String(Math.round(Number(order.preorder_dp_amount) || 0)));
      setNotify(true);
      setTouched(false);
    }
  }, [order]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === "Escape" && !isBusy) onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, isBusy, onClose]);

  if (!order) return null;

  const digits = value.replace(/\D/g, "");
  const parsed = parseEditedPreorderDp(digits, order.total, order.preorder_dp_amount);
  const newBalance = parsed.ok ? Math.max(0, Math.round(Number(order.total) || 0) - parsed.value) : null;

  const submit = () => {
    setTouched(true);
    if (!parsed.ok) return;
    onConfirm?.({ order, amount: parsed.value, notify });
  };

  return (
    <>
      <div className="fixed inset-0 bg-black/60 z-[10000]" onClick={isBusy ? undefined : onClose} />
      <div className="fixed inset-0 z-[10001] flex items-center justify-center p-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Ubah DP pre-order"
          data-testid="preorder-dp-dialog"
          className="bg-white rounded-2xl shadow-2xl w-full max-w-[420px] p-6"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="text-center mb-4">
            <div className="inline-flex items-center justify-center w-14 h-14 bg-amber-100 rounded-full mb-3">
              <Wallet size={28} className="text-amber-700" />
            </div>
            <h3 className="text-lg font-bold text-gray-900 mb-1">Ubah DP pre-order</h3>
            <p className="text-sm text-gray-600 mt-2">
              {order.order_number} · {order.customer_name}
            </p>
          </div>

          <dl className="grid grid-cols-2 gap-2 text-sm mb-3">
            <dt className="text-gray-500">Total pesanan</dt>
            <dd className="text-right font-bold text-gray-900">{rupiah(order.total)}</dd>
            <dt className="text-gray-500">DP tercatat sekarang</dt>
            <dd className="text-right font-bold text-gray-900">{rupiah(order.preorder_dp_amount)}</dd>
          </dl>

          <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-500 mb-1" htmlFor="po-dp-input">
            DP yang benar (rupiah)
          </label>
          <input
            id="po-dp-input"
            data-testid="preorder-dp-input"
            inputMode="numeric"
            autoFocus
            value={digits ? Number(digits).toLocaleString("id-ID") : ""}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") submit();
            }}
            className="w-full rounded-xl border-2 border-gray-200 px-3 py-2 text-base font-bold text-gray-900 mb-1"
          />
          {touched && !parsed.ok ? (
            <p className="text-xs font-semibold text-red-600 mb-2">{parsed.error}</p>
          ) : parsed.ok ? (
            <p data-testid="preorder-dp-preview" className="text-xs font-semibold text-emerald-700 mb-2">
              Sisa pembayaran jadi {rupiah(newBalance)}.
            </p>
          ) : (
            <p className="text-xs text-gray-500 mb-2">{digits && digits !== String(Math.round(Number(order.preorder_dp_amount) || 0)) ? parsed.error : "Ubah angkanya sesuai transfer yang benar-benar diterima."}</p>
          )}

          <label className="flex items-start gap-2 text-sm font-semibold text-gray-800 cursor-pointer mb-4">
            <input type="checkbox" checked={notify} onChange={(event) => setNotify(event.target.checked)} className="mt-1" />
            <span>
              Kirim WA ke pembeli berisi DP dan sisa yang baru
              <span className="block text-xs font-normal text-gray-500">Kalau dimatikan, bisa dikirim nanti lewat tombol “Ingatkan Pelunasan”.</span>
            </span>
          </label>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isBusy}
              className="flex-1 px-5 py-2.5 bg-white border-2 border-gray-200 text-gray-700 font-semibold rounded-xl hover:bg-gray-50 disabled:opacity-50"
            >
              Kembali
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={isBusy}
              data-testid="preorder-dp-confirm"
              className="flex-1 px-5 py-2.5 bg-gray-900 text-white font-bold rounded-xl hover:bg-black disabled:opacity-50"
            >
              {isBusy ? "Menyimpan..." : "Simpan DP"}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
