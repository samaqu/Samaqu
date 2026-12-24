"use client";

/** Filter katalog versi HP (< md), muncul dari bawah. Pilihan langsung berlaku, jadi jumlah di tombol selalu jumlah sebenarnya. */

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { X } from "lucide-react";
import { colorMap } from "@/lib/katalog-data";
import { pilihanWarna, priceRanges, type FilterState } from "@/lib/katalog-filter";
import { katalogFont } from "@/lib/katalog-font";
import { useSafeTranslations } from "@/lib/safe-i18n";
import { useBodyScrollLock } from "@/lib/use-scroll-lock";
import "./filter-hp.css";

interface Props {
  category: string;
  filters: FilterState;
  onFilters: (f: FilterState) => void;
  sizeOptions: string[];
  colorOptions: string[];
  total: number;
  onClose: () => void;
}

export default function FilterHp({ category, filters, onFilters, sizeOptions, colorOptions, total, onClose }: Props) {
  const t = useSafeTranslations("katalog");
  const panel = useRef<HTMLDivElement>(null);
  useBodyScrollLock(true);

  useEffect(() => {
    const sebelumnya = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    return () => sebelumnya?.focus?.();
  }, []);

  const { sizes, colors, priceRange } = filters;
  const [semuaWarna, setSemuaWarna] = useState(false);
  const warna = pilihanWarna(colorOptions, category);
  // Delapan teratas dulu supaya tidak penuh; warna yang sedang dipilih selalu ikut tampil.
  const ringkas = warna.length > 10 && !semuaWarna;
  const warnaTampil = ringkas ? warna.filter((w, i) => i < 8 || colors.includes(w.nama)) : warna;
  const labelHarga: Record<string, string> = { under300: t("priceUnder"), "300to500": t("priceMid"), above500: t("priceAbove") };
  const adaPilihan = sizes.length + colors.length > 0 || priceRange !== null;
  const ganti = (daftar: string[], v: string) => (daftar.includes(v) ? daftar.filter((x) => x !== v) : [...daftar, v]);

  return (
    <div className={`fh-tirai ${katalogFont.variable}`} onClick={onClose}>
      <div
        ref={panel}
        className="fh-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={t("filter")}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
      >
        <header>
          <h2>{t("filter")}</h2>
          {adaPilihan && (
            <button type="button" className="fh-hapus" onClick={() => onFilters({ sizes: [], colors: [], priceRange: null })}>{t("clearAll")}</button>
          )}
          <button type="button" className="fh-tutup" onClick={onClose} aria-label={t("close")}><X size={18} aria-hidden /></button>
        </header>
        <div className="fh-gulir">
          {sizeOptions.length > 0 && (
            <section>
              <h3>{t("size")}</h3>
              <div className="fh-kotak" style={{ "--n": Math.min(sizeOptions.length, 7) } as CSSProperties}>
                {sizeOptions.map((s) => (
                  <button key={s} type="button" aria-pressed={sizes.includes(s)} onClick={() => onFilters({ ...filters, sizes: ganti(sizes, s) })}>{s}</button>
                ))}
              </div>
            </section>
          )}
          {warna.length > 0 && (
            <section>
              <h3>{t("color")}</h3>
              <div className="fh-warna">
                {warnaTampil.map((w) => (
                  <button key={w.nama} type="button" aria-pressed={colors.includes(w.nama)} onClick={() => onFilters({ ...filters, colors: ganti(colors, w.nama) })}>
                    <i style={{ background: w.hex ?? colorMap[w.nama] ?? "#cccccc" }} />
                    {w.nama}
                  </button>
                ))}
              </div>
              {ringkas && (
                <button type="button" className="fh-semua" onClick={() => setSemuaWarna(true)}>{t("allColors", { count: warna.length })}</button>
              )}
            </section>
          )}
          <section>
            <h3>{t("price")}</h3>
            <div className="fh-kotak" style={{ "--n": 3 } as CSSProperties}>
              {priceRanges.map((r) => (
                <button key={r.id} type="button" aria-pressed={priceRange === r.id} onClick={() => onFilters({ ...filters, priceRange: priceRange === r.id ? null : r.id })}>{labelHarga[r.id] ?? r.label}</button>
              ))}
            </div>
          </section>
        </div>
        <footer>
          <button type="button" className="fh-utama" onClick={onClose}>{total > 0 ? t("viewCount", { count: total }) : t("viewNone")}</button>
        </footer>
      </div>
    </div>
  );
}
