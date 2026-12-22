"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";

/** Hanya kolom yang BERUBAH yang boleh ada di sini: server membiarkan kolom yang tidak dikirim. */
export type LinePatch = { counted_stock?: number | null; reason?: string | null; reason_note?: string | null };

export type SaveState = "idle" | "menunggu" | "menyimpan" | "tersimpan" | "gagal";

/**
 * Simpan otomatis hitungan Stok Opname. Pengiriman berantrean (satu per satu, urut), isian yang gagal
 * dikembalikan ke antrean, dan status "tersimpan" hanya muncul kalau server benar-benar menulis semuanya.
 */
export function useOpnameAutosave(sessionId: string) {
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [savedAt, setSavedAt] = useState("");
  const [saveError, setSaveError] = useState("");
  const pending = useRef<Record<string, LinePatch>>({});
  const chain = useRef<Promise<boolean>>(Promise.resolve(true));
  const timer = useRef<number | null>(null);

  const sendPending = useCallback(async () => {
    const changes = pending.current;
    const ids = Object.keys(changes);
    if (ids.length === 0) return true;
    pending.current = {};
    setSaveState("menyimpan");
    try {
      const { data: { session: auth } } = await supabase.auth.getSession();
      const res = await fetch("/api/ops/stock-opname", {
        method: "PATCH",
        keepalive: true, // tetap terkirim walau halaman ditutup/di-refresh
        headers: {
          "Content-Type": "application/json",
          ...(auth?.access_token ? { Authorization: `Bearer ${auth.access_token}` } : {}),
        },
        body: JSON.stringify({ id: sessionId, action: "save", patch: ids.map((id) => ({ id, ...changes[id] })) }),
      });
      const json = await res.json().catch(() => null);
      if (res.status === 401) throw new Error("Sesi login habis. Login ulang di tab lain, lalu tekan Coba lagi.");
      if (!res.ok) throw new Error(json?.error || `Server menolak (${res.status}).`);
      // Server mengirim maksimal 500 baris per panggilan dan melaporkan jumlah yang benar-benar tertulis.
      if (Number(json?.saved ?? 0) < ids.length) throw new Error("Sebagian hitungan tidak tertulis di server.");
      setSaveError("");
      setSavedAt(new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }));
      setSaveState(Object.keys(pending.current).length ? "menunggu" : "tersimpan");
      return true;
    } catch (e) {
      // Isian yang lebih baru (diketik saat pengiriman berjalan) menang atas yang gagal.
      for (const id of ids) pending.current[id] = { ...changes[id], ...pending.current[id] };
      setSaveError(e instanceof Error ? e.message : "Koneksi gagal.");
      setSaveState("gagal");
      return false;
    }
  }, [sessionId]);

  /** Kirim semua isian sekarang. `true` = semuanya sudah tersimpan di server. */
  const flush = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    chain.current = chain.current.then(sendPending);
    return chain.current;
  }, [sendPending]);

  const queueSave = useCallback(
    (lineId: string, patch: LinePatch) => {
      pending.current[lineId] = { ...pending.current[lineId], ...patch };
      setSaveState("menunggu");
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), 700);
    },
    [flush],
  );

  // Halaman disembunyikan/ditinggal: kirim sisa isian. Masih ada isian saat ditutup: peringatkan.
  useEffect(() => {
    const onHide = () => {
      if (Object.keys(pending.current).length) void flush();
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!Object.keys(pending.current).length) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("beforeunload", onBeforeUnload);
      onHide(); // pindah halaman di dalam aplikasi
    };
  }, [flush]);

  return { saveState, savedAt, saveError, queueSave, flush };
}
