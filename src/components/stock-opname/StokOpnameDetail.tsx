"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import {
  OPNAME_REASONS,
  OPNAME_SIZES,
  OPNAME_STATUS,
  isOptionalLine,
  displayColor,
  formatRupiah,
  reasonLabel,
  type OpnameStatus,
} from "@/lib/stock-opname";

/**
 * Halaman hitung Stok Opname.
 *
 * Satu baris = satu produk × warna; tiap sel ukuran menampilkan angka stok sistem kecil
 * di atas dan kotak hitungan fisik di bawahnya (pola tabel Laporan Stok). Baris stok
 * sharing hanya info dan dikunci — hitung di baris induknya.
 */

type Line = {
  id: string;
  product_id: string;
  product_name: string;
  sku: string | null;
  category: string | null;
  jenis_kain: string | null;
  series: string | null;
  color: string;
  size: string;
  system_stock: number;
  counted_stock: number | null;
  reason: string | null;
  reason_note: string | null;
  price: number;
  is_derived: boolean;
  base_product_id: string | null;
  base_product_name: string | null;
  applied?: boolean;
  /** Baris hitung stok khusus series (ada di baris turunan). */
  is_series?: boolean;
  /** Stok bersama milik induk (hanya untuk ditampilkan di kotak stok khusus). */
  shared_stock?: number | null;
};

type Session = {
  id: string;
  code: string;
  status: OpnameStatus;
  created_at: string;
  notes: string | null;
  reject_reason: string | null;
  created_by_name: string | null;
  reviewed_by_name: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
};

type LiveRow = { product_id: string; color: string; size: string; stock: number };

/** Satu baris riwayat penyesuaian yang sudah diterapkan (dari `stock_movements`). */
type AppliedMovement = {
  id: string;
  product_id: string;
  color: string | null;
  size: string | null;
  qty: number;
  direction: "in" | "out";
  before_stock: number | null;
  after_stock: number | null;
  actor_name: string | null;
  notes: string | null;
  created_at: string;
};

/** Baris yang ditahan saat approve karena stok akhirnya bakal negatif. */
type BlockedRow = {
  product_name?: string;
  color?: string;
  size?: string;
  system_stock?: number;
  counted_stock?: number;
  current_stock?: number;
  final_stock?: number;
};

const sizeRank = (size: string) => {
  const i = (OPNAME_SIZES as readonly string[]).indexOf(size.toUpperCase());
  return i < 0 ? OPNAME_SIZES.length : i;
};

function statusPill(status: OpnameStatus) {
  const tone = OPNAME_STATUS[status]?.tone || "draft";
  const style: Record<string, string> = {
    draft: "bg-gray-100 text-gray-600",
    ok: "bg-emerald-100 text-emerald-800",
  };
  return (
    <span className={`inline-flex px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap ${style[tone]}`}>
      {OPNAME_STATUS[status]?.label || status}
    </span>
  );
}

type ProductRow = {
  key: string;
  product_id: string;
  product_name: string;
  sku: string;
  category: string;
  jenis_kain: string;
  series: string;
  color: string;
  is_derived: boolean;
  base_product_name: string;
  cells: Record<string, Line>;
};

