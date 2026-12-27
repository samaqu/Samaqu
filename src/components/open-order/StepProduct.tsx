"use client";

/**
 * Langkah 2 — detail produk. Tampilannya mengikuti **halaman detail produk di Katalog**
 * (`src/app/[locale]/(customer)/katalog/[id]/page.tsx`): grid dua kolom (galeri di kiri, info
 * di kanan), galeri aspect 3/4 dengan panah + titik + thumbnail, eyebrow "Detail Produk", judul
 * serif dengan aksen gold, chip series/warna/ukuran, kartu harga Create Your Price dengan
 * quick-pick, deskripsi, dan accordion info.
 *
 * Bedanya cuma aksi bawahnya: di sini "Tambah ke Pesanan" (masuk keranjang Open Order), bukan
 * Keranjang / WhatsApp.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { Bell, ChevronDown, ChevronLeft, ChevronRight, Info, Minus, Plus } from "lucide-react";
import { colorMap } from "@/lib/katalog-data";
import { toImgUrl, toLegacyUrl } from "@/lib/image-url";
import { openOrderGallery, openOrderImage } from "@/lib/open-order-catalog";
import { OPEN_ORDER_SIZES } from "@/lib/open-order-config";
import {
  findOpenOrderProduct,
  openOrderColorLabel,
  openOrderVariantFor,
  type OpenOrderProduct,
} from "@/lib/open-order-offering";
import { useSafeLocale } from "@/lib/safe-i18n";
import { seriesInfo } from "@/lib/series-info";
import type { ProductDraft } from "./types";
import RemindForm from "./RemindForm";
import Countdown, { type OpenOrderPhase } from "./Countdown";
import { ProductPhoto } from "./StepCart";

/** Format harga sama dengan halaman detail Katalog ("Rp 329.000"). */
const rupiah = (value: number) => "Rp " + Math.round(value).toLocaleString("id-ID");

/** Deskripsi cadangan per kategori — sama dengan `getDescription()` di halaman katalog. */
const DESCRIPTION_BY_CATEGORY: Record<string, string> = {
  Thobe: "Thobe premium dengan bahan pilihan yang adem dan nyaman. Potongan presisi, jahitan rapi, cocok untuk ibadah maupun acara istimewa. Tersedia dalam berbagai pilihan kain dan warna.",
  Kandora: "Kandora berkualitas dengan bahan ringan dan potongan yang elegan. Nyaman dipakai sehari-hari maupun untuk acara formal.",
  Koko: "Baju Koko dengan desain modern dan bahan premium. Nyaman untuk shalat maupun kegiatan sehari-hari.",
  Vest: "Vest elegan dengan potongan yang presisi. Cocok dipadukan dengan thobe atau koko untuk tampilan lebih berkelas.",
  Kabak: "Kabak premium dengan kualitas terbaik. Tersedia dalam berbagai pilihan.",
  "Cover & Hanger": "Cover dan hanger premium untuk menjaga busana tetap rapi dan terlindungi.",
};

/** Accordion info — sama seperti blok "Detail bahan / Panduan ukuran / Pengiriman" di katalog. */
function InfoAccordionItem({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg overflow-hidden" style={{ background: "rgba(0,0,0,.03)", border: "1px solid rgba(0,0,0,.15)" }}>
      <button type="button" onClick={() => setOpen((o) => !o)} className="w-full flex items-center justify-between gap-3 px-4 py-3.5 text-left">
        <span className="text-[13px] font-medium font-ui" style={{ color: "var(--espresso)" }}>{title}</span>
        <ChevronDown size={16} strokeWidth={1.5} className="shrink-0 transition-transform duration-300" style={{ color: "var(--stone)", transform: open ? "rotate(180deg)" : "none" }} />
      </button>
      {open && (
        <div className="px-4 pb-3.5">
          <p className="text-[12.5px] leading-relaxed font-ui" style={{ color: "var(--stone)" }}>{children}</p>
        </div>
      )}
    </div>
  );
}

