"use client";

import Link from "next/link";
import { Info } from "lucide-react";
import { useSafeLocale } from "@/lib/safe-i18n";
import type { SeriesInfo } from "@/lib/series-info";

/** Ciri singkat series Thobe sebagai label kecil di atas deskripsi (katalog dan Open Order). */
export function SeriesPoints({ info }: { info: SeriesInfo | null }) {
  if (!info) return null;
  return (
    <ul className="mb-3 flex flex-wrap gap-2">
      {info.points.map((point) => (
        <li key={point} className="rounded-full border border-black/15 bg-white px-3 py-1.5 text-[12.5px] font-ui font-medium" style={{ color: "var(--espresso)" }}>
          {point}
        </li>
      ))}
    </ul>
  );
}

/** Catatan "Kabak dijual terpisah" di bawah deskripsi Thobe. `linkLabel` kosong = tanpa tautan ke halaman kabak. */
export function KabakNote({ category, linkLabel }: { category: string; linkLabel?: string }) {
  const locale = useSafeLocale();
  if (category !== "Thobe") return null;
  return (
    <div className="mb-5 md:mb-8 flex gap-3 rounded-2xl border border-black/15 bg-white p-4 font-ui" style={{ color: "var(--espresso)" }}>
      <Info size={20} strokeWidth={1.8} className="mt-0.5 shrink-0" aria-hidden />
      <div className="min-w-0 text-[13.5px] leading-relaxed">
        <p className="text-[14.5px] font-semibold">Kabak dijual terpisah</p>
        <p className="mt-0.5" style={{ color: "rgba(0,0,0,.7)" }}>
          Kabak adalah kancing manset yang bikin ujung lengan terlihat lebih rapi dan berkelas. Dijual terpisah, belum termasuk harga di atas.
        </p>
        {linkLabel ? (
          <Link href={`/${locale}/katalog/kabak`} className="mt-1 inline-flex min-h-9 items-center font-semibold !underline underline-offset-4">
            {linkLabel}
          </Link>
        ) : null}
      </div>
    </div>
  );
}
