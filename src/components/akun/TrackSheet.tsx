"use client";

import { Drawer } from "vaul";
import { AlertTriangle, XCircle, FileText, MapPin, Package, CheckCircle, RefreshCw, Truck, type LucideIcon } from "lucide-react";
import { trackClock, trackDayLabel, type CustomerTrackEvent, type TrackKind } from "@/lib/jnt/customer-track";

const ICON: Record<TrackKind, LucideIcon> = {
  created: FileText,
  arrived: MapPin,
  moving: Truck,
  courier: Truck,
  delivered: CheckCircle,
  warning: AlertTriangle,
  cancelled: XCircle,
  other: Package,
};

/**
 * Riwayat pengiriman sebagai bottom sheet (vaul, pola yang sama dengan Kokonut smooth-drawer).
 * Bisa ditarik ke bawah untuk menutup; isi punya scroll sendiri. Peristiwa dikelompokkan per hari.
 */
export default function TrackSheet({
  open,
  onOpenChange,
  awb,
  events,
  busy,
  error,
  onRefresh,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  awb: string;
  /** Urut terbaru dulu. */
  events: CustomerTrackEvent[];
  busy: boolean;
  error: string;
  onRefresh: () => void;
}) {
  const latest = events[0];
  const HeroIcon = latest ? ICON[latest.kind] : Package;

  // Kelompok per hari, urutan tetap terbaru dulu.
  const groups: { day: string; items: CustomerTrackEvent[] }[] = [];
  for (const event of events) {
    const day = trackDayLabel(event.dateTime);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.items.push(event);
    else groups.push({ day, items: [event] });
  }

  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-[110] bg-black/50" />
        <Drawer.Content className="fixed inset-x-0 bottom-0 z-[120] mx-auto flex h-[78vh] max-h-[680px] w-full max-w-[448px] flex-col rounded-t-3xl border border-b-0 border-[#ece5d6] bg-white outline-none">
          <div aria-hidden className="flex h-6 shrink-0 items-center justify-center">
            <span className="h-1 w-10 rounded-full bg-[#ddd4c1]" />
          </div>

          <div className="flex shrink-0 items-center justify-between gap-3 px-5 pb-3 pt-1">
            <div className="min-w-0">
              <Drawer.Title className="text-base font-extrabold text-[#111]">Lacak Paket</Drawer.Title>
              <Drawer.Description className="mt-0.5 truncate font-mono text-xs text-[#8a8372]">
                J&T Express · {awb}
              </Drawer.Description>
            </div>
            <button
              type="button"
              onClick={onRefresh}
              disabled={busy}
              aria-label="Perbarui riwayat"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#ece5d6] bg-[#f7f2e8] px-3 py-1.5 text-[11px] font-bold text-[#111] transition hover:bg-[#efe8d6] disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} aria-hidden />
              {busy ? "Memuat" : "Perbarui"}
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
            {error ? (
              <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-600">{error}</p>
            ) : busy && events.length === 0 ? (
              <div className="space-y-2">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-14 animate-pulse rounded-xl bg-[#f1ebdd]" />
                ))}
              </div>
            ) : events.length === 0 ? (
              <p className="rounded-xl bg-[#f7f2e8] px-4 py-3 text-sm font-semibold text-[#5c5648]">
                Belum ada riwayat dari J&T. Coba lagi beberapa saat setelah paket dijemput kurir.
              </p>
            ) : (
              <>
                <div className="flex items-start gap-3 rounded-2xl border border-[#ece5d6] bg-[#f7f2e8] p-4">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#111] text-white">
                    <HeroIcon className="h-5 w-5" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#8a8372]">Status terbaru</p>
                    <p className="mt-0.5 text-[15px] font-extrabold leading-snug text-[#111]">{latest.title}</p>
                    <p className="mt-1 text-xs text-[#5c5648]">
                      {[latest.detail, `${trackDayLabel(latest.dateTime)}, ${trackClock(latest.dateTime)} WIB`]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                </div>

                <div className="mt-5 space-y-5">
                  {groups.map((group) => (
                    <section key={group.day}>
                      <h3 className="mb-2 text-[11px] font-bold uppercase tracking-[0.1em] text-[#8a8372]">{group.day}</h3>
                      <ol className="space-y-0">
                        {group.items.map((event, i) => {
                          const Icon = ICON[event.kind];
                          const isFirst = event === latest;
                          const isLast = i === group.items.length - 1;
                          return (
                            <li key={`${event.dateTime}-${i}`} className="relative flex gap-3 pb-4 last:pb-0">
                              {!isLast ? <span aria-hidden className="absolute left-[13px] top-7 bottom-0 w-px bg-[#e4dcc9]" /> : null}
                              <span
                                className={`z-[1] grid h-7 w-7 shrink-0 place-items-center rounded-full ${
                                  isFirst ? "bg-[#111] text-white" : "border border-[#ddd4c1] bg-white text-[#8a8372]"
                                }`}
                              >
                                <Icon className="h-3.5 w-3.5" aria-hidden />
                              </span>
                              <div className="min-w-0 flex-1 pt-0.5">
                                <div className="flex items-start justify-between gap-3">
                                  <p className={`text-[13px] leading-snug ${isFirst ? "font-extrabold text-[#111]" : "font-semibold text-[#3d382d]"}`}>
                                    {event.title}
                                  </p>
                                  <span className="shrink-0 text-[11px] tabular-nums text-[#8a8372]">{trackClock(event.dateTime)}</span>
                                </div>
                                {event.detail ? <p className="mt-0.5 text-xs text-[#8a8372]">{event.detail}</p> : null}
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                    </section>
                  ))}
                </div>
              </>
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
