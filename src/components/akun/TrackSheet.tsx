"use client";

import { Drawer } from "vaul";
import { formatTrackingTime } from "@/lib/jnt/track-status";


/**
 * Riwayat pengiriman sebagai bottom sheet (vaul, pola yang sama dengan Kokonut smooth-drawer).
 * Bisa ditarik ke bawah untuk menutup; isi bisa di-scroll sendiri.
 */
export default function TrackSheet({
  open,
  onOpenChange,
  awb,
  summary,
  rows,
  busy,
  error,
  onRefresh,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  awb: string;
  summary: any;
  rows: any[];
  busy: boolean;
  error: string;
  onRefresh: () => void;
}) {
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-[110] bg-black/50" />
        <Drawer.Content className="fixed inset-x-0 bottom-0 z-[120] mx-auto flex h-[75vh] max-h-[640px] w-full max-w-[448px] flex-col rounded-t-3xl border border-b-0 border-[#ece5d6] bg-white outline-none">
          <div aria-hidden className="flex h-6 shrink-0 items-center justify-center">
            <span className="h-1 w-10 rounded-full bg-[#ddd4c1]" />
          </div>

          <div className="flex shrink-0 items-start justify-between gap-3 px-5 pb-3 pt-1">
            <div className="min-w-0">
              <Drawer.Title className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#8a8372]">
                Riwayat Pengiriman
              </Drawer.Title>
              <Drawer.Description className="mt-1 text-base font-extrabold leading-snug text-[#111]">
                {summary ? summary.status : `Lacak resi ${awb}`}
              </Drawer.Description>
              {summary?.updatedAt ? (
                <p className="mt-0.5 text-xs text-[#8a8372]">{formatTrackingTime(summary.updatedAt)}</p>
              ) : null}
              {summary?.receiver ? (
                <p className="mt-1 text-xs text-[#5c5648]">
                  Diterima oleh: <b className="text-[#111]">{summary.receiver}</b>
                </p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={onRefresh}
              disabled={busy}
              className="shrink-0 rounded-lg border border-[#ece5d6] bg-[#f7f2e8] px-3 py-1.5 text-[11px] font-bold text-[#111] transition hover:bg-[#efe8d6] disabled:opacity-50"
            >
              {busy ? "Memuat..." : "Perbarui"}
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto border-t border-[#ece5d6] px-5 py-4">
            {error ? (
              <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-600">{error}</p>
            ) : busy && rows.length === 0 ? (
              <div className="space-y-2">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-12 animate-pulse rounded-lg bg-[#f1ebdd]" />
                ))}
              </div>
            ) : rows.length === 0 ? (
              <p className="text-xs font-semibold text-[#8a8372]">Belum ada riwayat dari J&T.</p>
            ) : (
              <ol className="space-y-4 border-l border-[#ddd4c1] pl-4">
                {rows.map((row, index) => (
                  <li key={`${row.dateTime}-${index}`} className="relative">
                    <span
                      className={`absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full ${index === 0 ? "bg-[#111]" : "bg-[#ddd4c1]"}`}
                    />
                    <p className={`text-[13px] font-bold ${row.warning ? "text-amber-600" : index === 0 ? "text-[#111]" : "text-[#5c5648]"}`}>
                      {row.status}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#8a8372]">
                      {[row.location, formatTrackingTime(row.dateTime || "")].filter(Boolean).join(" • ")}
                    </p>
                    {row.note ? <p className="mt-0.5 text-[11px] text-[#8a8372]">Catatan: {row.note}</p> : null}
                    {row.receiver ? <p className="mt-0.5 text-[11px] text-[#8a8372]">Diterima oleh: {row.receiver}</p> : null}
                    {row.receivedByThirdParty ? (
                      <p className="mt-0.5 text-[11px] text-[#8a8372]">Diterima oleh: {row.receivedByThirdParty}</p>
                    ) : null}
                    {row.handoverNote ? <p className="mt-0.5 text-[11px] font-semibold text-amber-600">{row.handoverNote}</p> : null}
                  </li>
                ))}
              </ol>
            )}
          </div>

          <div className="shrink-0 border-t border-[#ece5d6] px-5 py-4">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="w-full rounded-xl bg-[#111] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-black/80"
            >
              Tutup
            </button>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
