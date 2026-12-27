"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type TouchEvent } from "react";
import Link from "next/link";
import { Icon } from "@/components/affiliate/icons";
import { Badge, useModal, useToast } from "@/components/affiliate/ui";
import LinkFormModal from "@/components/affiliate/LinkFormModal";
import { affiliateFetch } from "@/lib/affiliate/client";
import { money } from "@/lib/affiliate/format";

/**
 * Detail produk untuk portal affiliate — mengikuti mockup.
 */

interface AffiliateProduct {
  id: string;
  name: string;
  category: string;
  series: string | null;
  kain: string | null;
  badge: string | null;
  price: number;
  description: string | null;
  image: string;
  media: { src: string; type: "image" | "video" }[];
  stock: number;
  sizes: string[];
  colors: string[];
  rate: number;
  estimatedCommission: number;
  promoted: boolean;
  createYourPrice: boolean;
  minimumPrice: number | null;
}

/** Urutan ukuran di HP; yang tidak dikenal ditaruh paling belakang. */
const URUTAN_UKURAN = ["XS", "S", "M", "L", "XL", "XXL", "2XL", "3XL", "XXXL", "4XL", "5XL"];
const urutanUkuran = (s: string) => {
  const i = URUTAN_UKURAN.indexOf(s.toUpperCase());
  return i < 0 ? 99 : i;
};

function stockLabel(stock: number) {
  if (stock === 0) return "Habis";
  if (stock < 15) return "Stok Terbatas";
  return "Tersedia";
}

