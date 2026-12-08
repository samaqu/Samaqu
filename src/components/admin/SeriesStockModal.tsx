"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { m as motion, AnimatePresence } from "framer-motion";
import { ArrowRight, Layers, Loader2, Minus, Plus, X } from "lucide-react";

/**
 * Modal "Stok khusus series" (Edit Produk).
 *
 * Stok khusus = barang fisik yang hanya boleh dijual satu series turunan (mis. hasil tukar size Imron),
 * di luar stok bersama dengan induknya. Modal ini hanya mengumpulkan jumlah + alasan; pengiriman ke server
 * dilakukan pemanggil lewat `onSubmit` (mengembalikan pesan error, atau null kalau sukses).
 */

const QUICK_REASONS = ["Tukar size", "Koreksi hitungan", "Barang retur", "Lainnya"] as const;
const MAX_QTY = 1000;

export default function SeriesStockModal({
  open,
  seriesName,
  productName,
  size,
  current,
  onClose,
  onSubmit,
}: {
  open: boolean;
  seriesName: string;
  productName: string;
  size: string;
  /** Stok khusus sekarang (pcs). */
  current: number;
  onClose: () => void;
  onSubmit: (delta: number, reason: string) => Promise<string | null>;
}) {
  const [mode, setMode] = useState<"add" | "sub">("add");
  const [qtyText, setQtyText] = useState("1");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mounted, setMounted] = useState(false);
  const qtyRef = useRef<HTMLInputElement | null>(null);
  const reasonRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => setMounted(true), []);

  // Buka modal = mulai dari keadaan bersih.
  useEffect(() => {
    if (!open) return;
    setMode("add");
    setQtyText("1");
    setReason("");
    setBusy(false);
    setError("");
    const t = window.setTimeout(() => qtyRef.current?.select(), 80);
    return () => window.clearTimeout(t);
  }, [open]);

  // Kunci scroll halaman di belakang modal.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  const qty = useMemo(() => {
    const n = parseInt(qtyText, 10);
    return Number.isFinite(n) && n > 0 ? Math.min(n, MAX_QTY) : 0;
  }, [qtyText]);
  const delta = mode === "add" ? qty : -qty;
  const after = current + delta;
  const tooMuch = mode === "sub" && qty > current;
  const reasonOk = reason.trim().length >= 3;
  const canSave = !busy && qty > 0 && !tooMuch && reasonOk;

  function close() {
    if (!busy) onClose();
  }

  async function save() {
    if (!canSave) {
      if (!reasonOk) {
        setError("Alasan wajib diisi.");
        reasonRef.current?.focus();
      }
      return;
    }
    setBusy(true);
    setError("");
    const message = await onSubmit(delta, reason.trim());
    if (message) {
      setBusy(false);
      setError(message);
    }
    // Sukses: pemanggil menutup modal.
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, busy]);

  function step(by: number) {
    const next = Math.min(MAX_QTY, Math.max(1, (qty || 1) + by));
    setQtyText(String(next));
    setError("");
  }

  const afterTone = tooMuch ? "#dc2626" : delta > 0 ? "#047857" : delta < 0 ? "#b45309" : "#18181b";

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="series-stock-modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-4"
          style={{ background: "rgba(9,9,11,.5)", backdropFilter: "blur(4px)" }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ssm-title"
            initial={{ opacity: 0, y: 36, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 36, scale: 0.98 }}
            transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
            className="flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-white sm:max-w-md sm:rounded-3xl"
            style={{ boxShadow: "0 30px 70px -20px rgba(0,0,0,.45)", border: "1px solid rgba(0,0,0,.06)" }}
          >
            {/* Kepala */}
            <div className="flex items-start gap-3 px-5 pb-3 pt-5">
              <span
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl"
                style={{ background: "#fffbeb", color: "#b45309", border: "1px solid #fde68a" }}
                aria-hidden
              >
                <Layers size={20} />
              </span>
              <div className="min-w-0 flex-1">
                <h3 id="ssm-title" className="text-[17px] font-extrabold leading-tight" style={{ color: "#18181b" }}>
                  Stok khusus {seriesName}
                </h3>
                <p className="mt-0.5 truncate text-[13px]" style={{ color: "#71717a" }}>
                  {productName} · ukuran <b style={{ color: "#3f3f46" }}>{size}</b>
                </p>
              </div>
              <button
                type="button"
                onClick={close}
                disabled={busy}
                aria-label="Tutup"
                className="-mr-1 -mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-zinc-100 disabled:opacity-40"
                style={{ color: "#52525b" }}
              >
                <X size={20} />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-5 pb-2">
              {/* Sekarang -> Jadi */}
              <div className="rounded-2xl p-4" style={{ background: "#fafaf9", border: "1px solid #ececec" }}>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wide" style={{ color: "#a1a1aa" }}>
                      Sekarang
                    </p>
                    <p className="text-[28px] font-extrabold leading-none tabular-nums" style={{ color: "#18181b" }}>
                      {current}
                      <span className="ml-1 text-[13px] font-semibold" style={{ color: "#71717a" }}>
                        pcs
                      </span>
                    </p>
                  </div>
                  <ArrowRight size={22} aria-hidden style={{ color: "#d4d4d8" }} />
                  <div className="text-right">
                    <p className="text-[11px] font-bold uppercase tracking-wide" style={{ color: "#a1a1aa" }}>
                      Jadi
                    </p>
                    <p
                      className="text-[28px] font-extrabold leading-none tabular-nums transition-colors"
                      style={{ color: afterTone }}
                      aria-live="polite"
                    >
                      {tooMuch ? "—" : after}
                      <span className="ml-1 text-[13px] font-semibold" style={{ color: "#71717a" }}>
                        pcs
                      </span>
                    </p>
                  </div>
                </div>
                <p className="mt-3 text-[12px] leading-snug" style={{ color: "#71717a" }}>
                  Barang ini hanya dijual oleh <b style={{ color: "#3f3f46" }}>{seriesName}</b>, di luar stok bersama dengan series lain.
                </p>
              </div>

              {/* Tambah / Kurangi */}
              <div>
                <div className="grid grid-cols-2 gap-1 rounded-2xl p-1" style={{ background: "#f4f4f5" }} role="group" aria-label="Jenis perubahan">
                  {(
                    [
                      ["add", "Tambah", Plus],
                      ["sub", "Kurangi", Minus],
                    ] as const
                  ).map(([key, label, Icon]) => {
                    const on = mode === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={on}
                        onClick={() => {
                          setMode(key);
                          setError("");
                        }}
                        className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl text-[14px] font-bold transition-all"
                        style={{
                          background: on ? "#fff" : "transparent",
                          color: on ? "#18181b" : "#71717a",
                          boxShadow: on ? "0 1px 3px rgba(0,0,0,.12)" : "none",
                        }}
                      >
                        <Icon size={16} aria-hidden /> {label}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-4 flex items-center justify-between gap-3">
                  <label htmlFor="ssm-qty" className="text-[13px] font-bold" style={{ color: "#3f3f46" }}>
                    Jumlah
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => step(-1)}
                      disabled={qty <= 1}
                      aria-label="Kurangi jumlah"
                      className="flex h-11 w-11 items-center justify-center rounded-full border transition-colors hover:bg-zinc-50 disabled:opacity-35"
                      style={{ borderColor: "#d4d4d8", color: "#18181b" }}
                    >
                      <Minus size={18} />
                    </button>
                    <input
                      id="ssm-qty"
                      ref={qtyRef}
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={qtyText}
                      onChange={(e) => {
                        setQtyText(e.target.value.replace(/\D/g, "").slice(0, 4));
                        setError("");
                      }}
                      onFocus={(e) => e.currentTarget.select()}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          reasonRef.current?.focus();
                        }
                      }}
                      aria-label="Jumlah pcs"
                      className="h-11 w-20 rounded-xl border text-center text-[20px] font-extrabold tabular-nums outline-none focus:ring-2"
                      style={{ borderColor: "#d4d4d8", color: "#18181b", ["--tw-ring-color" as string]: "#fbbf24" }}
                    />
                    <button
                      type="button"
                      onClick={() => step(1)}
                      disabled={qty >= MAX_QTY}
                      aria-label="Tambah jumlah"
                      className="flex h-11 w-11 items-center justify-center rounded-full border transition-colors hover:bg-zinc-50 disabled:opacity-35"
                      style={{ borderColor: "#d4d4d8", color: "#18181b" }}
                    >
                      <Plus size={18} />
                    </button>
                  </div>
                </div>
                {tooMuch ? (
                  <p className="mt-2 text-right text-[12px] font-semibold" style={{ color: "#dc2626" }}>
                    Stok khusus sekarang hanya {current} pcs, tidak bisa dikurangi {qty}.
                  </p>
                ) : null}
              </div>

              {/* Alasan */}
              <div>
                <label htmlFor="ssm-reason" className="text-[13px] font-bold" style={{ color: "#3f3f46" }}>
                  Alasan <span style={{ color: "#dc2626" }}>*</span>
                </label>
                <div className="mt-2 flex flex-wrap gap-2">
                  {QUICK_REASONS.map((r) => {
                    const on = r === "Lainnya" ? false : reason === r;
                    return (
                      <button
                        key={r}
                        type="button"
                        aria-pressed={on}
                        onClick={() => {
                          setError("");
                          if (r === "Lainnya") {
                            setReason("");
                            reasonRef.current?.focus();
                          } else {
                            setReason(r);
                          }
                        }}
                        className="min-h-[36px] rounded-full border px-3.5 text-[13px] font-semibold transition-colors"
                        style={{
                          borderColor: on ? "#18181b" : "#d4d4d8",
                          background: on ? "#18181b" : "#fff",
                          color: on ? "#fff" : "#3f3f46",
                        }}
                      >
                        {r}
                      </button>
                    );
                  })}
                </div>
                <input
                  id="ssm-reason"
                  ref={reasonRef}
                  type="text"
                  value={reason}
                  maxLength={120}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setError("");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void save();
                    }
                  }}
                  placeholder="Pilih di atas atau tulis alasan sendiri"
                  className="mt-3 h-12 w-full rounded-xl border px-3.5 text-[15px] outline-none focus:ring-2"
                  style={{ borderColor: "#d4d4d8", color: "#18181b", ["--tw-ring-color" as string]: "#fbbf24" }}
                />
              </div>

              {error ? (
                <p
                  role="alert"
                  className="rounded-xl px-3.5 py-2.5 text-[13px] font-semibold"
                  style={{ background: "#fef2f2", color: "#b91c1c", border: "1px solid #fecaca" }}
                >
                  {error}
                </p>
              ) : null}

              <p className="flex items-start gap-2 text-[12px] leading-snug" style={{ color: "#71717a" }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="mt-[1px] shrink-0" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 11v5M12 8h.01" />
                </svg>
                Tersimpan langsung dan tercatat di riwayat stok, tanpa menekan &ldquo;Simpan Perubahan&rdquo; di halaman produk.
              </p>
            </div>

            {/* Aksi */}
            <div
              className="flex gap-3 px-5 pt-3"
              style={{ borderTop: "1px solid #f4f4f5", paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }}
            >
              <button
                type="button"
                onClick={close}
                disabled={busy}
                className="min-h-[48px] flex-1 rounded-2xl border text-[15px] font-bold transition-colors hover:bg-zinc-50 disabled:opacity-50"
                style={{ borderColor: "#d4d4d8", color: "#3f3f46" }}
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void save()}
                disabled={!canSave}
                className="flex min-h-[48px] flex-[1.6] items-center justify-center gap-2 rounded-2xl text-[15px] font-bold text-white transition-all active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40"
                style={{ background: "#18181b" }}
              >
                {busy ? (
                  <>
                    <Loader2 size={17} className="animate-spin" aria-hidden /> Menyimpan…
                  </>
                ) : (
                  "Simpan stok khusus"
                )}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