export default function StepProduct({
  draft,
  products,
  phase,
  countdownTarget,
  endInfo,
  onChange,
  onAdd,
  reminder,
  onReminder,
  kabakPrice,
}: {
  draft: ProductDraft;
  products: OpenOrderProduct[];
  /** Fase event: `upcoming` (belum dibuka) / `live` (dibuka) / `ended` (selesai). */
  phase: OpenOrderPhase;
  /** Batas hitung mundur (epoch ms) — dipakai di dalam tombol terkunci. */
  countdownTarget: number | null;
  /** "22 Okt 2026 · 23.59 WIB" — dipakai di pil timer saat event sudah berakhir. */
  endInfo?: string;
  onChange: (patch: Partial<ProductDraft>) => void;
  onAdd: (line: ProductDraft) => void;
  /** Nomor tersamar "Kabari saya" yang sudah tersimpan; kosong = belum. */
  reminder: string;
  onReminder: (maskedPhone: string) => void;
  /** Harga kabak di katalog; kosong = kabak tidak sedang dijual, tautannya tidak ditampilkan. */
  kabakPrice?: number;
}) {
  const product = findOpenOrderProduct(products, draft.productId);
  const series = product?.series.find((option) => option.name === draft.series) ?? null;
  const variant = product ? openOrderVariantFor(product, draft.color, series?.name ?? null) : undefined;

  // Ukuran dari varian warna/series terpilih; daftar statis cuma cadangan (data varian kosong).
  const sizes = variant && variant.sizes.length > 0 ? variant.sizes : [...OPEN_ORDER_SIZES];
  const cypEnabled = product?.cypEnabled ?? false;
  const minimum = series?.price ?? product?.minimumPrice ?? 0;

  const [price, setPrice] = useState(draft.price);
  const [photo, setPhoto] = useState(0);
  const [remindSignal, setRemindSignal] = useState(0);
  const locale = useSafeLocale();
  // Video: tampilkan poster + tombol play dulu (sama seperti halaman katalog), supaya
  // tidak ada kotak hitam saat frame video belum ter-paint.
  const [playing, setPlaying] = useState(false);
  /**
   * Percobaan muat video: 0 = host gambar (img.samaqu.id), 1 = host lama (fallback
   * sekali), 2 = sudah gagal dua kali → kembali ke poster. Tidak ada retry otomatis
   * berulang; angka ini direset saat slide media berganti.
   */
  const [videoAttempt, setVideoAttempt] = useState<0 | 1 | 2>(0);

  const gallery = product ? openOrderGallery(product, draft.color, series?.name ?? null) : [];
  const activePhoto = Math.min(photo, Math.max(gallery.length - 1, 0));
  const currentMedia = gallery[activePhoto] ?? null;
  /** Foto cover video — foto pertama galeri; tidak pernah URL video. */
  const videoPoster = product ? openOrderImage(product, draft.color, series?.name ?? null) : "";

  // Produk/warna/series berganti → harga & foto ikut menyesuaikan.
  useEffect(() => {
    setPrice(draft.price);
    setPhoto(0);
    setPlaying(false);
    setVideoAttempt(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.productId, draft.color, series?.name]);

  // Slide media berganti → video berikutnya mulai lagi dari host gambar (bukan sisa fallback).
  useEffect(() => {
    setVideoAttempt(0);
  }, [currentMedia?.src]);

  // Ukuran terpilih harus tetap ada di varian yang baru.
  useEffect(() => {
    if (sizes.includes(draft.size)) return;
    onChange({ size: sizes.includes("M") ? "M" : sizes[0] ?? "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.productId, draft.color, series?.name, sizes.join("|")]);

  if (!product) return null;

  const colorLabel = openOrderColorLabel(product, draft.color);
  // Stok ukuran yang sedang dipilih — sama seperti halaman detail Katalog: 0 = Habis, ≤ 5 = Stok
  // Menipis, selain itu Tersedia. `null` = stok ukuran tidak diketahui (tidak diblokir; server tetap
  // memeriksa lagi saat pesanan dikirim).
  const sizeStockValue = variant?.sizeStock?.[draft.size];
  const stockNow = typeof sizeStockValue === "number" ? sizeStockValue : null;
  const isOutOfStock = stockNow === 0;
  const finalPrice = cypEnabled ? (price >= minimum ? price : minimum) : minimum;
  const priceTooLow = cypEnabled && price < minimum;
  const lineTotal = finalPrice * draft.quantity;
  const info = seriesInfo(product.category, series?.name);
  const description = product.description || info?.description || DESCRIPTION_BY_CATEGORY[product.category] || "";

  function handlePriceInput(raw: string) {
    const digits = raw.replace(/[^0-9]/g, "");
    const value = digits ? parseInt(digits, 10) : 0;
    setPrice(value);
    if (value >= minimum) onChange({ price: value });
  }

  function handleAdd() {
    if (priceTooLow || isOutOfStock || phase !== "live") return;
    onAdd({ ...draft, price: finalPrice, series: series?.name ?? "" });
  }

  return (
    <>
    <div className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-10 lg:gap-14">
      {/* ── Galeri ── */}
      <div>
        <div className="relative w-full aspect-[3/4] rounded-3xl overflow-hidden" style={{ background: "#e5e5e5" }}>
          <div className="absolute inset-0" style={{ background: "linear-gradient(135deg,rgba(232,223,209,.5),rgba(0,0,0,.28))" }} />
          {currentMedia?.type === "video" ? (
            playing ? (
              <video
                key={`${currentMedia.src}-${videoAttempt}`}
                src={videoAttempt === 0 ? toImgUrl(currentMedia.src) : toLegacyUrl(currentMedia.src)}
                loop
                playsInline
                autoPlay
                preload="auto"
                onClick={() => setPlaying(false)}
                onError={() => {
                  // Coba host lama SEKALI; gagal lagi → balik ke poster + tombol play.
                  if (videoAttempt === 0) {
                    setVideoAttempt(1);
                  } else {
                    setVideoAttempt(2);
                    setPlaying(false);
                  }
                }}
                className="absolute inset-0 w-full h-full object-cover cursor-pointer"
              />
            ) : (
              <>
                <ProductPhoto
                  key={`poster-${videoPoster}`}
                  src={videoPoster}
                  name={product.name}
                  alt={`${product.name} ${colorLabel}${series ? ` — ${series.name}` : ""}`}
                  sizes="(max-width: 768px) 100vw, 560px"
                  priority={activePhoto === 0}
                  className="object-contain"
                />
                <button
                  type="button"
                  onClick={() => setPlaying(true)}
                  aria-label="Putar video"
                  className="absolute inset-0 z-10 flex items-center justify-center"
                  style={{ background: "rgba(0,0,0,.08)" }}
                >
                  <span
                    className="w-14 h-14 sm:w-16 sm:h-16 rounded-full grid place-items-center transition-transform hover:scale-110"
                    style={{ background: "#ffffff", backdropFilter: "blur(8px)" }}
                  >
                    <svg width="24" height="24" viewBox="0 0 24 24" className="ml-1" aria-hidden>
                      <path d="M8 5v14l11-7z" fill="#000000" />
                    </svg>
                  </span>
                </button>
              </>
            )
          ) : (
            <ProductPhoto
              key={currentMedia?.src ?? "kosong"}
              src={currentMedia?.src ?? ""}
              name={product.name}
              alt={`${product.name} ${colorLabel}${series ? ` — ${series.name}` : ""}`}
              sizes="(max-width: 768px) 100vw, 560px"
              priority={activePhoto === 0}
              className="object-contain"
            />
          )}
          {gallery.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => setPhoto((i) => (i - 1 + gallery.length) % gallery.length)}
                aria-label="Foto sebelumnya"
                className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full flex items-center justify-center transition-all duration-200 hover:scale-105 z-10"
                style={{ background: "rgba(248,246,242,.85)", backdropFilter: "blur(6px)" }}
              >
                <ChevronLeft size={18} style={{ color: "var(--espresso)" }} />
              </button>
              <button
                type="button"
                onClick={() => setPhoto((i) => (i + 1) % gallery.length)}
                aria-label="Foto berikutnya"
                className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full flex items-center justify-center transition-all duration-200 hover:scale-105 z-10"
                style={{ background: "rgba(248,246,242,.85)", backdropFilter: "blur(6px)" }}
              >
                <ChevronRight size={18} style={{ color: "var(--espresso)" }} />
              </button>
            </>
          )}
        </div>

        {/* Titik navigasi */}
        {gallery.length > 1 && (
          <div className="flex justify-center gap-1.5 mt-3">
            {gallery.map((item, i) => (
              <button
                key={item.src}
                type="button"
                onClick={() => setPhoto(i)}
                aria-label={`Media ${i + 1}`}
                className="rounded-full transition-all duration-300"
                style={{ background: i === activePhoto ? "var(--gold)" : "rgba(0,0,0,.4)", width: i === activePhoto ? 16 : 6, height: 6 }}
              />
            ))}
          </div>
        )}

        {/* Thumbnail */}
        {gallery.length > 1 && (
          <div className="hidden md:grid mt-4 grid-cols-4 gap-2">
            {gallery.map((item, i) => (
              <button
                key={item.src}
                type="button"
                onClick={() => setPhoto(i)}
                aria-label={`Media ${i + 1}`}
                className="relative aspect-square rounded-lg overflow-hidden bg-[#f5f5f4] transition-all duration-200"
                style={{ boxShadow: i === activePhoto ? "0 0 0 2px var(--espresso)" : "0 0 0 1px rgba(0,0,0,.3)" }}
              >
                {item.type === "video" ? (
                  <>
                    {/* Thumbnail video memakai poster foto (bukan elemen video) + ikon play. */}
                    <ProductPhoto
                      key={`thumb-poster-${videoPoster}`}
                      src={videoPoster}
                      name={product.name}
                      sizes="130px"
                    />
                    <span className="absolute inset-0 grid place-items-center" style={{ background: "rgba(0,0,0,.28)" }}>
                      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
                        <path d="M8 5v14l11-7z" fill="#fff" />
                      </svg>
                    </span>
                  </>
                ) : (
                  <ProductPhoto
                    key={`thumb-${item.src}`}
                    src={item.src}
                    name={product.name}
                    sizes="130px"
                  />
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ── Info ── */}
      <div>
        <p className="text-[10px] md:text-[11px] tracking-[0.28em] uppercase font-ui mb-2 md:mb-3" style={{ color: "var(--gold)" }}>
          Detail Produk
        </p>
        <h2 className="text-[1.5rem] sm:text-[1.8rem] md:text-[2rem] lg:text-[2.2rem] font-semibold leading-tight mb-1.5 md:mb-2" style={{ fontFamily: "var(--font-cormorant), Georgia, serif", color: "var(--espresso)" }}>
          {product.name}
          {product.kain ? (
            <span style={{ color: "var(--gold)" }}> — Kain {product.kain}</span>
          ) : series ? (
            <span style={{ color: "var(--gold)" }}> — {series.name}</span>
          ) : colorLabel ? (
            <span style={{ color: "var(--gold)" }}> — {colorLabel}</span>
          ) : null}
        </h2>
        <p className="text-[13px] font-ui mb-5 md:mb-6" style={{ color: "var(--stone)" }}>
          {product.kain && (
            <>
              Jenis kain <span style={{ color: "var(--gold)" }}>{product.kain}</span>
              {" · "}
            </>
          )}
          <span style={{ color: "var(--gold)" }}>{product.category}</span>
          <span>{product.weight ? ` · ${product.weight >= 1000 ? (product.weight / 1000).toFixed(1) + " kg" : product.weight + " g"}` : " · ready stock"}</span>
        </p>

        {/* Pil timer (ala mockup) — disembunyikan saat event belum dibuka, karena saat itu
            timernya sudah ada di dalam tombol "Tambah ke Pesanan". */}
        {phase !== "upcoming" && (
          <div className="mb-6">
            <Countdown target={countdownTarget} phase={phase} variant="pill" endInfo={endInfo} />
          </div>
        )}

        {/* Series — hanya produk yang punya series (mis. Thobe) */}
        {product.series.length > 0 && (
          <div className="mb-6">
            <p className="text-[10px] tracking-[0.1em] md:text-[10.5px] md:tracking-[0.18em] uppercase text-[var(--muted)] mb-2.5">Pilih Series</p>
            <div className="grid grid-cols-2 gap-2 md:flex md:flex-wrap md:gap-2">
              {product.series.map((option) => {
                const active = option.name === series?.name;
                return (
                  <button
                    key={option.name}
                    type="button"
                    onClick={() => onChange({ series: option.name, price: option.price })}
                    className="flex flex-col items-start gap-1 px-3 py-2.5 md:inline-flex md:flex-row md:items-center md:justify-between md:gap-1.5 md:px-3.5 md:py-2 rounded-lg text-[11px] md:text-[12.5px] transition"
                    style={{
                      background: active ? "var(--espresso)" : "var(--cream-bright)",
                      color: active ? "var(--cream)" : "var(--coffee)",
                      border: `1px solid ${active ? "var(--espresso)" : "rgba(0,0,0,.3)"}`,
                    }}
                  >
                    <span className="font-medium">{option.name}</span>
                    <span className="ml-1.5" style={{ color: active ? "rgba(248,245,241,.75)" : "var(--gold)" }}>
                      mulai dari {rupiah(option.price)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Warna */}
        {product.colors.length > 0 && product.colors.some((c) => c && c !== "default") && (
          <div className="mb-6">
            <p className="text-[10px] tracking-[0.1em] md:text-[11px] md:tracking-[0.12em] uppercase font-ui font-medium mb-2.5 md:mb-3" style={{ color: "var(--espresso)" }}>
              Pilih Warna
            </p>
            <div className="flex flex-wrap gap-1.5 md:gap-2">
              {product.colors.map((color) => {
                const variant = openOrderVariantFor(product, color);
                const stock = variant?.stock ?? 0;
                const habis = stock === 0;
                return (
                  <button
                    key={color}
                    type="button"
                    onClick={() => onChange({ color })}
                    disabled={habis}
                    title={habis ? "Stok habis" : stock <= 5 ? "Stok terbatas" : "Tersedia"}
                    className="flex items-center gap-1.5 md:gap-2 px-2.5 md:px-3 py-1.5 md:py-2 text-[11px] md:text-[12px] font-ui rounded-sm transition-all duration-200 disabled:cursor-not-allowed"
                    style={{
                      background: color === draft.color ? "var(--espresso)" : "transparent",
                      color: color === draft.color ? "var(--cream)" : "var(--coffee)",
                      border: `1px solid ${color === draft.color ? "var(--espresso)" : "rgba(0,0,0,.3)"}`,
                      opacity: habis && color !== draft.color ? 0.55 : 1,
                    }}
                  >
                    <span
                      className="w-2.5 h-2.5 md:w-3 md:h-3 rounded-full shrink-0"
                      style={{ background: colorMap[color] || "#ccc", border: "1px solid rgba(0,0,0,.1)" }}
                    />
                    {/* Angka stok & label "Habis" sengaja tidak ditampilkan. Status habis masih
                        terbaca dari chip yang meredup + tidak bisa diklik, dan dari `title`. */}
                    {openOrderColorLabel(product, color)}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Ukuran */}
        <div className="mb-6">
          <p className="text-[10px] tracking-[0.1em] md:text-[10.5px] md:tracking-[0.18em] uppercase text-[var(--muted)] mb-2.5">Pilih Ukuran</p>
          <div className="flex flex-wrap gap-1.5 md:gap-2">
            {sizes.map((size) => (
              <button
                key={size}
                type="button"
                onClick={() => onChange({ size })}
                className="w-10 h-10 md:w-auto md:h-auto flex items-center justify-center md:px-4 md:py-2 rounded-sm md:rounded-lg text-[12px] md:text-[12.5px] transition"
                style={{
                  background: size === draft.size ? "var(--espresso)" : "var(--cream-bright)",
                  color: size === draft.size ? "var(--cream)" : "var(--coffee)",
                  border: `1px solid ${size === draft.size ? "var(--espresso)" : "rgba(0,0,0,.3)"}`,
                }}
              >
                {size}
              </button>
            ))}
          </div>
        </div>

        {/* Kartu harga — gaya Open Order: Harga Minimum + input harga bebas (Create Your Price).
            Quick-pick ala katalog sengaja TIDAK dipakai di sini. */}
        <div className="mb-6 md:mb-8 rounded-2xl p-5 md:p-6" style={{ background: "var(--cream-bright)", border: "1px solid rgba(0,0,0,.25)" }}>
          {cypEnabled ? (
            <div>
              <p className="text-[10px] md:text-[11px] tracking-[0.1em] uppercase font-ui mb-1" style={{ color: "var(--stone)" }}>Harga Minimum</p>
              <p className="text-[1.3rem] md:text-[20px] font-ui font-semibold mb-1" style={{ color: "var(--gold)" }}>
                {rupiah(minimum)}
              </p>
              <p className="text-[12px] font-ui" style={{ color: "var(--stone)" }}>
                Create Your Price — pilih harga terbaikmu{series ? ` untuk series ${series.name}` : ""}.
              </p>
              <div className="mt-3 flex items-center gap-2 rounded-lg bg-white px-4 py-3" style={{ border: "1px solid rgba(0,0,0,.35)" }}>
                <span className="text-[13.5px] font-semibold" style={{ color: "var(--stone)" }}>Rp</span>
                <input
                  value={price ? price.toLocaleString("id-ID") : ""}
                  onChange={(e) => handlePriceInput(e.target.value)}
                  inputMode="numeric"
                  aria-label="Harga pilihanmu"
                  placeholder={minimum.toLocaleString("id-ID")}
                  className="w-full bg-transparent text-[15px] font-semibold tabular-nums outline-none"
                  style={{ color: "var(--espresso)" }}
                />
              </div>
              {priceTooLow && (
                <p className="mt-2 text-[11.5px] leading-relaxed" style={{ color: "#e74c3c" }}>
                  Harga minimum{series ? ` untuk series ${series.name}` : ""} adalah {rupiah(minimum)}.
                </p>
              )}
            </div>
          ) : (
            <div>
              <p className="text-[10px] md:text-[11px] tracking-[0.1em] uppercase font-ui mb-1" style={{ color: "var(--stone)" }}>Harga</p>
              <p className="text-[1.3rem] md:text-[20px] font-ui font-semibold" style={{ color: "var(--gold)" }}>
                {rupiah(minimum)}
              </p>
            </div>
          )}
          <div className="mt-3">
            {stockNow === 0 ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-ui font-medium px-2.5 py-1 rounded-full" style={{ background: "#fde8e8", color: "#c0392b" }}>Habis</span>
            ) : stockNow !== null && stockNow <= 5 ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-ui font-medium px-2.5 py-1 rounded-full" style={{ background: "#fef3cd", color: "#856404" }}>Stok Menipis</span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] font-ui font-medium px-2.5 py-1 rounded-full" style={{ background: "#e7ecdf", color: "#5b6b45" }}>Tersedia</span>
            )}
          </div>
        </div>

        {info && (
          <ul className="mb-3 flex flex-wrap gap-2">
            {info.points.map((point) => (
              <li key={point} className="rounded-full border border-black/15 bg-white px-3 py-1.5 text-[12.5px] font-ui font-medium" style={{ color: "var(--espresso)" }}>
                {point}
              </li>
            ))}
          </ul>
        )}
        {description && (
          <p className="text-[14.5px] md:text-[15px] leading-relaxed font-ui mb-5" style={{ color: "rgba(0,0,0,.8)" }}>
            {description}
          </p>
        )}
        {product.category === "Thobe" && (
          <div className="mb-5 md:mb-8 flex gap-3 rounded-2xl border border-black/15 bg-white p-4 font-ui" style={{ color: "var(--espresso)" }}>
            <Info size={20} strokeWidth={1.8} className="mt-0.5 shrink-0" aria-hidden />
            <div className="min-w-0 text-[13.5px] leading-relaxed">
              <p className="text-[14.5px] font-semibold">Kabak dijual terpisah</p>
              <p className="mt-0.5" style={{ color: "rgba(0,0,0,.7)" }}>
                Kabak adalah kancing manset untuk mempercantik ujung lengan. Harga di atas belum termasuk kabak.
              </p>
              {kabakPrice ? (
                <Link href={`/${locale}/katalog/kabak`} className="mt-1 inline-flex min-h-9 items-center font-semibold !underline underline-offset-4">
                  Lihat pilihan kabak, {rupiah(kabakPrice)}
                </Link>
              ) : null}
            </div>
          </div>
        )}

        <div className="h-px mb-5 md:mb-7" style={{ background: "rgba(0,0,0,.2)" }} />

        {/* Jumlah */}
        <div className="flex items-center justify-between mb-5 md:mb-8">
          <p className="text-[11px] sm:text-[12px] tracking-[0.12em] uppercase font-ui font-medium" style={{ color: "var(--espresso)" }}>Jumlah</p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onChange({ quantity: Math.max(1, draft.quantity - 1) })}
              className="w-9 h-9 flex items-center justify-center rounded-sm transition-all duration-200 hover:scale-105"
              style={{ border: "1px solid rgba(0,0,0,.3)", color: "var(--espresso)" }}
              aria-label="Kurangi jumlah"
            >
              <Minus size={14} />
            </button>
            <span className="w-8 text-center text-sm font-ui font-medium" style={{ color: "var(--espresso)" }}>{draft.quantity}</span>
            <button
              type="button"
              onClick={() => onChange({ quantity: draft.quantity + 1 })}
              className="w-9 h-9 flex items-center justify-center rounded-sm transition-all duration-200 hover:scale-105"
              style={{ border: "1px solid rgba(0,0,0,.3)", color: "var(--espresso)" }}
              aria-label="Tambah jumlah"
            >
              <Plus size={14} />
            </button>
          </div>
        </div>

        {/* Total + aksi — desktop & tablet (mobile pakai bar sticky di bawah) */}
        <div className="hidden md:block">
          <div className="flex items-end justify-between mb-4">
            <span className="text-[11px] sm:text-[12px] tracking-[0.12em] uppercase font-ui font-medium" style={{ color: "var(--espresso)" }}>
              Total ({draft.quantity} pcs)
            </span>
            <span className="text-[1.25rem] font-ui font-semibold tabular-nums" style={{ color: "var(--gold)" }}>
              {rupiah(lineTotal)}
            </span>
          </div>

          {/* Event belum dibuka → tombolnya berubah jadi hitung mundur (gaya mockup):
              latar shimmer gelap + ikon kunci + "SEGERA DIBUKA" + timer DI DALAM tombol.
              Event sudah berakhir → tombol abu "OPEN ORDER DITUTUP". */}
          {phase === "upcoming" ? (
            <>
              <div className="oo-shimmer flex w-full cursor-not-allowed items-center justify-center rounded-sm py-4 text-white">
                <Countdown target={countdownTarget} phase={phase} variant="inline" />
              </div>
              <p className="mt-2.5 text-center text-[11.5px] leading-relaxed" style={{ color: "var(--stone)" }}>
                Tombol pesanan aktif otomatis saat Open Order dimulai.
              </p>
            </>
          ) : phase === "ended" ? (
            <p className="text-center text-[13px] leading-relaxed" style={{ color: "var(--stone)" }}>
              Periode ini sudah berakhir. Mau dikabari saat dibuka lagi?
            </p>
          ) : (
            <button
              type="button"
              onClick={handleAdd}
              disabled={priceTooLow || isOutOfStock}
              className="w-full flex items-center justify-center gap-2.5 py-4 rounded-sm text-[12px] tracking-[0.08em] uppercase font-ui font-semibold transition-all duration-300 hover:scale-[1.01] hover:shadow-lg disabled:opacity-40 disabled:hover:scale-100"
              style={{ background: "var(--espresso)", color: "white", boxShadow: "0 8px 28px -8px rgba(0,0,0,.35)" }}
            >
              {isOutOfStock ? "Stok Habis" : "Tambah ke Pesanan"}
            </button>
          )}
        </div>

        {phase !== "live" && (
          <div className="mt-5 md:mt-4">
            <RemindForm
              tone="light"
              saved={reminder}
              onSaved={onReminder}
              productId={draft.productId}
              label="Kabari Saya Saat Dibuka"
              openSignal={remindSignal}
            />
          </div>
        )}

        {/* Info tambahan */}
        <div className="mt-5 md:mt-7 space-y-2.5">
          <InfoAccordionItem title="Detail bahan & perawatan">
            Kain premium dengan sirkulasi udara baik, tidak menerawang, dan jatuh rapi. Cuci dengan air dingin, setrika suhu sedang, jangan gunakan pemutih.
          </InfoAccordionItem>
          <InfoAccordionItem title="Panduan ukuran">
            Tersedia ukuran S–XXL. Ukur lingkar dada dan panjang badan, lalu sesuaikan dengan tabel ukuran. Ragu? Chat kami via WhatsApp.
          </InfoAccordionItem>
          <InfoAccordionItem title="Pengiriman & pengembalian">
            Dikirim 1–2 hari kerja setelah pembayaran. Salah ukuran bisa ditukar maksimal 7 hari setelah barang diterima.
          </InfoAccordionItem>
        </div>
      </div>
    </div>

    {/* ── Bar aksi sticky (mobile) ──
        Mengikuti wireframe needmcp "orange-food-details" (Sticky Bottom CTA Bar): bar putih
        translucent menempel di dasar layar, total di kiri, tombol pill di kanan. Versi desktop
        tetap pakai tombol lebar di atas (blok `hidden md:block`). */}
    {/* Selama langkah produk terbuka, nav bawah toko disembunyikan (bar aksi ini menggantikannya),
        sama seperti halaman detail produk. Langkah lain di Open Order tetap menampilkan nav. */}
    <style>{`@media (max-width: 767px) { nav[aria-label="Navigasi bawah"] { display: none !important; } }`}</style>
    <div
      className="md:hidden fixed bottom-0 inset-x-0 z-40"
      style={{ background: "rgba(255,255,255,.95)", backdropFilter: "blur(8px)", borderTop: "1px solid rgba(0,0,0,.12)" }}
    >
      {phase === "upcoming" ? (
        /* Terkunci: bar sticky jadi satu blok — total di atas, tombol hitung mundur full
           width di bawahnya (gaya app native: satu aksi utama yang jelas, bukan dua
           tombol terpisah yang bikin sempit). Latar shimmer = gaya mockup. */
        <div className="px-5 pt-3.5" style={{ paddingBottom: "calc(0.9rem + env(safe-area-inset-bottom))" }}>
          <div className="mb-2.5 flex items-baseline justify-between gap-3">
            <span className="text-[10px] font-ui font-bold uppercase tracking-[0.08em]" style={{ color: "var(--stone)" }}>
              Total
            </span>
            <span className="text-[19px] font-ui font-extrabold leading-none tabular-nums" style={{ color: "var(--gold)" }}>
              {rupiah(lineTotal)}
            </span>
          </div>
          <div className="oo-shimmer flex h-12 w-full cursor-not-allowed items-center justify-center rounded-full text-white">
            <Countdown target={countdownTarget} phase={phase} variant="inline" />
          </div>
        </div>
      ) : phase === "ended" ? (
        <div className="px-5 pt-3.5" style={{ paddingBottom: "calc(0.9rem + env(safe-area-inset-bottom))" }}>
          <div className="mb-2.5 flex items-baseline justify-between gap-3">
            <span className="text-[10px] font-ui font-bold uppercase tracking-[0.08em]" style={{ color: "var(--stone)" }}>
              Total
            </span>
            <span className="text-[19px] font-ui font-extrabold leading-none tabular-nums" style={{ color: "var(--gold)" }}>
              {rupiah(lineTotal)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setRemindSignal((n) => n + 1)}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-full text-[14px] font-ui font-bold transition active:scale-[.98]"
            style={{ background: "var(--espresso)", color: "white" }}
          >
            <Bell size={16} strokeWidth={2} aria-hidden />
            {reminder ? "Nomormu sudah tersimpan" : "Kabari Saya Saat Dibuka"}
          </button>
        </div>
      ) : (
        <div
          className="flex items-center justify-between gap-4 px-6 pt-4"
          style={{ paddingBottom: "calc(1rem + env(safe-area-inset-bottom))" }}
        >
          <div className="min-w-0">
            <p className="text-[10px] font-ui font-bold uppercase tracking-[0.08em]" style={{ color: "var(--stone)" }}>
              Total
            </p>
            <p className="text-[20px] font-ui font-extrabold leading-none tabular-nums" style={{ color: "var(--gold)" }}>
              {rupiah(lineTotal)}
            </p>
          </div>
          <button
            type="button"
            onClick={handleAdd}
            disabled={priceTooLow || isOutOfStock}
            className="shrink-0 h-12 px-6 rounded-full text-[14px] font-ui font-bold transition-all duration-300 active:scale-[.98] disabled:opacity-40"
            style={{ background: "var(--espresso)", color: "white" }}
          >
            {isOutOfStock ? "Stok Habis" : "Tambah ke Pesanan"}
          </button>
        </div>
      )}
    </div>

    {/* Ruang bawah supaya isi terakhir tidak ketutup bar sticky (mobile). */}
    <div className="md:hidden h-24" aria-hidden="true" />
    </>
  );
}