export default function AffiliateProductDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [products, setProducts] = useState<AffiliateProduct[]>([]);
  const [activeId, setActiveId] = useState("");
  const [active, setActive] = useState(0);
  const [variant, setVariant] = useState("");
  const [zoom, setZoom] = useState(false);
  const [loading, setLoading] = useState(true);
  const sentuh = useRef<{ x: number; y: number } | null>(null);
  const { open } = useModal();
  const { toast } = useToast();

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const json = await affiliateFetch<{ products: AffiliateProduct[] }>("/api/affiliate/products");
        if (!alive) return;
        setProducts(json.products || []);
        const id = (await params).id;
        setActiveId(id);
      } catch (e) {
        console.error("[AFFILIATE] Gagal memuat detail produk:", e);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [params]);

  const product = useMemo(
    () => products.find((p) => p.id === activeId) || null,
    [products, activeId],
  );

  // Semua baris dengan kategori + nama sama = satu produk utama; tiap baris
  // membawa series sendiri (sama seperti katalog toko).
  const group = useMemo(
    () =>
      product
        ? products.filter((p) => p.category === product.category && p.name === product.name)
        : [],
    [products, product],
  );

  const seriesOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of group) {
      if (row.series && !map.has(row.series)) map.set(row.series, row.id);
    }
    return Array.from(map.entries());
  }, [group]);

  const gallery = useMemo(() => {
    if (!product) return [];
    const list = product.media.length
      ? product.media
      : product.image
        ? [{ src: product.image, type: "image" as const }]
        : [];
    return list.slice(0, 6);
  }, [product]);

  const showInfo = (kind: "series" | "kain") => {
    if (!product) return;
    const fabrics = Array.from(
      new Set(group.map((row) => row.kain).filter((k): k is string => Boolean(k))),
    );
    open({
      title: kind === "series" ? "Perbedaan Series" : "Jenis Kain",
      body: (
        <div>
          <p className="muted" style={{ lineHeight: 1.7 }}>
            {kind === "series"
              ? "Series menentukan potongan, siluet, dan harga. Pilih series yang paling cocok dengan gayamu."
              : "Jenis kain memengaruhi ketebalan, jatuh kain, dan kenyamanan saat dipakai."}
          </p>
          <div className="box mt" style={{ display: "grid", gap: 8 }}>
            {kind === "series"
              ? seriesOptions.map(([series, memberId]) => {
                  const row = group.find((r) => r.id === memberId);
                  return (
                    <div key={series} className="row between" style={{ gap: 10 }}>
                      <span className="b dark">{series}</span>
                      <span className="small muted">
                        {row ? `${money(row.price)} · ${row.stock > 0 ? `${row.stock} unit` : "Habis"}` : ""}
                      </span>
                    </div>
                  );
                })
              : (fabrics.length ? fabrics : [product.category]).map((fabric) => (
                  <div key={fabric} className="b dark">
                    {fabrics.length ? `Kain ${fabric}` : fabric}
                  </div>
                ))}
          </div>
        </div>
      ),
    });
  };

  useEffect(() => {
    if (!zoom) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setZoom(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [zoom]);

  if (loading) {
    return <div className="card p-10 text-center muted">Memuat detail produk…</div>;
  }

  if (!product) {
    return (
      <div className="card">
        <div className="empty">
          <div className="ei">
            <Icon name="bag" className="lg" />
          </div>
          <div className="b dark">Produk tidak ditemukan</div>
          <div className="small" style={{ marginTop: 4 }}>
            Produk mungkin sudah tidak tersedia.
          </div>
          <div className="mt">
            <Link href="/affiliate/produk" className="btn p">
              Kembali ke Katalog
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const main = gallery[active];

  // Geser foto ke samping (HP). 64px terbawah video dibiarkan untuk tombol dan garis waktunya.
  const mulaiGeser = (e: TouchEvent<HTMLDivElement>) => {
    const t = e.touches[0];
    const kendaliVideo = main?.type === "video" && t.clientY > e.currentTarget.getBoundingClientRect().bottom - 64;
    sentuh.current = e.touches.length === 1 && !kendaliVideo ? { x: t.clientX, y: t.clientY } : null;
  };
  const selesaiGeser = (e: TouchEvent<HTMLDivElement>) => {
    const awal = sentuh.current;
    sentuh.current = null;
    if (!awal) return;
    const dx = e.changedTouches[0].clientX - awal.x;
    const dy = e.changedTouches[0].clientY - awal.y;
    if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    setActive((i) => Math.min(gallery.length - 1, Math.max(0, i + (dx < 0 ? 1 : -1))));
  };

  return (
    <div className="pd">
      <Link href="/affiliate/produk" className="btn s sm pd-balik" style={{ marginBottom: 14 }}>
        <Icon name="back" className="sm" />
        Kembali ke Katalog
      </Link>

      <div className="card cp pd-kartu">
        <div className="grid g2 pd-isi" style={{ gap: 40, alignItems: "start" }}>
          <div className="prod-media">
            <div
              className="pd-foto"
              onTouchStart={mulaiGeser}
              onTouchEnd={selesaiGeser}
              style={{
                aspectRatio: "3 / 4",
                borderRadius: 24,
                overflow: "hidden",
                background: "#e5e5e5",
              }}
            >
              {main ? (
                main.type === "video" ? (
                  <video
                    src={main.src}
                    controls
                    playsInline
                    preload="metadata"
                    style={{ width: "100%", height: "100%", objectFit: "cover", background: "#000" }}
                  />
                ) : (
                  <img
                    src={main.src}
                    alt={product.name}
                    onClick={() => setZoom(true)}
                    style={{
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                      cursor: "zoom-in",
                    }}
                  />
                )
              ) : null}
              {gallery.length > 1 ? <span className="pd-hitung">{active + 1} / {gallery.length}</span> : null}
            </div>
            {gallery.length > 1 && (
              <div className="row mt pd-kecil">
                {gallery.map((g, i) => (
                  <button
                    key={g.src + i}
                    type="button"
                    onClick={() => setActive(i)}
                    style={{
                      border: `2px solid ${active === i ? "#111827" : "transparent"}`,
                      borderRadius: 12,
                      padding: 0,
                      cursor: "pointer",
                      overflow: "hidden",
                      position: "relative",
                      width: 68,
                      height: 68,
                    }}
                  >
                    {g.type === "video" ? (
                      <video
                        src={g.src}
                        muted
                        playsInline
                        preload="metadata"
                        style={{ width: "100%", height: "100%", objectFit: "cover", background: "#000" }}
                      />
                    ) : (
                      <img src={g.src} alt={`Foto ${i + 1}`} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                    )}
                    {g.type === "video" ? <span className="pd-play">▶</span> : null}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <div className="row wrap" style={{ gap: 8 }}>
              {product.badge ? (
                <span className="tag">
                  {product.badge === "terlaris"
                    ? "Terlaris"
                    : product.badge === "rekomendasi"
                      ? "Rekomendasi"
                      : "New"}
                </span>
              ) : null}
              <span className="small muted">
                {product.category}
                {product.kain ? ` · Kain ${product.kain}` : ""}
                {product.series ? ` · ${product.series}` : ""}
              </span>
            </div>
            {product.kain ? (
              <button type="button" className="aff-info" onClick={() => showInfo("kain")}>
                Info jenis kain
              </button>
            ) : null}

            <h2
              className="pd-nama"
              style={{
                fontFamily: "var(--font-cormorant), Georgia, serif",
                fontSize: 30,
                fontWeight: 600,
                lineHeight: 1.15,
                color: "#000",
                marginTop: 8,
              }}
            >
              {product.name}
            </h2>
            <div className="pd-harga" style={{ fontSize: 20, fontWeight: 600, color: "#000", marginTop: 8 }}>
              {money(product.price)}
            </div>

            {product.description ? (
              <p className="muted" style={{ lineHeight: 1.7, marginTop: 12 }}>
                {product.description}
              </p>
            ) : null}

            {seriesOptions.length > 0 && (
              <div className="mt">
                <div className="row between" style={{ marginBottom: 6 }}>
                  <div className="fl" style={{ margin: 0 }}>
                    Pilihan Series
                  </div>
                  <button type="button" className="aff-info" onClick={() => showInfo("series")}>
                    Info series
                  </button>
                </div>
                <div className="row wrap pd-pilih">
                  {seriesOptions.map(([series, memberId]) => (
                    <button
                      key={series}
                      className={`chip ${product.series === series ? "on" : ""}`}
                      onClick={() => {
                        setActiveId(memberId);
                        setActive(0);
                        setVariant("");
                        setZoom(false);
                      }}
                      type="button"
                    >
                      {series}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {product.sizes.length > 0 && (
              <div className="mt">
                <div className="fl">Pilihan Variasi</div>
                <div className="row wrap pd-pilih pd-ukuran">
                  {product.sizes.map((s) => (
                    <button
                      key={s}
                      className={`chip ${variant === s ? "on" : ""}`}
                      style={{ "--urut": urutanUkuran(s) } as CSSProperties}
                      onClick={() => setVariant(s)}
                      type="button"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="box mt">
              <div className="row between">
                <span className="b dark">Perhitungan komisi 1 penjualan</span>
                <Badge label={stockLabel(product.stock)} />
              </div>
              <div className="kv mt">
                <dt>Harga produk</dt>
                <dd>{money(product.price)}</dd>
                <dt>Persentase komisi</dt>
                <dd>{product.rate}%</dd>
                <dt>Estimasi komisi</dt>
                <dd style={{ color: "var(--af-pri)" }}>{money(product.estimatedCommission)}</dd>
                <dt>Ketersediaan</dt>
                <dd>{product.stock ? `${product.stock} unit` : "Stok habis"}</dd>
              </div>
            </div>

            <div className="mt">
              <div className="fl">Ketentuan Promosi</div>
              <ul className="small muted" style={{ lineHeight: 1.8, paddingLeft: 18, listStyle: "disc" }}>
                <li>Gunakan foto dan deskripsi resmi dari Materi Promosi.</li>
                <li>Dilarang menjanjikan diskon yang tidak berlaku.</li>
                <li>Dilarang memasang iklan berbayar dengan kata kunci merek SAMAQU.</li>
                <li>Komisi final dihitung setelah masa validasi berakhir.</li>
              </ul>
            </div>

            <div className="row wrap mt2 pd-aksi">
              {/* HP: bar tetap di dasar layar. Selain itu pembungkus ini tidak ikut mengatur susunan (lihat .pd-bar). */}
              <div className="pd-bar">
              <div className="pd-komisi">
                Komisi per terjual
                <b>{money(product.estimatedCommission)}</b>
              </div>
              <button
                className="btn p"
                type="button"
                onClick={() =>
                  open({
                    title: "Buat Tautan Affiliate",
                    body: (
                      <LinkFormModal
                        products={products.map((x) => ({
                          id: x.id,
                          name: x.name,
                          rate: x.rate,
                          series: x.series,
                          kain: x.kain,
                        }))}
                        initialProductId={product.id}
                      />
                    ),
                  })
                }
              >
                <Icon name="link" className="sm" />
                <span className="kt-desk">Buat Tautan Affiliate</span>
                <span className="kt-hp">Promosikan</span>
              </button>
              </div>
              <button
                className="btn s"
                type="button"
                onClick={async () => {
                  try {
                    await affiliateFetch("/api/affiliate/my-products", {
                      method: "POST",
                      body: JSON.stringify({ productId: product.id, promoted: !product.promoted }),
                    });
                    setProducts((rows) => rows.map((p) => (p.id === product.id ? { ...p, promoted: !product.promoted } : p)));
                    toast(
                      product.promoted
                        ? "Produk ditandai tidak dipromosikan"
                        : "Produk ditambahkan ke Produk Saya",
                    );
                  } catch (e) {
                    toast(e instanceof Error ? e.message : "Gagal menyimpan produk", "err");
                  }
                }}
              >
                {product.promoted ? (
                  <>
                    <Icon name="check" className="sm" />
                    Sudah di Produk Saya
                  </>
                ) : (
                  <>
                    <Icon name="plus" className="sm" />
                    Tambah ke Produk Saya
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {zoom && main && main.type === "image" ? (
        <div
          className="pd-zoom"
          role="dialog"
          aria-modal="true"
          onClick={() => setZoom(false)}
        >
          <button
            type="button"
            aria-label="Tutup"
            onClick={(e) => {
              e.stopPropagation();
              setZoom(false);
            }}
          >
            ✕
          </button>
          <img src={main.src} alt={product.name} />
        </div>
      ) : null}
    </div>
  );
}
