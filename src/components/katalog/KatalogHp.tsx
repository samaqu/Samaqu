"use client";

/**
 * Katalog versi HP (< md). Tablet dan desktop memakai tampilan lama di `katalog/page.tsx`.
 * Semua data, saringan, dan urutan datang dari halaman itu; komponen ini hanya tampilan.
 */

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, ChevronDown, Heart, Search, ShoppingBag, SlidersHorizontal, X } from "lucide-react";
import PublicPhoto from "@/components/PublicPhoto";
import { CartBadge } from "@/components/CartBadge";
import { useToast } from "@/components/Toast";
import { useCart } from "@/lib/cart-context";
import { cloudinaryUrl } from "@/lib/cloudinary";
import { allCategories, colorMap, type Category, type Product } from "@/lib/katalog-data";
import { KELOMPOK_WARNA, kelompokWarna, priceRanges, warnaProduk, type FilterState } from "@/lib/katalog-filter";
import { katalogFont } from "@/lib/katalog-font";
import { useSafeLocale, useSafeTranslations } from "@/lib/safe-i18n";
import { useBodyScrollLock } from "@/lib/use-scroll-lock";
import "./katalog-hp.css";

type ProdukKatalog = Product & { availableSeries?: string[] };
export type Kategori = Category | "Semua";
export type Urutan = "newest" | "az" | "popular";
type Bagian = "ukuran" | "warna" | "harga" | "kain";

interface Props {
  category: Kategori;
  onCategory: (c: Kategori) => void;
  onBack: () => void;
  search: string;
  onSearch: (v: string) => void;
  sort: Urutan;
  onSort: (v: Urutan) => void;
  /** Semua produk (sudah digabung per kartu), untuk keterangan kategori. */
  items: ProdukKatalog[];
  visible: ProdukKatalog[];
  total: number;
  hasMore: boolean;
  onMore: () => void;
  loading: boolean;
  stockFailed: boolean;
  stock: Record<string, number>;
  lowStock: number;
  filters: FilterState;
  onFilters: (f: FilterState) => void;
  sizeOptions: string[];
  colorOptions: string[];
  kainOptions: string[];
  kain: string | null;
  onKain: (k: string | null) => void;
  onInfo: (jenis: "kain" | "series") => void;
  wishlist: { isWishlisted: (id: string) => boolean; toggle: (id: string) => Promise<boolean | null>; isLoggedIn: boolean };
}

const rupiah = (n: number) => `Rp ${n.toLocaleString("id-ID")}`;
const harga = (p: Product) => (p.create_your_price_enabled && p.minimum_price ? p.minimum_price : p.price);

