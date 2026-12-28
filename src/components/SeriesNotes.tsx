"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Info } from "lucide-react";
import { readPromoFchSettings } from "@/lib/promo/free-cover-hanger-settings";
import { useSafeLocale } from "@/lib/safe-i18n";
import { thobeText, type SeriesInfo } from "@/lib/series-info";
import { useStoreSettings } from "@/lib/store-settings";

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

/**
 * Cover dan hanger ikut terlihat di foto Thobe, padahal hanya bonus promo. Bonusnya didapat lewat halaman promo (atau WA),
 * TIDAK otomatis dari keranjang katalog, jadi keterangannya menaut ke sana. Hilang kalau promo mati atau kuotanya habis.
 */
export function CoverNote({ category }: { category: string }) {
  const locale = useSafeLocale();
  const { thobe_texts } = useStoreSettings();
  const [aktif, setAktif] = useState(false);
  useEffect(() => {
    let alive = true;
    if (category === "Thobe") void readPromoFchSettings().then((promo) => { if (alive) setAktif(promo.bonusAvailable); });
    return () => { alive = false; };
  }, [category]);
  if (category !== "Thobe" || !aktif) return null;
  return (
    <p className="-mt-2 md:-mt-5 mb-5 md:mb-8 text-[12.5px] leading-relaxed font-ui" style={{ color: "rgba(0,0,0,.65)" }}>
      {thobeText("cover", thobe_texts)}{" "}
      <Link href={`/${locale}/promo/free-cover-hanger`} className="font-semibold !underline underline-offset-4" style={{ color: "var(--espresso)" }}>
        Lihat promonya
      </Link>
    </p>
  );
}

/** Catatan "Kabak dijual terpisah" di bawah deskripsi Thobe. `linkLabel` kosong = tanpa tautan ke halaman kabak. */
export function KabakNote({ category, linkLabel }: { category: string; linkLabel?: string }) {
  const locale = useSafeLocale();
  const { thobe_texts } = useStoreSettings();
  if (category !== "Thobe") return null;
  return (
    <div className="mb-5 md:mb-8 flex gap-3 rounded-2xl border border-black/15 bg-white p-4 font-ui" style={{ color: "var(--espresso)" }}>
      <Info size={20} strokeWidth={1.8} className="mt-0.5 shrink-0" aria-hidden />
      <div className="min-w-0 text-[13.5px] leading-relaxed">
        <p className="text-[14.5px] font-semibold">Kabak dijual terpisah</p>
        <p className="mt-0.5" style={{ color: "rgba(0,0,0,.7)" }}>
          {thobeText("kabak", thobe_texts)}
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