export default function StokOpnameDetail({
  sessionId,
  basePath,
}: {
  sessionId: string;
  basePath: string;
}) {
  const [session, setSession] = useState<Session | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [live, setLive] = useState<LiveRow[]>([]);
  const [movements, setMovements] = useState<AppliedMovement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const [counts, setCounts] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});

  const [search, setSearch] = useState("");
  const [kategori, setKategori] = useState("all");
  const [kain, setKain] = useState("all");
  const [series, setSeries] = useState("all");
  const [tab, setTab] = useState<"semua" | "belum" | "sesuai" | "selisih">("semua");
  /** Kartu "ikut stok" yang dibuka untuk mengisi stok khusus. */
  const [opened, setOpened] = useState<Record<string, boolean>>({});

  const [confirmOpen, setConfirmOpen] = useState(false);
  /** Baris yang membuat approve ditahan (stok akhirnya bakal negatif). */
  const [blockedRows, setBlockedRows] = useState<BlockedRow[]>([]);
  /** Wadah daftar kartu, dipakai Enter / panah untuk pindah ke kotak berikutnya. */
  const listRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: { session: auth } } = await supabase.auth.getSession();
      const res = await fetch(`/api/ops/stock-opname?id=${encodeURIComponent(sessionId)}`, {
        headers: auth?.access_token ? { Authorization: `Bearer ${auth.access_token}` } : undefined,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Gagal memuat sesi.");
      setSession(json.session);
      setLines(json.lines || []);
      setLive(json.live || []);
      setMovements(json.movements || []);
      const nextCounts: Record<string, string> = {};
      const nextReasons: Record<string, string> = {};
      const nextNotes: Record<string, string> = {};
      for (const line of json.lines || []) {
        if (line.counted_stock !== null && line.counted_stock !== undefined) {
          nextCounts[line.id] = String(line.counted_stock);
        }
        if (line.reason) nextReasons[line.id] = line.reason;
        if (line.reason_note) nextNotes[line.id] = line.reason_note;
      }
      setCounts(nextCounts);
      setReasons(nextReasons);
      setNotes(nextNotes);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat sesi.");
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    load();
  }, [load]);

  const readOnly = session ? session.status !== "draft" : true;

  // ── Baris tabel: satu produk × warna ──────────────────────────────────────
  const rows = useMemo<ProductRow[]>(() => {
    const map = new Map<string, ProductRow>();
    for (const line of lines) {
      const key = `${line.product_id}|${line.color}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          product_id: line.product_id,
          product_name: line.product_name,
          sku: line.sku || "",
          category: line.category || "",
          jenis_kain: line.jenis_kain || "",
          series: line.series || "",
          color: line.color,
          // Baris stok khusus ada di produk turunan, jadi baris tetap dianggap turunan (label "ikut stok ...");
          // yang bisa diisi diatur per sel (is_derived sel).
          is_derived: line.is_derived || Boolean(line.is_series),
          base_product_name: line.base_product_name || "",
          cells: {},
        });
      }
      const row = map.get(key) as ProductRow;
      if (!row.sku && line.sku) row.sku = line.sku;
      row.cells[line.size.toUpperCase()] = line;
    }
    return Array.from(map.values());
  }, [lines]);

  const options = useMemo(() => {
    const pick = (getter: (r: ProductRow) => string) =>
      Array.from(new Set(rows.map(getter).filter(Boolean))).sort((a, b) => a.localeCompare(b, "id"));
    return { kategori: pick((r) => r.category), kain: pick((r) => r.jenis_kain), series: pick((r) => r.series) };
  }, [rows]);

  const countedValue = (line: Line): number | null => {
    const raw = counts[line.id];
    if (raw === undefined || raw === "") return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
  };

  /* ── Simpan otomatis ────────────────────────────────────────────────────
     Dulu hitungan hanya tersimpan saat tombol "Simpan draft" diklik. Kalau halaman
     di-refresh atau ditinggal sebelum itu, semua isian hilang tanpa peringatan.
     Sekarang setiap perubahan dikirim ke server dengan jeda singkat (debounce),
     jadi refresh tidak menghapus apa pun. `saveDraft` manual tetap ada. */
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "menyimpan" | "tersimpan" | "gagal">("idle");
  /** Isian yang belum terkirim ke server. */
  const pending = useRef<Record<string, { counted_stock: number | null; reason: string | null; reason_note: string | null }>>({});
  const savingRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  const flushPending = useCallback(async () => {
    if (savingRef.current) return;
    const changes = pending.current;
    if (Object.keys(changes).length === 0) return;
    pending.current = {};
    savingRef.current = true;
    setSaveState("menyimpan");
    try {
      const { data: { session: auth } } = await supabase.auth.getSession();
      const res = await fetch("/api/ops/stock-opname", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(auth?.access_token ? { Authorization: `Bearer ${auth.access_token}` } : {}),
        },
        body: JSON.stringify({
          id: sessionId,
          action: "save",
          // `patch` = hanya baris yang berubah, bukan seluruh 571 baris tiap ketikan.
          patch: Object.entries(changes).map(([lineId, v]) => ({ id: lineId, ...v })),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Gagal menyimpan.");
      setSaveState("tersimpan");
      setSavedAt(new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }));
    } catch {
      // Kembalikan ke antrean supaya percobaan berikutnya tidak menghilangkan isian.
      for (const [lineId, v] of Object.entries(changes)) {
        if (!pending.current[lineId]) pending.current[lineId] = v;
      }
      setSaveState("gagal");
    } finally {
      savingRef.current = false;
    }
  }, [sessionId]);

  /** Catat satu baris sebagai berubah, lalu jadwalkan pengiriman. */
  const queueSave = useCallback(
    (lineId: string, patch: Partial<{ counted_stock: number | null; reason: string | null; reason_note: string | null }>) => {
      const current = pending.current[lineId] || { counted_stock: null, reason: null, reason_note: null };
      pending.current[lineId] = { ...current, ...patch };
      setSaveState("idle");
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        void flushPending();
      }, 700);
    },
    [flushPending],
  );

  // Kirim sisa isian saat halaman ditinggal (refresh / pindah halaman).
  useEffect(() => {
    const onHide = () => {
      if (Object.keys(pending.current).length === 0) return;
      void flushPending();
    };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onHide);
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [flushPending]);

  // Peringatan kalau masih ada isian belum terkirim.
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (Object.keys(pending.current).length === 0) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  const lineStateOf = (line: Line) => {
    if (line.is_derived) return "info";
    const value = countedValue(line);
    if (value === null) return "belum";
    const diff = value - Number(line.system_stock);
    if (diff === 0) return "cocok";
    return diff < 0 ? "kurang" : "lebih";
  };

  const diffOf = (line: Line): number | null => {
    const value = countedValue(line);
    if (value === null) return null;
    return value - Number(line.system_stock);
  };

  // ── Ringkasan progress & nilai ───────────────────────────────────────────
  const summary = useMemo(() => {
    const countable = lines.filter((l) => !l.is_derived && (!isOptionalLine(l) || countedValue(l) !== null));
    let dihitung = 0;
    let selisih = 0;
    let nilai = 0;
    let kurang = 0;
    let lebih = 0;
    for (const line of countable) {
      const value = countedValue(line);
      if (value === null) continue;
      dihitung += 1;
      const diff = value - Number(line.system_stock);
      if (diff !== 0) {
        selisih += 1;
        nilai += diff * (Number(line.price) || 0);
        if (diff < 0) kurang += Math.abs(diff);
        else lebih += diff;
      }
    }
    return { total: countable.length, dihitung, selisih, nilai, kurang, lebih };
  }, [lines, counts]);

  const progress = summary.total > 0 ? Math.round((summary.dihitung / summary.total) * 100) : 0;

  const movementCount = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of live) map.set(`${row.product_id}|${String(row.color || "default").toLowerCase()}|${row.size}`, Number(row.stock) || 0);
    let count = 0;
    for (const line of lines) {
      if (line.is_derived) continue;
      const current = map.get(`${line.product_id}|${String(line.color).toLowerCase()}|${line.size}`);
      if (current !== undefined && current !== Number(line.system_stock)) count += 1;
    }
    return count;
  }, [lines, live]);

  /**
   * Baris yang stok terkini-nya sudah berbeda dari snapshot (ada transaksi selama proses
   * hitung). Ditampilkan di layar approval beserta stok akhir setelah penyesuaian:
   * akhir = terkini + (fisik − snapshot).
   */
  const movementRows = useMemo(() => {
    if (session?.status !== "draft") return [];
    const map = new Map<string, number>();
    for (const row of live) {
      map.set(`${row.product_id}|${String(row.color || "default").toLowerCase()}|${row.size}`, Number(row.stock) || 0);
    }
    const out: {
      key: string;
      name: string;
      color: string;
      size: string;
      snapshot: number;
      current: number;
      final: number;
    }[] = [];
    for (const line of lines) {
      if (line.is_derived) continue;
      if (line.counted_stock === null || line.counted_stock === undefined) continue;
      const current = map.get(`${line.product_id}|${String(line.color).toLowerCase()}|${line.size}`);
      if (current === undefined || current === Number(line.system_stock)) continue;
      out.push({
        key: line.id,
        name: line.product_name,
        color: line.color,
        size: line.size,
        snapshot: Number(line.system_stock),
        current,
        final: current + (Number(line.counted_stock) - Number(line.system_stock)),
      });
    }
    return out;
  }, [lines, live, session]);

  // ── Filter ───────────────────────────────────────────────────────────────
  const rowStatus = (row: ProductRow) => {
    const cells = Object.values(row.cells).filter((c) => !c.is_derived);
    const wajib = cells.filter((c) => !isOptionalLine(c));
    const selisih = cells.some((c) => (diffOf(c) ?? 0) !== 0);
    const belum = wajib.some((c) => countedValue(c) === null);
    const sesuai = !selisih && !belum && cells.some((c) => countedValue(c) !== null);
    return { belum, selisih, sesuai };
  };

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (kategori !== "all" && row.category !== kategori) return false;
      if (kain !== "all" && row.jenis_kain !== kain) return false;
      if (series !== "all" && row.series !== series) return false;
      if (!q) return true;
      return `${row.product_name} ${row.jenis_kain} ${row.series} ${row.sku} ${row.color}`.toLowerCase().includes(q);
    });
  }, [rows, search, kategori, kain, series]);

  const tabCounts = { semua: filteredRows.length, belum: 0, sesuai: 0, selisih: 0 };
  for (const row of filteredRows) {
    const s = rowStatus(row);
    if (s.belum) tabCounts.belum += 1;
    if (s.sesuai) tabCounts.sesuai += 1;
    if (s.selisih) tabCounts.selisih += 1;
  }
  const visibleRows = tab === "semua" ? filteredRows : filteredRows.filter((row) => rowStatus(row)[tab]);

  /** Pindah ke kotak hitung berikutnya/sebelumnya (Enter / panah). */
  const focusRelative = (el: HTMLInputElement, step: number) => {
    const all = Array.from(listRef.current?.querySelectorAll<HTMLInputElement>("input[data-count]:not(:disabled)") || []);
    all[all.indexOf(el) + step]?.focus();
  };

  const setCount = (line: Line, value: string) => {
    setCounts((prev) => ({ ...prev, [line.id]: value }));
    const parsed = value === "" ? null : Number(value);
    queueSave(line.id, {
      counted_stock: parsed !== null && Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : null,
    });
  };

  /** Isi semua kotak wajib yang masih kosong di satu kartu dengan angka sistem (yang sudah diisi tidak ditimpa). */
  const samakanSistem = (row: ProductRow) => {
    for (const cell of Object.values(row.cells)) {
      if (cell.is_derived || isOptionalLine(cell) || countedValue(cell) !== null) continue;
      setCount(cell, String(cell.system_stock));
    }
  };

  /** Ringkasan per baris: total stok sistem, total fisik, dan selisihnya. */
  const rowTotals = (row: ProductRow) => {
    let sys = 0;
    let fisik = 0;
    let counted = 0;
    let diff = 0;
    for (const cell of Object.values(row.cells)) {
      if (cell.is_derived) continue;
      sys += Number(cell.system_stock) || 0;
      const value = countedValue(cell);
      if (value === null) continue;
      counted += 1;
      fisik += value;
      diff += value - Number(cell.system_stock);
    }
    return { sys, fisik: counted > 0 ? fisik : null, diff: counted > 0 ? diff : null };
  };

  /**
   * Baris "Hasil penerapan": hanya yang benar-benar berubah (dari `stock_movements`).
   * Nama produk & penyebab diambil dari baris sesi karena movements tidak menyimpannya.
   */
  const appliedRows = useMemo(() => {
    const byKey = new Map<string, Line>();
    for (const line of lines) byKey.set(`${line.product_id}|${line.color}|${line.size}`, line);
    return movements.map((m) => {
      const line = byKey.get(`${m.product_id}|${m.color}|${m.size}`);
      const delta = m.direction === "out" ? -Math.abs(m.qty) : Math.abs(m.qty);
      return {
        id: m.id,
        product_name: line?.product_name || m.product_id,
        color: m.color || "default",
        size: m.size || "-",
        before: m.before_stock ?? 0,
        delta,
        after: m.after_stock ?? 0,
        price: line?.price || 0,
        reason: line?.reason || "",
        note: line?.reason_note || "",
      };
    });
  }, [movements, lines]);

  const appliedTotals = useMemo(() => {
    return appliedRows.reduce(
      (acc, row) => ({
        baris: acc.baris + 1,
        nilai: acc.nilai + row.delta * row.price,
      }),
      { baris: 0, nilai: 0 },
    );
  }, [appliedRows]);

  /** Unduh CSV arsip hasil penerapan (dibuat di browser, tidak menyentuh server). */
  const downloadCsv = () => {
    const header = ["Produk", "Kain/Warna", "Ukuran", "Stok sebelum", "Selisih", "Stok sesudah", "Penyebab", "Catatan"];
    const rows = appliedRows.map((row) => [
      row.product_name,
      displayColor(row.color, row.product_name),
      row.size,
      row.before,
      row.delta > 0 ? `+${row.delta}` : row.delta,
      row.after,
      reasonLabel(row.reason),
      row.note,
    ]);
    const csv = [header, ...rows]
      .map((cols) => cols.map((value) => `"${String(value ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\r\n");
    const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `opname-${session?.code || sessionId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // ── Aksi server ──────────────────────────────────────────────────────────
  const call = async (body: Record<string, unknown>) => {
    const { data: { session: auth } } = await supabase.auth.getSession();
    const res = await fetch("/api/ops/stock-opname", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...(auth?.access_token ? { Authorization: `Bearer ${auth.access_token}` } : {}),
      },
      body: JSON.stringify({ id: sessionId, ...body }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      // `rows` diisi server saat approve ditahan karena stok akhir bakal negatif.
      const error = new Error(json?.error || "Gagal menyimpan.") as Error & { rows?: unknown[] };
      error.rows = json?.rows;
      throw error;
    }
    return json;
  };

  const collectPayload = () =>
    lines
      .filter((l) => !l.is_derived)
      .map((line) => ({
        product_id: line.product_id,
        color: line.color,
        size: line.size,
        counted_stock: countedValue(line),
        reason: reasons[line.id] || null,
        reason_note: notes[line.id] || null,
      }));

  const saveDraft = async (silent = false) => {
    if (busy || readOnly) return false;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      // Kirim sisa isian otomatis dulu supaya tidak hilang saat simpan penuh berikutnya.
      if (timerRef.current) window.clearTimeout(timerRef.current);
      await flushPending();
      await call({ action: "save", lines: collectPayload() });
      if (!silent) setNotice("Hitungan tersimpan sebagai draft. Stok belum berubah.");
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menyimpan draft.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const openApply = () => {
    const beda = lines.filter((l) => !l.is_derived && diffOf(l) !== null && diffOf(l) !== 0);
    const tanpa = beda.filter((l) => !reasons[l.id]);
    if (tanpa.length > 0) {
      setError(`Masih ada ${tanpa.length} baris selisih yang belum dipilih penyebabnya.`);
      return;
    }
    const lainnyaTanpa = beda.filter((l) => reasons[l.id] === "lainnya" && !(notes[l.id] || "").trim());
    if (lainnyaTanpa.length > 0) {
      setError('Penyebab "Lainnya" wajib diberi catatan singkat.');
      return;
    }
    setError("");
    setConfirmOpen(true);
  };

  /** Simpan draft lalu terapkan ke stok (satu transaksi di server). */
  const applySession = async () => {
    setConfirmOpen(false);
    const ok = await saveDraft(true);
    if (!ok) return;
    setBusy(true);
    setBlockedRows([]);
    try {
      const result = await call({ action: "apply" });
      const skipped = Number(result?.skipped ?? 0);
      setNotice(
        `Diterapkan. ${result?.adjusted ?? 0} baris stok disesuaikan${skipped ? `, ${skipped} dilewati` : ""}.` +
          (result?.warning ? ` ${result.warning}` : ""),
      );
      await load();
    } catch (e) {
      const rows = (e as Error & { rows?: BlockedRow[] }).rows;
      setBlockedRows(Array.isArray(rows) ? rows : []);
      setError(e instanceof Error ? e.message : "Gagal menerapkan ke stok.");
    } finally {
      setBusy(false);
    }
  };

  const setRowReason = (row: ProductRow, value: string) => {
    setReasons((prev) => {
      const next = { ...prev };
      for (const cell of Object.values(row.cells)) {
        if (cell.is_derived) continue;
        const diff = diffOf(cell);
        if (diff !== null && diff !== 0) {
          next[cell.id] = value;
          queueSave(cell.id, { reason: value || null });
        }
      }
      return next;
    });
  };

  if (loading) {
    return <p className="py-16 text-center text-sm text-slate-400">Memuat sesi…</p>;
  }
  if (!session) {
    return (
      <div className="space-y-3">
        <p className="text-sm font-semibold text-red-600">{error || "Sesi tidak ditemukan."}</p>
        <Link href={basePath} className="text-sm font-bold text-[#1e3a5f] underline">Kembali ke daftar</Link>
      </div>
    );
  }

  const showActions = session.status === "draft";

  return (
    <div className="space-y-3 pb-2">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href={basePath} className="text-xs font-bold text-slate-500 hover:text-slate-800 dark:text-slate-400">
            ← Stok Opname
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <h1 className="font-inter text-xl md:text-2xl font-black text-slate-900 dark:text-white">{session.code}</h1>
            {statusPill(session.status)}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Mulai {new Date(session.created_at).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })}
            {session.created_by_name ? ` · oleh ${session.created_by_name}` : ""}
          </p>
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</div>
      ) : null}
      {blockedRows.length > 0 ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900">
          <p className="text-sm font-bold">Stok belum diterapkan — ada baris yang stok akhirnya negatif</p>
          <p className="mt-0.5 text-[12px]">
            Penyesuaian dihitung dari stok terkini (bukan angka fisik langsung). Perbaiki hitungan atau stok baris di
            bawah, lalu terapkan lagi. Tidak ada stok yang berubah.
          </p>
          <ul className="mt-2 space-y-0.5">
            {blockedRows.map((row, index) => (
              <li key={index} className="text-[12px]">
                <b>{row.product_name || "-"}</b> · {row.color || "default"} · {row.size || "-"}: sistem{" "}
                {row.system_stock ?? "-"} · fisik {row.counted_stock ?? "-"} · kini {row.current_stock ?? "-"} ·
                akhir <b className="text-red-700">{row.final_stock ?? "-"}</b>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {notice ? (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">{notice}</div>
      ) : null}

      {/* Progress */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white px-3 py-2 dark:border-slate-800 dark:bg-[#1a1d28]">
        <div
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full"
          style={{ background: `conic-gradient(#10b981 ${progress * 3.6}deg, #eef0f4 0deg)` }}
          role="img"
          aria-label={`${progress}% selesai`}
        >
          <span className="grid h-8 w-8 place-items-center rounded-full bg-white text-[10px] font-black text-slate-900 dark:bg-[#1a1d28] dark:text-white">{progress}%</span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Sudah dihitung</p>
          <p className="text-base font-black tabular-nums text-slate-900 dark:text-white">
            {summary.dihitung}<span className="text-xs font-bold text-slate-400"> / {summary.total} ukuran</span>
          </p>
        </div>
        <div className="flex gap-2 text-center">
          {[
            { label: "Sesuai", value: summary.dihitung - summary.selisih, cls: "bg-emerald-50 text-emerald-700" },
            { label: "Selisih", value: summary.selisih, cls: "bg-red-50 text-red-600" },
            { label: "Belum", value: summary.total - summary.dihitung, cls: "bg-slate-100 text-slate-600" },
          ].map((s) => (
            <div key={s.label} className={`min-w-[56px] rounded-lg px-2 py-1 ${s.cls}`}>
              <p className="text-sm font-black leading-none tabular-nums">{s.value}</p>
              <p className="mt-1 text-[11px] font-bold">{s.label}</p>
            </div>
          ))}
        </div>
      </div>
      {movementCount > 0 ? (
        <p className="text-[12px] font-semibold text-amber-600">
          Ada {movementCount} ukuran yang stoknya berubah setelah sesi dimulai. Rinciannya tampil sebelum diterapkan.
        </p>
      ) : null}

      {/* Cari + saring */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari produk, kain, atau series..."
          aria-label="Cari produk"
          className="min-w-[220px] flex-1 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-sm font-medium text-gray-900 outline-none placeholder:text-gray-400 focus:ring-2 focus:ring-blue-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
        />
        {[
          { value: kategori, set: setKategori, all: "Semua kategori", list: options.kategori },
          { value: kain, set: setKain, all: "Semua kain", list: options.kain },
          { value: series, set: setSeries, all: "Semua series", list: options.series },
        ].map((f) => (
          <select
            key={f.all}
            value={f.value}
            onChange={(e) => f.set(e.target.value)}
            aria-label={f.all}
            className="rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-[13px] font-semibold text-gray-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <option value="all">{f.all}</option>
            {f.list.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        ))}
      </div>
      <div className="inline-flex flex-wrap gap-1 rounded-2xl border border-gray-200 bg-white p-1 dark:border-slate-800 dark:bg-[#1a1d28]">
        {(["semua", "belum", "sesuai", "selisih"] as const).map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            aria-pressed={tab === key}
            className={`rounded-xl px-4 py-2 text-[13px] font-bold capitalize ${tab === key ? "bg-[#1e3a5f] text-white" : "text-slate-600 dark:text-slate-300"}`}
          >
            {key} <span className="ml-1 tabular-nums opacity-70">{tabCounts[key]}</span>
          </button>
        ))}
      </div>

      <style>{`.opname-list input[type=number]::-webkit-outer-spin-button,
.opname-list input[type=number]::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.opname-list input[type=number]{-moz-appearance:textfield}`}</style>
      <div ref={listRef} className="opname-list space-y-1.5">
        {visibleRows.length === 0 ? (
          <p className="rounded-2xl border border-gray-200 bg-white px-4 py-12 text-center text-sm text-slate-400 dark:border-slate-800 dark:bg-[#1a1d28]">
            Tidak ada produk yang cocok. Ganti pencarian atau pilih tab Semua.
          </p>
        ) : (
          visibleRows.map((row) => {
            const cells = Object.values(row.cells).sort((a, b) => sizeRank(a.size) - sizeRank(b.size));
            const follower = cells.every((c) => c.is_derived || c.is_series);
            const fillable = cells.some((c) => !c.is_derived);
            const expanded = !follower || opened[row.key] || cells.some((c) => !c.is_derived && (!isOptionalLine(c) || counts[c.id]));
            const rowDiffLines = cells.filter((c) => !c.is_derived && (diffOf(c) ?? 0) !== 0);
            const rowReason = rowDiffLines.length > 0 ? reasons[rowDiffLines[0].id] || "" : "";
            const rowNote = rowDiffLines.length > 0 ? notes[rowDiffLines[0].id] || "" : "";
            const totals = rowTotals(row);
            const colorName = displayColor(row.color, row.product_name);
            const info = [
              colorName === row.product_name ? "" : colorName,
              row.series,
              row.jenis_kain,
              follower ? "" : row.sku,
            ].filter(Boolean).join(" · ");
            return (
              <section
                key={row.key}
                className={`rounded-xl border bg-white px-3 py-2 dark:bg-[#1a1d28] ${rowDiffLines.length > 0 ? "border-red-200" : "border-gray-200 dark:border-slate-800"}`}
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <div className="min-w-[190px] flex-1 lg:w-[230px] lg:flex-none">
                    <h2 className="text-[13px] font-bold text-slate-900 dark:text-white">{row.product_name}</h2>
                    <p className="text-[11px] leading-tight text-slate-500 dark:text-slate-400">{info}</p>
                    {follower ? (
                      <span className="mt-0.5 inline-block rounded-full bg-amber-50 px-1.5 text-[10px] font-bold text-amber-700">
                        Stok ikut {row.base_product_name}
                      </span>
                    ) : null}
                  </div>
                  {!follower ? (
                    <>
                      {[
                        { label: "Sistem", value: totals.sys, cls: "text-slate-700 dark:text-slate-200" },
                        { label: "Fisik", value: totals.fisik ?? "-", cls: "text-slate-900 dark:text-white" },
                        {
                          label: "Selisih",
                          value: totals.diff === null ? "-" : totals.diff > 0 ? `+${totals.diff}` : totals.diff,
                          cls: totals.diff ? "text-red-600" : totals.diff === 0 ? "text-emerald-600" : "text-slate-400",
                        },
                      ].map((s) => (
                        <div key={s.label} className="order-2 min-w-[40px] text-center">
                          <p className="text-[10px] font-semibold leading-tight text-slate-400">{s.label}</p>
                          <p className={`text-sm font-black leading-tight tabular-nums ${s.cls}`}>{s.value}</p>
                        </div>
                      ))}
                      {!readOnly ? (
                        <button
                          type="button"
                          onClick={() => samakanSistem(row)}
                          title="Isi kotak yang masih kosong dengan angka sistem"
                          className="order-2 rounded-lg bg-emerald-50 px-2 py-1.5 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100"
                        >
                          = Sama sistem
                        </button>
                      ) : null}
                    </>
                  ) : !expanded && fillable && !readOnly ? (
                    <button
                      type="button"
                      onClick={() => setOpened((prev) => ({ ...prev, [row.key]: true }))}
                      className="ml-auto rounded-lg border border-gray-200 px-2 py-1.5 text-[11px] font-bold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                    >
                      + Isi stok khusus
                    </button>
                  ) : null}

                {expanded && fillable ? (
                  <div className="order-last flex w-full flex-wrap gap-1.5 lg:order-1 lg:w-auto lg:flex-1">
                    {cells.filter((c) => !c.is_derived).map((line) => {
                      const state = lineStateOf(line);
                      const diff = diffOf(line);
                      return (
                        <div
                          key={line.id}
                          className={`w-[62px] rounded-lg border p-1 text-center ${
                            state === "cocok"
                              ? "border-emerald-200 bg-emerald-50"
                              : state === "kurang" || state === "lebih"
                                ? "border-red-200 bg-red-50"
                                : "border-gray-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-900"
                          }`}
                        >
                          <p className="text-[11px] font-black leading-tight text-slate-900 dark:text-white">{line.size}</p>
                          <p className="text-[10px] font-medium leading-tight text-slate-500">
                            {line.is_series ? `khusus ${line.system_stock}` : `sistem ${line.system_stock}`}
                          </p>
                          <input
                            data-count
                            type="number"
                            inputMode="numeric"
                            min={0}
                            value={counts[line.id] ?? ""}
                            onChange={(e) => setCount(line, e.target.value)}
                            onFocus={(e) => e.currentTarget.select()}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === "ArrowDown") {
                                e.preventDefault();
                                focusRelative(e.currentTarget, 1);
                              } else if (e.key === "ArrowUp") {
                                e.preventDefault();
                                focusRelative(e.currentTarget, -1);
                              }
                            }}
                            disabled={readOnly}
                            aria-label={`Hitungan ${line.is_series ? "stok khusus " : ""}${row.product_name} ${row.series} ukuran ${line.size}`}
                            className="mt-0.5 h-8 w-full rounded-md border border-gray-300 bg-white text-center text-sm font-bold tabular-nums text-slate-900 outline-none focus:ring-2 focus:ring-blue-400 disabled:border-transparent disabled:bg-transparent dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                          />
                          {diff ? <p className="text-[10px] font-bold leading-tight text-red-600">{diff > 0 ? `+${diff}` : diff}</p> : null}
                          {line.is_series && line.shared_stock !== null && line.shared_stock !== undefined ? (
                            <p className="text-[9px] leading-tight text-slate-400">bersama {line.shared_stock}</p>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}
                </div>

                {rowDiffLines.length > 0 ? (
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <select
                      value={rowReason}
                      onChange={(e) => setRowReason(row, e.target.value)}
                      disabled={readOnly}
                      aria-label={`Penyebab selisih ${row.product_name}`}
                      className={`h-8 rounded-lg border bg-white px-2 text-[12px] font-semibold dark:bg-slate-900 ${rowReason ? "border-gray-300 text-slate-700 dark:text-slate-200" : "border-red-300 text-red-600"}`}
                    >
                      <option value="">Pilih penyebab selisih</option>
                      {OPNAME_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                    </select>
                    {rowReason === "lainnya" ? (
                      <input
                        type="text"
                        value={rowNote}
                        onChange={(e) => {
                          const value = e.target.value;
                          setNotes((prev) => {
                            const next = { ...prev };
                            for (const cell of rowDiffLines) next[cell.id] = value;
                            return next;
                          });
                          for (const cell of rowDiffLines) queueSave(cell.id, { reason_note: value || null });
                        }}
                        disabled={readOnly}
                        placeholder="Catatan singkat"
                        aria-label="Catatan penyebab"
                        className="h-8 min-w-[180px] flex-1 rounded-lg border border-gray-300 bg-white px-2 text-[12px] dark:border-slate-600 dark:bg-slate-900"
                      />
                    ) : null}
                  </div>
                ) : null}
              </section>
            );
          })
        )}
      </div>

      {/* Hasil penerapan — hanya untuk sesi yang sudah Selesai */}
      {session.status === "selesai" ? (
        <div className="rounded-xl border border-gray-200 dark:border-slate-800 bg-white dark:bg-[#1a1d28] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 dark:border-slate-800 px-3 py-2">
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900 dark:text-white">Hasil penerapan</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Diterapkan{session.reviewed_by_name ? ` oleh ${session.reviewed_by_name}` : ""}
                {session.reviewed_at ? ` · ${new Date(session.reviewed_at).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })}` : ""}
                {" · "}
                {appliedTotals.baris} baris berubah · nilai selisih{" "}
                {appliedTotals.nilai === 0 ? "-" : `${appliedTotals.nilai < 0 ? "−" : "+"}Rp ${formatRupiah(appliedTotals.nilai)}`}
              </p>
            </div>
            <button
              type="button"
              onClick={downloadCsv}
              disabled={appliedRows.length === 0}
              className="px-3 py-2 rounded-lg bg-[#1e3a5f] text-white text-xs font-bold disabled:opacity-50"
            >
              Unduh CSV
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-[13px]">
              <thead>
                <tr className="bg-[#1e3a5f]">
                  {["Produk", "Kain/Warna", "Ukuran", "Stok sebelum", "Selisih", "Stok sesudah", "Penyebab"].map((head) => (
                    <th
                      key={head}
                      className="px-2.5 py-2 text-left text-[10px] font-bold uppercase tracking-wide text-white border-r border-white/25 last:border-r-0 whitespace-nowrap"
                    >
                      {head}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {appliedRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-sm text-slate-400">
                      Tidak ada baris yang berubah pada sesi ini.
                    </td>
                  </tr>
                ) : (
                  appliedRows.map((row, index) => (
                    <tr
                      key={row.id}
                      className={`${index % 2 === 0 ? "bg-white" : "bg-slate-50/80"} border-b border-gray-200/70`}
                    >
                      <td className="px-2.5 py-2 font-semibold text-slate-900 dark:text-white">{row.product_name}</td>
                      <td className="px-2.5 py-2 text-slate-600 dark:text-slate-300">{displayColor(row.color, row.product_name)}</td>
                      <td className="px-2.5 py-2 text-center font-semibold text-slate-700 dark:text-slate-200">{row.size}</td>
                      <td className="px-2.5 py-2 text-center tabular-nums text-slate-600 dark:text-slate-300">{row.before}</td>
                      <td className="px-2.5 py-2 text-center">
                        <span
                          className={`inline-flex h-[20px] items-center rounded-full px-2 text-[12px] font-bold ${row.delta < 0 ? "bg-red-100 text-red-700" : "bg-orange-100 text-orange-700"}`}
                        >
                          {row.delta > 0 ? `+${row.delta}` : row.delta}
                        </span>
                      </td>
                      <td className="px-2.5 py-2 text-center tabular-nums font-semibold text-slate-700 dark:text-slate-200">{row.after}</td>
                      <td className="px-2.5 py-2 text-slate-600 dark:text-slate-300">
                        {reasonLabel(row.reason)}{row.note ? ` (${row.note})` : ""}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* Ruang kosong seukuran bar bawah supaya baris terakhir tidak tertutup. */}
      {showActions ? <div className="h-14" aria-hidden="true" /> : null}

      {/* Bar aksi bawah — selalu terlihat */}
      {showActions ? (
        <div className="fixed bottom-0 left-0 right-0 z-40 border-t border-gray-200 dark:border-slate-800 bg-white/95 dark:bg-[#12141a]/95 backdrop-blur px-3 py-1.5">
          <div className="mx-auto flex max-w-6xl items-center gap-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[11px] font-bold text-slate-600 dark:text-slate-300">
                {summary.dihitung}/{summary.total} dihitung · {summary.selisih} selisih
                <span
                  className={`ml-2 font-semibold ${
                    saveState === "gagal"
                      ? "text-red-600"
                      : saveState === "tersimpan"
                        ? "text-emerald-600"
                        : "text-slate-400"
                  }`}
                  title="Hitungan tersimpan otomatis ke server"
                >
                  {saveState === "menyimpan"
                    ? "· menyimpan…"
                    : saveState === "tersimpan"
                      ? `· tersimpan ${savedAt ?? ""}`
                      : saveState === "gagal"
                        ? "· gagal menyimpan, coba lagi"
                        : "· tersimpan otomatis"}
                </span>
              </p>
              <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                total kurang {summary.kurang} pcs · total lebih {summary.lebih} pcs · nilai selisih{" "}
                {summary.nilai === 0 ? "-" : `${summary.nilai < 0 ? "−" : "+"}Rp ${formatRupiah(summary.nilai)}`}
              </p>
            </div>
            <button
              type="button"
              onClick={openApply}
              disabled={busy}
              className="px-4 py-2.5 rounded-xl bg-[#1e3a5f] text-white text-sm font-bold disabled:opacity-60"
            >
              Terapkan ke stok
            </button>
          </div>
        </div>
      ) : null}

      {/* Konfirmasi ajukan */}
      {confirmOpen ? (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setConfirmOpen(false)}>
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#1a1d28] p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-black text-slate-900 dark:text-white">Terapkan ke stok?</h3>
            <div className="mt-3 space-y-1.5 text-sm">
              <div className="flex justify-between"><span className="text-slate-500">Baris dihitung</span><b>{summary.dihitung} dari {summary.total}</b></div>
              <div className="flex justify-between"><span className="text-slate-500">Baris selisih</span><b className={summary.selisih ? "text-orange-600" : ""}>{summary.selisih}</b></div>
              <div className="flex justify-between">
                <span className="text-slate-500">Total nilai selisih</span>
                <b className={summary.nilai < 0 ? "text-red-600" : summary.nilai > 0 ? "text-emerald-600" : ""}>
                  {summary.nilai === 0 ? "-" : `${summary.nilai < 0 ? "−" : "+"}Rp ${formatRupiah(summary.nilai)}`}
                </b>
              </div>
            </div>
            {summary.dihitung < summary.total ? (
              <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[12px] font-semibold text-amber-800">
                Masih ada {summary.total - summary.dihitung} baris belum dihitung. Baris itu dianggap sesuai (stok tidak berubah).
              </p>
            ) : null}
            {movementRows.length > 0 ? (
              <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                <p className="text-[12px] font-bold text-amber-800">Ada pergerakan stok sejak sesi dimulai</p>
                <ul className="mt-1 space-y-0.5">
                  {movementRows.slice(0, 6).map((row) => (
                    <li key={row.key} className="text-[11px] text-amber-800">
                      {row.name} · {displayColor(row.color, row.name)} · {row.size}: sistem {row.snapshot} → kini{" "}
                      {row.current} → akhir <b>{row.final}</b>
                    </li>
                  ))}
                  {movementRows.length > 6 ? (
                    <li className="text-[11px] font-semibold text-amber-700">+{movementRows.length - 6} ukuran lain</li>
                  ) : null}
                </ul>
              </div>
            ) : null}
            <p className="mt-3 rounded-lg bg-[#1e3a5f]/5 px-3 py-2 text-[12px] font-semibold text-[#1e3a5f]">
              Stok akan LANGSUNG berubah setelah kamu menekan “Ya, terapkan”. Sesi ini jadi Selesai dan tidak bisa diubah lagi.
            </p>
            <div className="mt-4 flex gap-2">
              <button type="button" onClick={() => setConfirmOpen(false)} className="flex-1 px-4 py-2.5 rounded-xl border-2 border-gray-200 dark:border-slate-700 text-sm font-bold text-slate-700 dark:text-slate-200">
                Batal
              </button>
              <button type="button" onClick={applySession} disabled={busy} className="flex-1 px-4 py-2.5 rounded-xl bg-[#1e3a5f] text-white text-sm font-bold disabled:opacity-60">
                Ya, terapkan
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Catatan sesi selesai */}
      {session.status === "selesai" ? (
        <p className="text-[11px] text-slate-400">
          Sesi ini sudah diterapkan{session.reviewed_by_name ? ` oleh ${session.reviewed_by_name}` : ""} dan bersifat read-only.
          Semua penyesuaian tercatat di riwayat stok beserta penyebabnya.
        </p>
      ) : null}
    </div>
  );
}