export default function KatalogHp(props: Props) {
  const { category, search, filters, kain, total, items, visible } = props;
  const t = useSafeTranslations("katalog");
  const locale = useSafeLocale();
  const { items: isiKeranjang, totalItems, subtotal } = useCart();
  const [sheet, setSheet] = useState<Bagian | "atas" | null>(null);

  const diKategori = category !== "Semua";
  const kelompokAktif = new Set(filters.colors.map((c) => kelompokWarna(c) ?? c)).size;
  const jumlahFilter = filters.sizes.length + kelompokAktif + (filters.priceRange ? 1 : 0) + (kain ? 1 : 0);
  const menyaring = jumlahFilter > 0 || search.trim() !== "";

  // Di dalam kategori, bar atas sendiri (kembali, cari, keranjang) menggantikan navbar. Lihat katalog-hp.css.
  useEffect(() => {
    document.body.toggleAttribute("data-katalog-kategori", diKategori);
    return () => document.body.removeAttribute("data-katalog-kategori");
  }, [diKategori]);

  function hapusFilter() {
    props.onFilters({ sizes: [], colors: [], priceRange: null });
    props.onKain(null);
    props.onSearch("");
  }

  const isiKategori = items.filter((p) => p.category === category);
  const jumlahWarna = new Set(isiKategori.flatMap(warnaProduk).filter((w) => kelompokWarna(w))).size;
  const mulai = isiKategori.length > 0 ? rupiah(Math.min(...isiKategori.map(harga))) : "";
  const terakhir = isiKeranjang[isiKeranjang.length - 1];

  const urutkan = (
    <select aria-label={t("sortLabel")} value={props.sort} onChange={(e) => props.onSort(e.target.value as Urutan)}>
      <option value="newest">{t("sortNew")}</option>
      <option value="az">{t("sortAZ")}</option>
    </select>
  );
  const kolomCari = (
    <label className="km-cari">
      <Search size={19} strokeWidth={1.8} aria-hidden />
      <input
        type="search"
        enterKeyHint="search"
        value={search}
        onChange={(e) => props.onSearch(e.target.value)}
        placeholder={diKategori ? t("searchIn", { name: category }) : t("search")}
        aria-label={diKategori ? t("searchIn", { name: category }) : t("search")}
      />
    </label>
  );
  const tombolFilter = (
    <button type="button" className="km-saring" onClick={() => setSheet("atas")} aria-label={t("filter")}>
      <SlidersHorizontal size={19} strokeWidth={1.8} aria-hidden />
      {jumlahFilter > 0 && <i>{jumlahFilter}</i>}
    </button>
  );

  return (
    <div className={`km md:hidden ${katalogFont.variable} ${diKategori ? "km-kategori" : ""}`}>
      {diKategori ? (
        <>
          <div className="km-bar">
            <button type="button" className="km-ikon" onClick={props.onBack} aria-label={t("back")}>
              <ArrowLeft size={22} strokeWidth={1.8} aria-hidden />
            </button>
            {kolomCari}
            <Link href={`/${locale}/cart`} className="km-ikon" aria-label={`${t("cart")}, ${t("itemCount", { count: totalItems })}`}>
              <ShoppingBag size={22} strokeWidth={1.8} aria-hidden />
              <CartBadge background="#000000" color="#ffffff" />
            </Link>
          </div>
          <h1>{category}</h1>
          <p className="km-ket">
            {jumlahWarna > 1 ? `${t("colorChoices", { count: jumlahWarna })}, ${t("startFrom", { price: mulai })}` : mulai && t("startFrom", { price: mulai })}
          </p>
          <div className="km-pil">
            <button type="button" onClick={() => setSheet("atas")} className={jumlahFilter > 0 ? "on" : ""}>
              <SlidersHorizontal size={16} strokeWidth={1.8} aria-hidden />
              {t("filter")}
              {jumlahFilter > 0 && ` (${jumlahFilter})`}
            </button>
            <span className="km-pilih">
              {urutkan}
              <ChevronDown size={15} aria-hidden />
            </span>
            <button type="button" onClick={() => setSheet("warna")} className={kelompokAktif > 0 ? "on" : ""}>{t("color")}</button>
            <button type="button" onClick={() => setSheet("ukuran")} className={filters.sizes.length > 0 ? "on" : ""}>{t("size")}</button>
            <button type="button" onClick={() => setSheet("harga")} className={filters.priceRange ? "on" : ""}>{t("price")}</button>
            {props.kainOptions.length > 1 && (
              <button type="button" onClick={() => setSheet("kain")} className={kain ? "on" : ""}>{t("fabric")}</button>
            )}
          </div>
        </>
      ) : (
        <>
          <h1 className="sr-only">{t("title")}</h1>
          <div className="km-atas">
            {kolomCari}
            {tombolFilter}
          </div>
          <div className="km-pil">
            {(["Semua", ...allCategories] as const).map((c) => (
              <button key={c} type="button" className={c === category ? "on" : ""} aria-pressed={c === category} onClick={() => props.onCategory(c)}>
                {c === "Semua" ? t("all") : c}
              </button>
            ))}
          </div>
          <div className="km-judul">
            <h2>{t("allProducts")}</h2>
            <span className="km-pilih">
              {urutkan}
              <ChevronDown size={15} aria-hidden />
            </span>
          </div>
        </>
      )}

      {props.stockFailed && <p className="km-galat">{t("stockFailed")}</p>}

      {menyaring && !props.loading && total > 0 && (
        <p className="km-cocok" aria-live="polite">
          {t("matchCount", { count: total })}
          <button type="button" onClick={hapusFilter}>{t("clearFilter")}</button>
        </p>
      )}

      {props.loading ? (
        <div className="km-grid" aria-busy="true">
          {Array.from({ length: 4 }, (_, i) => <div key={i} className="km-kosongan" />)}
        </div>
      ) : total === 0 ? (
        <div className="km-nihil">
          <p>{t("emptyState")}</p>
          <button type="button" className="km-utama" onClick={hapusFilter}>{t("clearFilter")}</button>
        </div>
      ) : (
        <div className="km-grid">
          {visible.map((p, i) => (
            <Kartu key={p.id} p={p} utama={i < 2} stok={props.stock[p.id] ?? null} lowStock={props.lowStock} stockFailed={props.stockFailed} wishlist={props.wishlist} />
          ))}
        </div>
      )}

      {props.hasMore && !props.loading && (
        <button type="button" className="km-lagi" onClick={props.onMore}>{t("loadMore")}</button>
      )}

      {diKategori && totalItems > 0 && (
        <>
          <div className="km-ganjal" aria-hidden />
          <div className="km-keranjang">
            <div className="km-mini">
              <PublicPhoto src={terakhir?.image ?? ""} alt="" sizes="56px" className="object-cover" />
            </div>
            <div>
              <p>{t("itemCount", { count: totalItems })}</p>
              <strong>{rupiah(subtotal)}</strong>
            </div>
            <Link href={`/${locale}/cart`}>
              {t("cart")}
              <ArrowRight size={18} strokeWidth={1.8} aria-hidden />
            </Link>
          </div>
        </>
      )}

      {sheet && <FilterBawah {...props} mulaiDari={sheet} jumlahFilter={jumlahFilter} onHapus={hapusFilter} onClose={() => setSheet(null)} />}
    </div>
  );
}

