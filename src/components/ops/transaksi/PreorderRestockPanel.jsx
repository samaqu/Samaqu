"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, Minus, PackagePlus, Plus, Printer, X } from "lucide-react";
import { base44 } from "@/lib/ops-api";
import { useToast } from "@/components/ops/ui/use-toast";
import { afterArrival, clampQty, defaultIncoming, restockRows, stockInItems } from "@/lib/preorder-restock";

const STEPS = ["Barang datang", "Cek hasilnya", "Cetak resi"];

function uid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `req-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

const todayIso = () => new Date().toLocaleDateString("en-CA");
const label = (row) => [row.series.join(", "), row.color === "default" ? "" : row.color].filter(Boolean).join(" · ");

/**
 * Panel bertahap di menu Pre-Order: isi barang datang → cek hasilnya → cetak resi, tanpa pindah halaman.
 * Memakai API yang SUDAH ada: `/api/ops/stock-in` (atomik + idempoten lewat request_id) dan aksi `ready_all`
 * di `/api/ops/preorder`. Tidak ada aturan stok baru di sini.
 */
export default function PreorderRestockPanel({ open, onClose, demand, orders, onOpenOrder }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [step, setStep] = useState(1);
  const [shown, setShown] = useState(false);
  const [incoming, setIncoming] = useState({});
  const [showAll, setShowAll] = useState(false);
  const [autoReady, setAutoReady] = useState(true);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [opened, setOpened] = useState(() => new Set());
  const requestIdRef = useRef(null);
  const namesRef = useRef(new Map());
  const wasOpen = useRef(false);

  const rows = useMemo(() => restockRows(demand || []), [demand]);

  // Dibuka: semua isian mulai dari 0 (admin mengisi barang yang BENAR-BENAR datang; tombol "Isi sesuai kekurangan"
  // tersedia kalau mau). Hanya sekali per pembukaan, supaya data yang disegarkan sesudah simpan tidak menimpa isian admin.
  useEffect(() => {
    if (open && !wasOpen.current) {
      setStep(1);
      setIncoming({});
      setShowAll(false);
      setAutoReady(true);
      setNotes("");
      setError("");
      setResult(null);
      setOpened(new Set());
      requestIdRef.current = null;
      wasOpen.current = true;
    }
    if (!open) wasOpen.current = false;
  }, [open, rows]);

  // Geser masuk: satu frame sesudah dipasang supaya transisinya terlihat.
  useEffect(() => {
    if (!open) {
      setShown(false);
      return undefined;
    }
    const id = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(id);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, saving, onClose]);

  const shortRows = rows.filter((row) => row.short > 0);
  const visible = showAll ? rows : shortRows;
  const filled = rows.filter((row) => clampQty(incoming[row.pool]) > 0);
  const totalPcs = filled.reduce((n, row) => n + clampQty(incoming[row.pool]), 0);
  const stillShortTotal = rows.reduce((n, row) => n + afterArrival(row, incoming[row.pool]).stillShort, 0);

  const setQty = (pool, value) => setIncoming((prev) => ({ ...prev, [pool]: clampQty(value) }));
  const fillShort = () => setIncoming(defaultIncoming(rows));
  const clearAll = () => setIncoming({});

  async function save() {
    if (saving) return;
    const items = stockInItems(rows, incoming);
    if (items.length === 0) {
      setError("Isi jumlah barang yang datang minimal 1.");
      return;
    }
    setSaving(true);
    setError("");
    // Nama customer diambil SEBELUM data disegarkan, untuk daftar resi di langkah 3.
    namesRef.current = new Map((orders || []).map((order) => [order.order_number, order.customer_name]));
    const requestId = requestIdRef.current || (requestIdRef.current = uid());
    try {
      const saved = await base44.entities.StockIn.createBatch({
        date: todayIso(),
        notes: notes.trim() || "Barang datang untuk pre-order",
        request_id: requestId,
        items,
      });
      requestIdRef.current = null;
      let ready = null;
      let readyError = "";
      if (autoReady) {
        try {
          ready = await base44.entities.Preorder.readyAll();
        } catch (e) {
          readyError = e instanceof Error ? e.message : "Gagal menandai ready.";
        }
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["transaksi"] }),
        queryClient.invalidateQueries({ queryKey: ["products"] }),
        queryClient.invalidateQueries({ queryKey: ["productVariants"] }),
        queryClient.invalidateQueries({ queryKey: ["stockIns"] }),
      ]);
      setResult({
        already: !!saved?.already,
        lines: items.length,
        pcs: totalPcs,
        autoReady,
        readied: ready?.readied || [],
        failed: ready?.failed || [],
        skipped: ready?.skipped || [],
        readyError,
      });
      setStep(3);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menyimpan barang masuk. Coba lagi.");
      toast({ title: "Gagal menyimpan", description: "Stok tidak berubah. Coba lagi.", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  const openOrder = (orderNumber) => {
    setOpened((prev) => new Set(prev).add(orderNumber));
    onOpenOrder(orderNumber);
  };

  if (typeof document === "undefined" || !open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[9500]" role="dialog" aria-modal="true" aria-label="Barang datang untuk pre-order" data-testid="po-restock">
      <button
        type="button"
        aria-label="Tutup"
        tabIndex={-1}
        onClick={() => !saving && onClose()}
        className={`absolute inset-0 bg-slate-900/45 backdrop-blur-[2px] transition-opacity duration-300 motion-reduce:transition-none ${shown ? "opacity-100" : "opacity-0"}`}
      />
      <aside
        className={`absolute inset-x-0 bottom-0 flex max-h-[92dvh] flex-col overflow-hidden rounded-t-3xl bg-white text-slate-900 shadow-2xl transition-transform duration-300 ease-out motion-reduce:transition-none sm:inset-y-0 sm:left-auto sm:right-0 sm:max-h-none sm:w-[540px] sm:rounded-l-3xl sm:rounded-tr-none dark:bg-[#1a1d28] dark:text-white ${
          shown ? "translate-y-0 sm:translate-x-0" : "translate-y-full sm:translate-x-full sm:translate-y-0"
        }`}
      >
        {/* Kepala + langkah */}
        <header className="border-b border-slate-200 px-5 pb-4 pt-5 dark:border-slate-800">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-lg font-black">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-amber-100 text-amber-700"><PackagePlus size={18} /></span>
                Barang datang
              </h2>
              <p className="mt-1 text-xs text-slate-500">Isi stok, tandai pre-order ready, lalu cetak resi. Semuanya di sini.</p>
            </div>
            <button type="button" onClick={onClose} disabled={saving} aria-label="Tutup panel" className="rounded-full p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 dark:hover:bg-slate-800">
              <X size={18} />
            </button>
          </div>
          <ol className="mt-4 flex items-center gap-2" aria-label="Langkah">
            {STEPS.map((name, index) => {
              const n = index + 1;
              const done = step > n;
              const active = step === n;
              return (
                <li key={name} className="flex min-w-0 flex-1 items-center gap-2" aria-current={active ? "step" : undefined}>
                  <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-black transition-colors duration-300 ${done ? "bg-emerald-500 text-white" : active ? "bg-amber-500 text-white" : "bg-slate-100 text-slate-400 dark:bg-slate-800"}`}>
                    {done ? <Check size={13} strokeWidth={3} /> : n}
                  </span>
                  <span className={`truncate text-xs font-bold ${active ? "text-slate-900 dark:text-white" : "text-slate-400"}`}>{name}</span>
                  {n < STEPS.length ? <span className={`h-0.5 flex-1 rounded transition-colors duration-300 ${done ? "bg-emerald-400" : "bg-slate-200 dark:bg-slate-700"}`} /> : null}
                </li>
              );
            })}
          </ol>
        </header>

        {/* Isi */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {step === 1 ? (
            <section data-testid="po-restock-step1">
              {rows.length === 0 ? (
                <p className="rounded-2xl bg-slate-50 p-6 text-center text-sm text-slate-500 dark:bg-slate-900">Tidak ada pre-order yang menunggu barang.</p>
              ) : (
                <>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-bold">
                      {shortRows.length > 0 ? `${shortRows.length} barang kurang stok` : "Semua barang sudah cukup"}
                    </p>
                    <div className="flex gap-2 text-xs font-bold">
                      <button type="button" onClick={fillShort} className="rounded-full bg-amber-50 px-3 py-1.5 text-amber-700 transition hover:bg-amber-100">Isi sesuai kekurangan</button>
                      <button type="button" onClick={clearAll} className="rounded-full px-3 py-1.5 text-slate-500 transition hover:bg-slate-100 dark:hover:bg-slate-800">Kosongkan</button>
                    </div>
                  </div>
                  <ul className="space-y-2">
                    {visible.map((row) => {
                      const { qty, stockAfter, stillShort } = afterArrival(row, incoming[row.pool]);
                      const covered = row.short > 0 && stillShort === 0;
                      return (
                        <li key={row.pool} data-testid="po-restock-row" className={`flex items-stretch gap-3 rounded-2xl border px-3 py-3 transition-colors duration-300 ${covered ? "border-emerald-200 bg-emerald-50/70 dark:border-emerald-900 dark:bg-emerald-950/30" : row.short > 0 ? "border-red-200 bg-red-50/60 dark:border-red-900 dark:bg-red-950/20" : "border-slate-200 dark:border-slate-800"}`}>
                          <div data-testid="po-restock-size" className="flex w-16 shrink-0 flex-col items-center justify-center rounded-2xl bg-slate-900 text-white shadow-sm dark:bg-amber-500 dark:text-slate-900">
                            <span className="text-[9px] font-bold uppercase tracking-[0.18em] opacity-60">Ukuran</span>
                            <span className="text-2xl font-black leading-tight">{row.size}</span>
                          </div>
                          <div className="min-w-0 flex-1">
                          <div className="min-w-0">
                            <b className="block truncate text-sm">{row.name}</b>
                            <span className="block truncate text-[11px] text-slate-500">{label(row)}</span>
                          </div>
                          <div className="mt-2 flex items-end justify-between gap-3">
                            <p className="text-[11px] leading-5 text-slate-500">
                              Butuh <b className="text-slate-800 dark:text-slate-200">{row.need}</b> · Stok <b className="text-slate-800 dark:text-slate-200">{row.stock}</b>
                              <br />
                              {row.short > 0 ? <span className="font-bold text-red-600">Kurang {row.short}</span> : <span className="font-bold text-emerald-600">Sudah cukup</span>}
                              {qty > 0 ? <span className="text-slate-400"> → stok jadi {stockAfter}</span> : null}
                            </p>
                            <div className="flex items-center gap-1" role="group" aria-label={`Jumlah ${row.name} ${row.size} yang datang`}>
                              <button type="button" onClick={() => setQty(row.pool, qty - 1)} disabled={qty <= 0} aria-label="Kurangi" className="grid h-9 w-9 place-items-center rounded-full bg-white shadow-sm transition active:scale-90 disabled:opacity-30 dark:bg-slate-800"><Minus size={15} /></button>
                              <input
                                inputMode="numeric"
                                value={qty}
                                onChange={(event) => setQty(row.pool, event.target.value.replace(/\D/g, ""))}
                                onFocus={(event) => event.target.select()}
                                aria-label="Jumlah datang"
                                className="h-9 w-14 rounded-xl border border-slate-200 bg-white text-center text-base font-black tabular-nums outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-200 dark:border-slate-700 dark:bg-slate-900"
                              />
                              <button type="button" onClick={() => setQty(row.pool, qty + 1)} aria-label="Tambah" className="grid h-9 w-9 place-items-center rounded-full bg-amber-500 text-white shadow-sm transition active:scale-90"><Plus size={15} /></button>
                            </div>
                          </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  {rows.length > shortRows.length ? (
                    <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-3 w-full rounded-xl py-2 text-xs font-bold text-slate-500 transition hover:bg-slate-50 dark:hover:bg-slate-800">
                      {showAll ? "Sembunyikan yang sudah cukup" : `Tampilkan yang sudah cukup (${rows.length - shortRows.length})`}
                    </button>
                  ) : null}
                </>
              )}
            </section>
          ) : null}

          {step === 2 ? (
            <section data-testid="po-restock-step2" className="space-y-3">
              <p className="text-sm font-bold">Cek dulu sebelum disimpan</p>
              <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {filled.map((row) => {
                  const { qty, stockAfter, stillShort } = afterArrival(row, incoming[row.pool]);
                  return (
                    <li key={row.pool} className="flex items-center justify-between gap-3 px-4 py-3">
                      <span className="min-w-0">
                        <b className="block truncate text-sm"><span className="mr-2 inline-grid min-w-8 place-items-center rounded-lg bg-slate-900 px-1.5 py-0.5 text-xs font-black text-white dark:bg-amber-500 dark:text-slate-900">{row.size}</span>{row.name}</b>
                        <span className="block truncate text-[11px] text-slate-500">{label(row)}</span>
                      </span>
                      <span className="shrink-0 text-right text-xs">
                        <b className="block text-sm tabular-nums">+{qty} <span className="font-semibold text-slate-400">pcs</span></b>
                        <span className="text-slate-500">stok {row.stock} → {stockAfter}</span>
                        <span className={`ml-1 font-bold ${stillShort ? "text-red-600" : "text-emerald-600"}`}>{stillShort ? `masih kurang ${stillShort}` : "cukup"}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
              <div className="rounded-2xl bg-slate-50 px-4 py-3 text-xs text-slate-600 dark:bg-slate-900 dark:text-slate-300">
                Total <b className="text-slate-900 dark:text-white">{totalPcs} pcs</b> masuk ke stok hari ini.
                {stillShortTotal > 0 ? <> Setelah ini masih ada kekurangan <b className="text-red-600">{stillShortTotal} pcs</b>.</> : <> Semua kebutuhan pre-order tertutup.</>}
              </div>
              <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm dark:border-amber-900 dark:bg-amber-950/20">
                <input type="checkbox" checked={autoReady} onChange={(event) => setAutoReady(event.target.checked)} className="mt-0.5 h-4 w-4 accent-amber-500" />
                <span>
                  <b className="block">Langsung tandai ready</b>
                  <span className="text-xs text-slate-600 dark:text-slate-300">Pre-order yang stoknya cukup otomatis diproses, urut siapa transfer duluan. Yang belum cukup tetap menunggu.</span>
                </span>
              </label>
              <label className="block text-xs font-bold text-slate-500">
                Catatan (boleh kosong)
                <input value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={120} placeholder="Contoh: kiriman konveksi tanggal 19" className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-900 outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-200 dark:border-slate-700 dark:bg-slate-900 dark:text-white" />
              </label>
            </section>
          ) : null}

          {step === 3 && result ? (
            <section data-testid="po-restock-step3" className="space-y-4">
              <div className="flex items-center gap-3 rounded-2xl bg-emerald-50 px-4 py-3 dark:bg-emerald-950/30">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-emerald-500 text-white"><Check size={20} strokeWidth={3} /></span>
                <p className="text-sm">
                  <b className="block text-emerald-800 dark:text-emerald-300">{result.already ? "Barang masuk ini sudah tercatat" : `${result.pcs} pcs masuk ke stok`}</b>
                  <span className="text-xs text-emerald-700/80 dark:text-emerald-400/80">
                    {result.autoReady
                      ? result.readyError
                        ? "Stok sudah masuk, tapi pre-order belum ditandai ready."
                        : `${result.readied.length} pre-order ditandai ready${result.skipped.length ? ` · ${result.skipped.length} masih menunggu` : ""}`
                      : "Pre-order belum ditandai ready (pilihan lu tadi)."}
                  </span>
                </p>
              </div>

              {result.readyError ? (
                <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:bg-red-950/30">{result.readyError} Tutup panel lalu klik "Proses semua yang stoknya cukup".</p>
              ) : null}

              {result.failed.length > 0 ? (
                <ul className="space-y-1 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/30">
                  {result.failed.map((f) => <li key={f.order_number}><b>{f.order_number}</b>: {f.message}</li>)}
                </ul>
              ) : null}

              {result.readied.length > 0 ? (
                <>
                  <p className="text-sm font-bold">Siap dicetak resinya</p>
                  <ul className="space-y-2">
                    {result.readied.map((orderNumber) => {
                      const done = opened.has(orderNumber);
                      return (
                        <li key={orderNumber} data-testid="po-restock-ready" className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 px-4 py-3 dark:border-slate-800">
                          <span className="min-w-0">
                            <b className="block truncate text-sm">{namesRef.current.get(orderNumber) || orderNumber}</b>
                            <span className="block truncate text-[11px] text-slate-500">{orderNumber}</span>
                          </span>
                          <button type="button" onClick={() => openOrder(orderNumber)} className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-4 py-2 text-xs font-black transition active:scale-95 ${done ? "bg-slate-100 text-slate-500 dark:bg-slate-800" : "bg-amber-500 text-white shadow-sm hover:bg-amber-600"}`}>
                            <Printer size={14} /> {done ? "Buka lagi" : "Cetak resi"}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="text-[11px] leading-5 text-slate-500">Tombol membuka detail pesanan, tempat resi J&amp;T dibuat. Pesanan yang masih menunggu pelunasan DP harus dicatat lunas dulu.</p>
                </>
              ) : result.autoReady && !result.readyError ? (
                <p className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-600 dark:bg-slate-900 dark:text-slate-300">Belum ada pre-order yang stoknya cukup. Stok sudah tersimpan, jadi sisanya tinggal menunggu barang berikutnya.</p>
              ) : null}
            </section>
          ) : null}

          {error ? <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:bg-red-950/30">{error}</p> : null}
        </div>

        {/* Tombol aksi: satu utama per langkah, dekat jempol di HP */}
        <footer className="flex items-center gap-2 border-t border-slate-200 bg-white px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] dark:border-slate-800 dark:bg-[#1a1d28]">
          {step === 1 ? (
            <>
              <span className="mr-auto text-xs text-slate-500"><b className="text-base tabular-nums text-slate-900 dark:text-white">{totalPcs}</b> pcs datang</span>
              <button type="button" disabled={totalPcs === 0} onClick={() => { setError(""); setStep(2); }} className="inline-flex items-center gap-2 rounded-full bg-amber-500 px-6 py-3 text-sm font-black text-white shadow transition hover:bg-amber-600 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40">
                Lanjut cek <ArrowRight size={16} />
              </button>
            </>
          ) : null}
          {step === 2 ? (
            <>
              <button type="button" disabled={saving} onClick={() => setStep(1)} className="rounded-full px-4 py-3 text-sm font-bold text-slate-500 transition hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-slate-800">Kembali</button>
              <button type="button" disabled={saving || totalPcs === 0} onClick={save} data-testid="po-restock-save" className="ml-auto inline-flex items-center gap-2 rounded-full bg-amber-500 px-6 py-3 text-sm font-black text-white shadow transition hover:bg-amber-600 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50">
                {saving ? "Menyimpan..." : autoReady ? "Simpan & proses pre-order" : "Simpan barang masuk"}
              </button>
            </>
          ) : null}
          {step === 3 ? (
            <button type="button" onClick={onClose} className="ml-auto rounded-full bg-slate-900 px-6 py-3 text-sm font-black text-white transition hover:bg-slate-700 active:scale-95 dark:bg-white dark:text-slate-900">Selesai</button>
          ) : null}
        </footer>
      </aside>
    </div>,
    document.body,
  );
}
