"use client";

/** Filter katalog affiliate versi HP (< 768px), muncul dari bawah. Wadah dan gayanya sama dengan filter katalog toko. */

import { useEffect, useRef, type CSSProperties } from "react";
import { useBodyScrollLock } from "@/lib/use-scroll-lock";
import { Icon } from "./icons";
import "@/components/katalog/filter-hp.css";

export interface KelompokFilter {
  judul: string;
  value: string;
  onChange: (value: string) => void;
  /** [nilai, label]; mengetuk pilihan yang aktif mengosongkannya. */
  options: [string, string][];
  kolom: number;
}

export default function FilterKatalogHp({ kelompok, total, onReset, onClose }: {
  kelompok: KelompokFilter[];
  total: number;
  onReset: () => void;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useBodyScrollLock(true);

  useEffect(() => {
    const sebelumnya = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    return () => sebelumnya?.focus?.();
  }, []);

  return (
    <div className="fh-tirai" onClick={onClose}>
      <div
        ref={panel}
        className="fh-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Filter"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
      >
        <header>
          <h2>Filter</h2>
          {kelompok.some((k) => k.value) && (
            <button type="button" className="fh-hapus" onClick={onReset}>Hapus semua</button>
          )}
          <button type="button" className="fh-tutup" onClick={onClose} aria-label="Tutup"><Icon name="x" /></button>
        </header>
        <div className="fh-gulir">
          {kelompok.filter((k) => k.options.length > 0).map((k) => (
            <section key={k.judul}>
              <h3>{k.judul}</h3>
              <div className="fh-kotak" style={{ "--n": k.kolom } as CSSProperties}>
                {k.options.map(([v, label]) => (
                  <button key={v} type="button" aria-pressed={k.value === v} onClick={() => k.onChange(k.value === v ? "" : v)}>{label}</button>
                ))}
              </div>
            </section>
          ))}
        </div>
        <footer>
          <button type="button" className="fh-utama" onClick={onClose}>
            {total > 0 ? `Lihat ${total} produk` : "Tidak ada yang cocok"}
          </button>
        </footer>
      </div>
    </div>
  );
}