function Kartu({ p, utama, stok, lowStock, stockFailed, wishlist }: { p: ProdukKatalog; utama: boolean; stok: number | null; lowStock: number; stockFailed: boolean; wishlist: Props["wishlist"] }) {
  const t = useSafeTranslations("katalog");
  const toast = useToast();
  const habis = stok === 0 && !stockFailed;
  const sisaDikit = stok !== null && stok > 0 && stok <= lowStock;
  const kain = p.jenis_kain?.name || p.kain;
  const series = p.availableSeries?.length ?? 0;
  const ket = [kain && `${t("fabricShort")} ${kain}`, series > 1 && `${series} series`].filter(Boolean).join(", ");
  const badge = habis ? t("soldOut") : p.badge_type === "terlaris" ? t("badgeTerlaris") : p.badge_type === "rekomendasi" ? t("badgeRekomendasi") : p.badge_type === "new" ? t("badgeNew") : null;
  const disukai = wishlist.isWishlisted(p.id);

  return (
    <article className={`km-kartu ${habis ? "habis" : ""}`}>
      <Link href={`/katalog/${p.id}`} prefetch={false}>
        <div className="km-foto">
          <PublicPhoto
            src={cloudinaryUrl(p.media.find((m) => m.type === "image")?.src || p.image, { width: 600 })}
            alt={p.name}
            sizes="50vw"
            priority={utama}
            className="object-cover"
          />
          {badge && <span className="km-badge">{badge}</span>}
        </div>
        <div className="km-isi">
          <h3>{p.name}</h3>
          <strong>{series > 1 && <small>{t("starting")} </small>}{rupiah(harga(p))}</strong>
          {ket && <p>{ket}</p>}
          {sisaDikit && <p className="dikit">{t("lowStock")}</p>}
        </div>
      </Link>
      {wishlist.isLoggedIn && (
        <button
          type="button"
          className="km-suka"
          aria-label="Wishlist"
          aria-pressed={disukai}
          onClick={() => wishlist.toggle(p.id).then((added) => { if (added !== null) toast.show(added ? "Ditambahkan ke wishlist" : "Dihapus dari wishlist"); })}
        >
          <Heart size={17} strokeWidth={1.8} fill={disukai ? "currentColor" : "none"} aria-hidden />
        </button>
      )}
    </article>
  );
}

