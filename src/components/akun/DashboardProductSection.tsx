"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { getCatalogProducts } from "@/lib/db";
import { cloudinaryUrl } from "@/lib/cloudinary";
import PublicPhoto from "@/components/PublicPhoto";
import { supabase } from "@/lib/supabase";
import { useWishlist } from "@/lib/use-wishlist";
import { catalogPrice } from "@/lib/catalog-group";
import { rupiah } from "@/lib/akun-format";
import { produkReady, type StokUkuran } from "@/lib/dashboard-akun";
import type { Product } from "@/lib/katalog-data";
import s from "./dashboard.module.css";

const fotoProduk = (p: Product) => p.media?.find((media) => media.type === "image")?.src || p.image;

/**
 * Produk katalog yang ready di ukuran customer. Sumbernya sama dengan /katalog (`getCatalogProducts` + stok efektif).
 * `null` = belum termuat; `gagal` = stok tidak terbaca, jadi tidak boleh ada klaim "ready".
 */
export function useProdukReady(ukuran: string, aktif: boolean) {
  const [data, setData] = useState<{ products: Product[]; stok: StokUkuran[] } | null>(null);
  const [gagal, setGagal] = useState(false);

  useEffect(() => {
    if (!aktif) return;
    let alive = true;
    (async () => {
      const products = await getCatalogProducts();
      const { data: stok, error } = await supabase
        .from("product_variant_stock")
        .select("product_id, size, effective_stock, is_sellable")
        .in("product_id", products.map((p) => p.id));
      if (!alive) return;
      if (error) {
        console.error("[dashboard-produk] gagal memuat stok varian:", error.message);
        setGagal(true);
        return;
      }
      setData({ products, stok: (stok || []) as StokUkuran[] });
    })().catch((error) => {
      console.error("[dashboard-produk] gagal memuat katalog:", error);
      if (alive) setGagal(true);
    });
    return () => {
      alive = false;
    };
  }, [aktif]);

  const produk = useMemo(() => (data ? produkReady(data.products, data.stok, ukuran) : null), [data, ukuran]);
  return { produk, gagal };
}

/** Kartu besar pengganti pesanan aktif saat tidak ada pesanan yang berjalan. */
export function KartuAjakan({ produk, ukuran, locale }: { produk: Product; ukuran: string; locale: string }) {
  return (
    <section className={`${s.kartu} ${s.utama} ${s.ajakan}`}>
      <div className={s.foto}>
        <PublicPhoto src={cloudinaryUrl(fotoProduk(produk), { width: 800 })} alt={produk.name} sizes="(max-width: 768px) 100vw, 420px" className={s.fotoImg} fallbackLabel={produk.name} />
      </div>
      <div className={s.isi}>
        <span className={s.label}>{ukuran ? `Ready ukuran ${ukuran}` : "Siap dikirim"}</span>
        <h2 className={s.judulBesar}>{produk.name}</h2>
        <p className={s.sub}>{produk.series || produk.category}</p>
        <p className={s.hargaBesar}>{rupiah(catalogPrice(produk))}</p>
        <div className={s.tombol}>
          <Link href={`/${locale}/katalog/${produk.id}`} prefetch={false} className={s.btn}>Lihat produk</Link>
          <Link href={`/${locale}/katalog`} className={s.btn2}>Semua koleksi</Link>
        </div>
      </div>
    </section>
  );
}

/** `ajakan`: produk pertama sudah jadi kartu besar di laptop, jadi di deretan ini hanya tampil di HP (di sana kartu besarnya tidak ada). */
export default function DashboardProductSection({ produk, ajakan, gagal, ukuran, locale }: { produk: Product[] | null; ajakan: boolean; gagal: boolean; ukuran: string; locale: string }) {
  const wishlist = useWishlist();
  // Stok tidak terbaca atau tidak ada yang ready: jangan tampilkan bagian kosong; katalog tetap ada di menu.
  if (gagal || produk?.length === 0) return null;
  const hanyaHp = ajakan && produk?.length === 1;

  return (
    <section className={`${ajakan ? s.besar : ""} ${hanyaHp ? s.hp : ""}`}>
      <div className={s.kepala}>
        <h2>{ukuran ? `Ready di ukuran ${ukuran}` : "Siap dikirim hari ini"}</h2>
        <Link href={`/${locale}/katalog${ukuran ? `?ukuran=${ukuran}` : ""}`}>Lihat semua</Link>
      </div>
      <div className={s.geser}>
        {!produk
          ? [0, 1, 2, 3].map((i) => <div key={i} className={`${s.produk} ${s.tunggu}`} />)
          : produk.slice(0, ajakan ? 9 : 8).map((p, i) => {
              const suka = wishlist.isWishlisted(p.id);
              return (
                <div key={p.id} className={`${s.produk} ${ajakan && i === 0 ? s.hp : ""}`}>
                  <Link href={`/${locale}/katalog/${p.id}`} prefetch={false}>
                    <span className={s.produkFoto}>
                      <PublicPhoto src={cloudinaryUrl(fotoProduk(p), { width: ajakan ? 800 : 500 })} alt={p.name} sizes={ajakan ? "(max-width: 767px) 70vw, 240px" : "(max-width: 768px) 45vw, 240px"} className={s.fotoImg} fallbackLabel={p.name} />
                    </span>
                    <strong>{p.name}</strong>
                    <small>{p.series || p.category}</small>
                    <em>{rupiah(catalogPrice(p))}</em>
                  </Link>
                  {wishlist.isLoggedIn ? (
                    <button type="button" className={s.hati} aria-pressed={suka} aria-label={`${suka ? "Hapus" : "Simpan"} ${p.name} ${suka ? "dari" : "ke"} wishlist`} onClick={() => wishlist.toggle(p.id)}>
                      <svg viewBox="0 0 24 24" width="17" height="17" fill={suka ? "#111" : "none"} stroke="#111" strokeWidth="1.8"><path d="M12 20s-7-4.35-7-9a4 4 0 0 1 7-2.65A4 4 0 0 1 19 11c0 4.65-7 9-7 9Z" /></svg>
                    </button>
                  ) : null}
                </div>
              );
            })}
      </div>
    </section>
  );
}
