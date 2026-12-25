"use client";

import { useState } from "react";
import type { CatalogUpdate } from "./api";
import { Modal } from "./Modal";

/** Aksi massal untuk series yang dicentang di tabel Produk & Harga. */
export default function BulkBar({
  selectedIds,
  busy,
  onApply,
}: {
  selectedIds: string[];
  busy: boolean;
  onApply: (updates: CatalogUpdate[], message: string) => Promise<boolean>;
}) {
  const [discountOpen, setDiscountOpen] = useState(false);
  const [discountDraft, setDiscountDraft] = useState("");

  if (selectedIds.length === 0) return null;

  const applyDiscount = async () => {
    const num = Number(discountDraft.replace(",", "."));
    if (!Number.isFinite(num) || num < 0 || num > 100) return;
    const ok = await onApply(
      selectedIds.map((id) => ({ id, reseller_discount_percent: Math.round(num * 100) / 100 })),
      `Diskon khusus ${num}% disimpan untuk ${selectedIds.length} series.`
    );
    if (ok) {
      setDiscountOpen(false);
      setDiscountDraft("");
    }
  };

  return (
    <>
      <div className="rsa-massal">
        <b>{selectedIds.length} series dipilih</b>
        <button
          type="button"
          disabled={busy}
          onClick={() => setDiscountOpen(true)}
          className="rsa-tombol utama"
        >
          Atur diskon
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            onApply(
              selectedIds.map((id) => ({ id, reseller_discount_percent: null })),
              `Diskon khusus dilepas untuk ${selectedIds.length} series (ikut default).`
            )
          }
          className="rsa-tombol"
        >
          Pakai diskon umum
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            onApply(
              selectedIds.map((id) => ({ id, reseller_enabled: true })),
              `${selectedIds.length} series dinyalakan untuk reseller.`
            )
          }
          className="rsa-tombol"
        >
          Nyalakan untuk reseller
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            onApply(
              selectedIds.map((id) => ({ id, reseller_enabled: false })),
              `${selectedIds.length} series dimatikan untuk reseller.`
            )
          }
          className="rsa-tombol bahaya"
        >
          Matikan untuk reseller
        </button>
        {busy ? <span className="text-[13px] text-slate-500">Menyimpan…</span> : null}
      </div>

      {discountOpen ? (
        <Modal title="Atur diskon khusus" onClose={() => setDiscountOpen(false)} width={420}>
          <p className="text-[12.5px] text-slate-600">
            Diskon khusus berlaku untuk {selectedIds.length} series terpilih dan menggantikan diskon umum.
          </p>
          <div className="flex items-center gap-2 mt-3">
            <div className="flex flex-1 items-center rounded-xl border-2 border-slate-200 bg-white px-3 focus-within:border-slate-400">
              <input
                className="w-full bg-transparent py-2.5 text-sm font-bold text-slate-900 outline-none"
                inputMode="decimal"
                placeholder="25"
                value={discountDraft}
                onChange={(e) => setDiscountDraft(e.target.value.replace(/[^\d.,]/g, "").slice(0, 6))}
                autoFocus
              />
              <span className="text-[13px] font-bold text-slate-500">%</span>
            </div>
            <button
              type="button"
              onClick={applyDiscount}
              disabled={busy}
              className="rsa-tombol utama"
            >
              Terapkan
            </button>
          </div>
          <p className="text-[13px] text-slate-500 mt-2">Isi 0 sampai 100. Mau kembali ke diskon umum? Pakai tombol “Pakai diskon umum”.</p>
        </Modal>
      ) : null}
    </>
  );
}