/** Filter dari bawah layar. Pilihan langsung berlaku, jadi jumlah di tombol selalu jumlah sebenarnya. */
function FilterBawah({ mulaiDari, jumlahFilter, onHapus, onClose, ...p }: Props & { mulaiDari: Bagian | "atas"; jumlahFilter: number; onHapus: () => void; onClose: () => void }) {
  const t = useSafeTranslations("katalog");
  const isi = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useBodyScrollLock(true);

  useEffect(() => {
    const sebelumnya = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    if (mulaiDari !== "atas") isi.current?.querySelector(`[data-bagian="${mulaiDari}"]`)?.scrollIntoView({ block: "start" });
    return () => sebelumnya?.focus?.();
  }, [mulaiDari]);

  const { sizes, colors, priceRange } = p.filters;
  const kelompok = KELOMPOK_WARNA.map((k) => ({ id: k.id as string, hex: k.hex as string, label: t(`warna_${k.id}`), nama: p.colorOptions.filter((c) => kelompokWarna(c) === k.id) }));
  // Warna baru yang belum dikenal tetap muncul dengan namanya sendiri; nama paket dan kabak bukan warna.
  const lain = p.colorOptions
    .filter((c) => !kelompokWarna(c) && !/kabak|cover|hanger/i.test(c))
    .map((c) => ({ id: c, hex: colorMap[c] || "#cccccc", label: c, nama: [c] }));
  const warna = [...kelompok, ...lain].filter((k) => k.nama.length > 0);
  const labelHarga: Record<string, string> = { under300: t("priceUnder"), "300to500": t("priceMid"), above500: t("priceAbove") };

  const ubahWarna = (nama: string[]) => {
    const aktif = nama.some((n) => colors.includes(n));
    p.onFilters({ ...p.filters, colors: aktif ? colors.filter((c) => !nama.includes(c)) : [...colors, ...nama] });
  };

  return (
    <div className="km-tirai" onClick={onClose}>
      <div
        ref={panel}
        className="km-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={t("filter")}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
      >
        <header>
          <h2>{t("filter")}</h2>
          {jumlahFilter > 0 && <button type="button" className="km-hapus" onClick={onHapus}>{t("clearAll")}</button>}
          <button type="button" className="km-tutup" onClick={onClose} aria-label={t("close")}><X size={18} aria-hidden /></button>
        </header>
        <div className="km-gulir" ref={isi}>
          {p.sizeOptions.length > 0 && (
            <Blok id="ukuran" judul={t("size")}>
              <div className="km-kotak" style={{ "--n": Math.min(p.sizeOptions.length, 7) } as CSSProperties}>
                {p.sizeOptions.map((s) => {
                  const on = sizes.includes(s);
                  return <button key={s} type="button" aria-pressed={on} className={on ? "on" : ""} onClick={() => p.onFilters({ ...p.filters, sizes: on ? sizes.filter((x) => x !== s) : [...sizes, s] })}>{s}</button>;
                })}
              </div>
            </Blok>
          )}
          {warna.length > 0 && (
            <Blok id="warna" judul={t("color")}>
              <div className="km-warna">
                {warna.map((k) => {
                  const on = k.nama.some((n) => colors.includes(n));
                  return (
                    <button key={k.id} type="button" aria-pressed={on} className={on ? "on" : ""} onClick={() => ubahWarna(k.nama)}>
                      <i style={{ background: k.hex }} />
                      {k.label}
                    </button>
                  );
                })}
              </div>
            </Blok>
          )}
          <Blok id="harga" judul={t("price")}>
            <div className="km-kotak" style={{ "--n": 3 } as CSSProperties}>
              {priceRanges.map((r) => {
                const on = priceRange === r.id;
                return <button key={r.id} type="button" aria-pressed={on} className={on ? "on" : ""} onClick={() => p.onFilters({ ...p.filters, priceRange: on ? null : r.id })}>{labelHarga[r.id] ?? r.label}</button>;
              })}
            </div>
          </Blok>
          {p.kainOptions.length > 1 && (
            <Blok id="kain" judul={t("fabric")}>
              <div className="km-kotak" style={{ "--n": 3 } as CSSProperties}>
                {p.kainOptions.map((k) => (
                  <button key={k} type="button" aria-pressed={p.kain === k} className={p.kain === k ? "on" : ""} onClick={() => p.onKain(p.kain === k ? null : k)}>{k}</button>
                ))}
              </div>
              <div className="km-info">
                <button type="button" onClick={() => { onClose(); p.onInfo("kain"); }}>{t("infoFabric")}</button>
                {p.category === "Thobe" && <button type="button" onClick={() => { onClose(); p.onInfo("series"); }}>{t("infoSeries")}</button>}
              </div>
            </Blok>
          )}
        </div>
        <footer>
          <button type="button" className="km-utama" onClick={onClose}>{p.total > 0 ? t("viewCount", { count: p.total }) : t("viewNone")}</button>
        </footer>
      </div>
    </div>
  );
}

function Blok({ id, judul, children }: { id: Bagian; judul: string; children: ReactNode }) {
  return (
    <section data-bagian={id}>
      <h3>{judul}</h3>
      {children}
    </section>
  );
}
