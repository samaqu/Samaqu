"use client";

import Image from "next/image";
import { useState } from "react";
import cfImageLoader from "@/lib/cf-image-loader";
import { toImgUrl } from "@/lib/image-url";

/**
 * Foto publik yang dirender lewat `next/image` dengan loader Cloudflare
 * (`img.samaqu.id/cdn-cgi/image/...`, bukan Vercel). Gagal → coba URL asli sekali → blok abu.
 * Parent WAJIB `relative` karena komponen ini memakai `fill`.
 *
 * Kalau `src` kosong atau gagal dimuat, yang tampil blok abu (opsional dengan label),
 * bukan kotak kosong tanpa keterangan.
 */
export default function PublicPhoto({
  src,
  alt,
  sizes,
  priority = false,
  className = "object-cover",
  style,
  fallbackLabel,
  onLoad,
}: {
  src: string;
  alt: string;
  sizes: string;
  priority?: boolean;
  className?: string;
  style?: React.CSSProperties;
  fallbackLabel?: string;
  onLoad?: (event: React.SyntheticEvent<HTMLImageElement>) => void;
}) {
  // 0 = lewat Cloudflare (loader), 1 = fallback ke URL asli tanpa transformasi, 2 = gagal total.
  const [stage, setStage] = useState<0 | 1 | 2>(0);

  if (!src || stage === 2) {
    return (
      <div
        className={`absolute inset-0 grid place-items-center bg-[#f5f5f4] ${
          fallbackLabel ? "p-2 text-center" : ""
        }`}
      >
        {fallbackLabel ? (
          <span className="text-[11px] font-medium leading-snug text-neutral-500">{fallbackLabel}</span>
        ) : null}
      </div>
    );
  }

  return (
    <Image
      src={stage === 0 ? src : toImgUrl(src)}
      loader={stage === 0 ? cfImageLoader : undefined}
      unoptimized={stage === 1}
      alt={alt}
      fill
      sizes={sizes}
      /* Next 16 hanya mengizinkan quality bawaan config (75). */
      quality={75}
      priority={priority}
      className={className}
      style={style}
      onLoad={onLoad}
      onError={() => setStage((s) => (s === 0 ? 1 : 2))}
    />
  );
}
