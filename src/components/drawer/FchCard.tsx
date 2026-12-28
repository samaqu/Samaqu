"use client";

import s from "./drawer-menu.module.css";

/** Titik kuota dibatasi supaya tetap terbaca kalau total kuotanya besar. */
const MAX_TICKS = 15;

/**
 * Kartu program "Gratis Cover Hanger" di drawer mobile, bergaya kupon: foto produk dan harga di atas garis sobek,
 * sisa kuota dan tombol di bawahnya.
 *
 * Foto bergoyang pelan hanya saat `animating` true (drawer terbuka); `prefers-reduced-motion` dimatikan lewat CSS.
 */
export default function FchCard({
  href,
  eyebrow,
  titlePre,
  titleAccent,
  priceBefore,
  priceFree,
  quota,
  cta,
  animating,
  onNavigate,
}: {
  href: string;
  eyebrow: string;
  titlePre: string;
  titleAccent: string;
  priceBefore: string;
  priceFree: string;
  /** Sisa kuota + teksnya ("Tinggal 7 dari 15"); null kalau kuota tidak tersedia. */
  quota: { left: number; total: number; text: string } | null;
  cta: string;
  animating: boolean;
  onNavigate: () => void;
}) {
  const ticks = quota ? Math.min(quota.total, MAX_TICKS) : 0;
  const filled = quota ? Math.ceil((quota.left / quota.total) * ticks) : 0;

  return (
    <a href={href} onClick={onNavigate} className={s.fchCard} data-anim={animating || undefined}>
      <span className={s.fchHead}>
        <span className={s.fchPhoto}>
          <img src="/promo/cover-hanger-kupon.webp" alt="" width={200} height={280} />
        </span>
        <span className={s.fchCopy}>
          <span className={s.fchEyebrow}>{eyebrow}</span>
          <span className={s.fchTitle}>
            {titlePre} {titleAccent}
          </span>
          <span className={s.fchPrice}>
            <s>{priceBefore}</s>
            <strong>{priceFree}</strong>
          </span>
        </span>
      </span>

      <span className={s.fchFoot}>
        {quota ? (
          <span className={s.fchQuota}>
            {quota.text}
            <span className={s.fchTicks} aria-hidden="true">
              {Array.from({ length: ticks }, (_, i) => (
                <i key={i} data-on={i < filled || undefined} />
              ))}
            </span>
          </span>
        ) : null}
        <span className={s.fchCta} data-grow={quota ? undefined : "1"}>
          {cta}
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </span>
      </span>
    </a>
  );
}
