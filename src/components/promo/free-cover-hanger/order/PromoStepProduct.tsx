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
import { ChevronDown, ChevronLeft, ChevronRight, Minus, Plus } from "lucide-react";
import { cloudinaryUrl } from "@/lib/cloudinary";
import { toImgUrl, toLegacyUrl } from "@/lib/image-url";
import PublicPhoto from "@/components/PublicPhoto";
import { colorMap } from "@/lib/katalog-data";
import { openOrderGallery } from "@/lib/open-order-catalog";
import { OPEN_ORDER_SIZES } from "@/lib/open-order-config";
import {
  findOpenOrderProduct,
  openOrderColorLabel,
  openOrderVariantFor,
  type OpenOrderProduct,
} from "@/lib/open-order-offering";
import type { ProductDraft } from "@/components/open-order/types";
import Countdown, { type OpenOrderPhase } from "@/components/open-order/Countdown";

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

export default function PromoStepProduct({
  draft,
  products,
  phase,
  countdownTarget,
  onChange,
  onAdd,
}: {
  draft: ProductDraft;
  products: OpenOrderProduct[];
  /** Fase event: `upcoming` (belum dibuka) / `live` (dibuka) / `ended` (selesai). */
  phase: OpenOrderPhase;
  /** Batas hitung mundur (epoch ms) — dipakai di dalam tombol terkunci. */
  countdownTarget: number | null;
  onChange: (patch: Partial<ProductDraft>) => void;
  onAdd: (line: ProductDraft) => void;
}) {
  const product = findOpenOrderProduct(products, draft.productId);
  const series = product?.series.find((option) => option.name === draft.series) ?? null;
  const variant = product ? openOrderVariantFor(product, draft.color, series?.name ?? null) : undefined;

  // Ukuran dari varian warna/series terpilih; daftar statis cuma cadangan (data varian kosong).
  const sizes = variant && variant.sizes.length > 0 ? variant.sizes : [...OPEN_ORDER_SIZES];
  /**
   * Promo Free Cover Hanger: harga SELALU dari katalog/series, tidak ada Create Your Price.
   * Karena itu `cypEnabled` dikunci `false` — akibatnya `finalPrice` = `minimum` (harga
   * series/katalog) dan blok input harga tidak dirender.
   *
   * `product.minimumPrice` SENGAJA tidak dipakai sebagai cadangan: di jalur Open Order nilai
   * itu berasal dari `open_order_minimum_price`, sehingga harga kampanye Open Order bocor ke
   * promo (mis. Kandora 329.000 padahal katalog 374.000). Cadangannya `product.price` (katalog).
   */
  const cypEnabled = false;
  const minimum = series?.price ?? product?.price ?? 0;

  const [price, setPrice] = useState(draft.price);
  const [photo, setPhoto] = useState(0);
  // Video: tampilkan poster + tombol play dulu (sama seperti halaman katalog), supaya
  // tidak ada kotak hitam saat frame video belum ter-paint.
  const [playing, setPlaying] = useState(false);
  /** 0 = host gambar (img.samaqu.id), 1 = host lama (fallback sekali). */
  const [videoAttempt, setVideoAttempt] = useState<0 | 1>(0);

  const gallery = product ? openOrderGallery(product, draft.color, series?.name ?? null) : [];
  const activePhoto = Math.min(photo, Math.max(gallery.length - 1, 0));
  const currentMedia = gallery[activePhoto] ?? null;
  /** Foto yang dipakai sebagai cover video — foto pertama di galeri. */
  const videoPoster = gallery.find((item) => item.type === "image")?.src ?? product?.image ?? "";

  /*
   * Rasio wadah galeri mengikuti FOTO ASLI, bukan dipaksa 3:4.
   * Sebelumnya wadah dikunci `aspect-[3/4]` sementara foto memakai `object-contain`,
   * sehingga foto yang rasionya beda tampil dengan ruang abu di kiri-kanan.
   * Rasio dibaca saat gambar termuat lalu dipakai sebagai `aspectRatio` wadah; sebelum
   * terbaca dipakai 3/4 sebagai cadangan supaya tidak ada lompatan layout.
   */
  const [mediaRatio, setMediaRatio] = useState<number | null>(null);
  useEffect(() => {
    setMediaRatio(null);
    // Slide media berganti → video berikutnya mulai lagi dari host gambar.
    setVideoAttempt(0);
  }, [currentMedia?.src]);
  const galleryAspect = mediaRatio ?? 3 / 4;

  // Produk/warna/series berganti → harga & foto ikut menyesuaikan.
  useEffect(() => {
    setPrice(draft.price);
    setPhoto(0);
    setPlaying(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.productId, draft.color, series?.name]);

  // Stok 0 = ukuran dimatikan (sama dengan katalog). Terisi lagi → otomatis bisa dipilih.
  const habis = (size: string) => variant?.sizeStock?.[size] === 0;
  const stok = variant?.sizeStock?.[draft.size];
  const stokHabis = habis(draft.size);

  // Ukuran terpilih harus ada di varian ini, dan pindah ke yang masih ada kalau habis.
  useEffect(() => {
    const ada = sizes.filter((size) => !habis(size));
    if (sizes.includes(draft.size) && (!stokHabis || ada.length === 0)) return;
    const pilihan = ada.length ? ada : sizes;
    onChange({ size: pilihan.includes("M") ? "M" : pilihan[0] ?? "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.productId, draft.color, series?.name, draft.size, stokHabis, sizes.join("|")]);

  if (!product) return null;

  const colorLabel = openOrderColorLabel(product, draft.color);
  const finalPrice = cypEnabled ? (price >= minimum ? price : minimum) : minimum;
  const priceTooLow = cypEnabled && price < minimum;
  const lineTotal = finalPrice * draft.quantity;
  const description = product.description || DESCRIPTION_BY_CATEGORY[product.category] || "";

  function handlePriceInput(raw: string) {
    const digits = raw.replace(/[^0-9]/g, "");
    const value = digits ? parseInt(digits, 10) : 0;
    setPrice(value);
    if (value >= minimum) onChange({ price: value });
  }

  function handleAdd() {
    if (priceTooLow || stokHabis || phase !== "live") return;
    onAdd({ ...draft, price: finalPrice, series: series?.name ?? "" });
  }

  return (
    <>
    <div className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-10 lg:gap-14">
      {/* ── Galeri ── */}
      <div>
        <div className="relative w-full rounded-3xl overflow-hidden" style={{ aspectRatio: galleryAspect, background: "#e5e5e5" }}>
          {/* Overlay gradasi tipis TIDAK dipakai lagi: ia memberi kesan "ruang" di tepi foto
              dan menggelapkan produk. Foto dibiarkan bersih sesuai aslinya. */}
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
                  // Coba host lama sekali; gagal lagi → balik ke poster, bukan kotak kosong.
                  if (videoAttempt === 0) setVideoAttempt(1);
                  else setPlaying(false);
                }}
                className="absolute inset-0 w-full h-full object-cover cursor-pointer"
              />
            ) : (
              <>
                <PublicPhoto
                  src={videoPoster ? cloudinaryUrl(videoPoster, { width: 1200 }) : ""}
                  alt={`${product.name} ${colorLabel}${series ? ` — ${series.name}` : ""}`}
                  sizes="(max-width: 768px) 100vw, 560px"
                  fallbackLabel={product.name}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                      setMediaRatio(img.naturalWidth / img.naturalHeight);
                    }
                  }}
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
            <PublicPhoto
              key={currentMedia?.src ?? "kosong"}
              src={currentMedia ? cloudinaryUrl(currentMedia.src, { width: 1200 }) : ""}
              alt={`${product.name} ${colorLabel}${series ? ` — ${series.name}` : ""}`}
              sizes="(max-width: 768px) 100vw, 560px"
              fallbackLabel={product.name}
              /* `object-cover` + wadah yang sudah mengikuti rasio foto = gambar memenuhi
                 kotak tanpa ruang kosong, dan tanpa terpotong (rasio wadah = rasio foto). */
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setMediaRatio(img.naturalWidth / img.naturalHeight);
                }
              }}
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
                className="relative aspect-square rounded-lg overflow-hidden transition-all duration-200"
                style={{ boxShadow: i === activePhoto ? "0 0 0 2px var(--espresso)" : "0 0 0 1px rgba(0,0,0,.3)" }}
              >
                {item.type === "video" ? (
                  <>
                    {/* Thumbnail video memakai poster foto (bukan elemen video) + ikon play. */}
                    <PublicPhoto
                      src={cloudinaryUrl(videoPoster || item.src, { width: 300 })}
                      alt=""
                      sizes="120px"
                    />
                    <span className="absolute inset-0 grid place-items-center" style={{ background: "rgba(0,0,0,.28)" }}>
                      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
                        <path d="M8 5v14l11-7z" fill="#fff" />
                      </svg>
                    </span>
                  </>
                ) : (
                  <PublicPhoto src={cloudinaryUrl(item.src, { width: 300 })} alt="" sizes="120px" />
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
                      {openOrderVariantFor(product, draft.color, option.name)?.stock === 0 ? "Habis" : `mulai dari ${rupiah(option.price)}`}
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
                    {openOrderColorLabel(product, color)}
                    <span
                      className="ml-0.5 text-[10px] font-semibold tabular-nums"
                      style={{ color: habis ? "#b91c1c" : color === draft.color ? "rgba(255,255,255,.8)" : "#6b8a5e" }}
                    >
                      {habis ? "Habis" : stock}
                    </span>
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
                disabled={habis(size)}
                title={habis(size) ? "Stok habis" : undefined}
                className="w-10 h-10 md:w-auto md:h-auto flex items-center justify-center md:px-4 md:py-2 rounded-sm md:rounded-lg text-[12px] md:text-[12.5px] transition disabled:cursor-not-allowed disabled:line-through disabled:opacity-35"
                style={{
                  background: size === draft.size && !habis(size) ? "var(--espresso)" : "var(--cream-bright)",
                  color: size === draft.size && !habis(size) ? "var(--cream)" : "var(--coffee)",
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
        </div>

        {description && (
          <p className="text-[13px] md:text-[15px] leading-relaxed font-ui mb-5 md:mb-8" style={{ color: "rgba(0,0,0,.8)" }}>
            {description}
          </p>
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
              disabled={typeof stok === "number" && draft.quantity >= stok}
              className="disabled:opacity-35 disabled:cursor-not-allowed w-9 h-9 flex items-center justify-center rounded-sm transition-all duration-200 hover:scale-105"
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
            <>
              <div
                className="flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-sm py-4 text-[12px] tracking-[0.08em] uppercase font-ui font-semibold"
                style={{ background: "rgba(0,0,0,.08)", color: "var(--stone)" }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
                  <circle cx="12" cy="12" r="9" />
                  <path d="M5.6 5.6l12.8 12.8" />
                </svg>
                Open Order Ditutup
              </div>
              <p className="mt-2.5 text-center text-[11.5px] leading-relaxed" style={{ color: "var(--stone)" }}>
                Periode ini sudah berakhir. Nantikan periode berikutnya ya.
              </p>
            </>
          ) : (
            <button
              type="button"
              onClick={handleAdd}
              disabled={priceTooLow || stokHabis}
              className="w-full flex items-center justify-center gap-2.5 py-4 rounded-sm text-[12px] tracking-[0.08em] uppercase font-ui font-semibold transition-all duration-300 hover:scale-[1.01] hover:shadow-lg disabled:opacity-40 disabled:hover:scale-100"
              style={{ background: "var(--espresso)", color: "white", boxShadow: "0 8px 28px -8px rgba(0,0,0,.35)" }}
            >
              {stokHabis ? "Stok Habis" : "Tambah ke Pesanan"}
            </button>
          )}
        </div>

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
          <div
            className="flex h-12 w-full cursor-not-allowed items-center justify-center gap-2 rounded-full text-[13px] font-ui font-bold"
            style={{ background: "rgba(0,0,0,.08)", color: "var(--stone)" }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
              <circle cx="12" cy="12" r="9" />
              <path d="M5.6 5.6l12.8 12.8" />
            </svg>
            Open Order Ditutup
          </div>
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
            disabled={priceTooLow || stokHabis}
            className="shrink-0 h-12 px-6 rounded-full text-[14px] font-ui font-bold transition-all duration-300 active:scale-[.98] disabled:opacity-40"
            style={{ background: "var(--espresso)", color: "white" }}
          >
            {stokHabis ? "Stok Habis" : "Tambah ke Pesanan"}
          </button>
        </div>
      )}
    </div>

    {/* Ruang bawah supaya isi terakhir tidak ketutup bar sticky (mobile). */}
    <div className="md:hidden h-24" aria-hidden="true" />
    </>
  );
}
