"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { getCustomerOrders } from "@/lib/customer-auth";
import { resolveItemPhotos } from "@/lib/order-photo";
import type { OrderPhotoLookup } from "@/lib/order-photo";
import OrderItemThumb from "@/components/akun/OrderItemThumb";
import { itemProductIds, loadOrderPhotoLookup } from "@/lib/order-photo-data";
import { useAkunCustomer } from "@/components/akun/AkunContext";
import { useSafeLocale } from "@/lib/safe-i18n";
import CustomerOrderDrawer from "@/components/akun/CustomerOrderDrawer";
import { ReviewFormModal, type OrderItem as ReviewItem } from "@/components/akun/UlasanPesananSection";
import DashboardProductSection, { KartuAjakan, useProdukReady } from "@/components/akun/DashboardProductSection";
import s from "@/components/akun/dashboard.module.css";

import { statusInfo, rupiah, tglID } from "@/lib/akun-format";
import { bagiPesanan, tahapPesanan, ukuranTerakhir, type PesananDashboard } from "@/lib/dashboard-akun";
import { orderStatusKey } from "@/lib/order-flow";
import { getMyReviews } from "@/lib/ulasan-client";
import { PayNowButton } from "@/components/akun/PayNowButton";
import { fetchActivePaymentMethods } from "@/lib/payment-methods";

interface OrderItem {
  id?: string;
  product_id?: string | null;
  product_name: string;
  color: string;
  size: string;
  quantity: number;
  price: number;
  product_image?: string;
  series?: string | null;
}

/** Bentuk item yang dipakai ReviewFormModal (butuh `id` item pesanan). */
function toReviewItem(item: OrderItem): ReviewItem {
  return {
    id: String(item.id),
    product_id: item.product_id ?? null,
    product_name: item.product_name,
    product_image: item.product_image ?? null,
    series: item.series ?? null,
    color: item.color,
    size: item.size,
    quantity: item.quantity,
  };
}
interface Order extends PesananDashboard {
  order_number: string;
  total: number;
  order_items: OrderItem[];
  /* ── Pembayaran (dipakai tombol "Bayar Sekarang") ── */
  payment_method?: string | null;
  payment_provider?: string | null;
  payment_url?: string | null;
  payment_status?: string | null;
}

/** Pesanan selesai yang masih punya barang belum diulas (atau ulasannya ditolak). */
function cariUlasan(orders: Order[], status: Map<string, string>) {
  for (const order of orders) {
    if (orderStatusKey(order) !== "selesai") continue;
    const item = order.order_items?.find((it) => it.id && (status.get(String(it.id)) ?? "rejected") === "rejected");
    if (item) return { item, ulang: status.has(String(item.id)) };
  }
  return null;
}

const Ikon = ({ children, ukuran = 22 }: { children: ReactNode; ukuran?: number }) => (
  <svg viewBox="0 0 24 24" width={ukuran} height={ukuran} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const KOTAK = <><path d="M3 8.5 12 4l9 4.5-9 4.5-9-4.5Z" /><path d="M3 8.5v7L12 20l9-4.5v-7" /></>;
interface Cust {
  id: string;
  name: string;
  whatsapp: string;
}

export default function DashboardAkunPage() {
  const locale = useSafeLocale();
  const to = (href: string) => `/${locale}${href}`;
  // Customer sudah dimuat oleh AkunProvider (layout) — pakai itu daripada query ulang.
  const { customer: cust, ready } = useAkunCustomer() as { customer: Cust | null; ready: boolean };
  const [orders, setOrders] = useState<Order[]>([]);
  /** Daftar metode pembayaran aktif — sumber tipe metode untuk tombol "Bayar Sekarang". */
  const [paymentMethods, setPaymentMethods] = useState<{ id: string; method_type?: string | null }[]>([]);
  // status ulasan per item pesanan: pending / published / rejected
  const [reviewStatus, setReviewStatus] = useState<Map<string, string>>(new Map());
  /** Lookup foto katalog untuk pesanan yang tampil (dipakai OrderItemThumb). */
  const [photoLookup, setPhotoLookup] = useState<OrderPhotoLookup | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  /** Drawer dibuka lewat "Lacak paket": riwayat kurir langsung tampil. */
  const [lacak, setLacak] = useState(false);
  // Langsung buka form ulasan dari dashboard (tanpa pindah halaman / fetch ulang).
  const [reviewItem, setReviewItem] = useState<ReviewItem | null>(null);

  useEffect(() => {
    if (!ready) return;
    if (!cust) {
      setLoading(false);
      return;
    }
    const id = cust.id;
    let alive = true;
    async function init() {
      try {
        const [o, r] = await Promise.all([
          getCustomerOrders(id),
          getMyReviews(),
        ]);
        // Metode pembayaran dipakai tombol "Bayar Sekarang" (online vs instruksi manual).
        fetchActivePaymentMethods()
          .then((rows) => {
            if (alive) setPaymentMethods(rows.map((row) => ({ id: row.id, method_type: row.method_type })));
          })
          .catch(() => {});
        if (!alive) return;
        const list = (o as Order[]) || [];
        const statusMap = new Map<string, string>();
        for (const row of r || []) {
          if (row.order_item_id) statusMap.set(String(row.order_item_id), String(row.status));
        }
        // Foto hanya dicari untuk pesanan yang tampil (SATU query batch per tabel), bukan seluruh riwayat.
        const bagian = bagiPesanan(list);
        const ulas = cariUlasan(list, statusMap);
        const tampil = new Set([...bagian.belumBayar, ...bagian.riwayat, ...(bagian.utama ? [bagian.utama] : []), ...list.filter((order) => ulas && order.order_items?.includes(ulas.item))]);
        const visible = [...tampil].flatMap((order) => order.order_items || []);
        const lookup = visible.length ? await loadOrderPhotoLookup(itemProductIds(visible)) : null;
        if (!alive) return;
        setPhotoLookup(lookup);
        setOrders(list.map((order) => (tampil.has(order) ? { ...order, order_items: resolveItemPhotos(order.order_items || [], lookup) } : order)));
        setReviewStatus(statusMap);
      } catch (error) {
        console.error("[dashboard-akun] gagal memuat data:", error);
      } finally {
        if (alive) setLoading(false);
      }
    }
    init();
    return () => { alive = false; };
  }, [cust, ready]);

  const firstName = (cust?.name || "Pelanggan").split(" ")[0];
  const initials = (cust?.name || "U").split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2);
  const { belumBayar, utama, riwayat, jumlahBerjalan } = useMemo(() => bagiPesanan(orders), [orders]);
  const ulasan = useMemo(() => cariUlasan(orders, reviewStatus), [orders, reviewStatus]);
  const ukuran = useMemo(() => ukuranTerakhir(orders), [orders]);
  const { produk, gagal } = useProdukReady(ukuran, !loading);
  const tahap = utama ? tahapPesanan(utama) : null;
  const barangUtama = utama?.order_items?.[0];
  const ajakan = !utama && produk?.length ? produk[0] : null;

  const buka = (order: Order, langsungLacak = false) => {
    setLacak(langsungLacak);
    setSelectedOrder(order);
  };

  /*
   * Tipe metode pembayaran tiap pesanan. Diambil sekali untuk semua pesanan yang tampil,
   * supaya tombol "Bayar Sekarang" tahu harus membuka tautan online atau halaman instruksi.
   * Gagal memuat → kosong; tombol memperlakukan metode tak dikenal sebagai manual.
   */
  const paymentTypes = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const row of paymentMethods) map.set(String(row.id), row.method_type ?? null);
    return map;
  }, [paymentMethods]);
  const paymentTypeOf = (order: { payment_method?: string | null }) => {
    const value = String(order.payment_method || "");
    return paymentTypes.get(value) ?? null;
  };

  const kalimat = loading
    ? "Selamat datang kembali di SAMAQU."
    : belumBayar.length
      ? "Ada pesanan yang menunggu pembayaran."
      : jumlahBerjalan > 1
        ? `Ada ${jumlahBerjalan} pesanan yang sedang berjalan.`
        : tahap
          ? `${barangUtama?.product_name || "Pesananmu"}: ${tahap.label.toLowerCase()}.`
          : "Mau tampil rapi untuk acara apa?";
  const adaSamping = Boolean(ulasan || ukuran);

  return (
    <>
      <div className={s.dash}>
        <header className={s.hero}>
          <div className={s.merek}>
            <img src="/logo.svg" alt="SAMAQU" />
            <Link href={to("/akun/profil")} aria-label="Pengaturan profil" className={s.avatar}>{initials}</Link>
          </div>
          <p className={s.salam}>Assalamu&apos;alaikum,</p>
          <h1>{firstName}</h1>
          <p className={s.heroSub}>{kalimat}</p>
        </header>

        <div className={`${s.atas} ${adaSamping ? s.dua : ""}`}>
          {belumBayar.map((order) => (
            <section key={order.id} className={s.bayar}>
              <div>
                <strong>Menunggu pembayaran</strong>
                <small>{order.order_items?.[0]?.product_name || "Pesanan"}{order.order_items?.length > 1 ? ` dan ${order.order_items.length - 1} barang lain` : ""}</small>
              </div>
              <em>{rupiah(order.total)}</em>
              <PayNowButton order={order} methodType={paymentTypeOf(order)} payHref={to(`/akun/pesanan/${order.order_number}/bayar`)} className={s.btn} label="Bayar sekarang" />
            </section>
          ))}

          {loading ? (
            <div className={`${s.kartu} ${s.tunggu}`} style={{ height: 420 }} aria-label="Memuat pesanan" />
          ) : utama && tahap ? (
            <section className={`${s.kartu} ${s.utama}`}>
              <div className={s.foto}>
                <OrderItemThumb item={barangUtama || {}} lookup={photoLookup} imgClassName={s.fotoImg} fallback={<span className={s.fotoKosong}><Ikon ukuran={56}>{KOTAK}</Ikon></span>} />
              </div>
              <div className={s.isi}>
                <span className={s.label}>{tahap.label}</span>
                <h2 className={s.judulBesar}>{barangUtama?.product_name || "Pesananmu"}</h2>
                <p className={s.sub}>
                  {[barangUtama?.series, barangUtama?.size && `ukuran ${barangUtama.size}`, utama.order_items?.length > 1 && `dan ${utama.order_items.length - 1} barang lain`].filter(Boolean).join(", ")}
                </p>
                <ol className={s.tahap}>
                  {tahap.langkah.map((nama, i) => (
                    <li key={nama} className={i < tahap.kini ? s.lewat : i === tahap.kini ? s.kini : undefined} aria-current={i === tahap.kini ? "step" : undefined}>
                      <i>{i < tahap.kini ? <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg> : null}</i>
                      {nama}
                    </li>
                  ))}
                </ol>
                <div className={s.posisi}>
                  <strong>{tahap.judul}</strong>
                  {tahap.ket ? <small>{tahap.ket}</small> : null}
                </div>
                <div className={s.tombol}>
                  {utama.awb_no && !/kurir lain/i.test(utama.shipping_method || "") ? (
                    <>
                      <button type="button" className={s.btn} onClick={() => buka(utama, true)}>Lacak paket</button>
                      <button type="button" className={s.btn2} onClick={() => buka(utama)}>Detail</button>
                    </>
                  ) : (
                    <>
                      <button type="button" className={s.btn} onClick={() => buka(utama)}>Lihat detail</button>
                      <Link href={to("/akun/bantuan")} className={s.btn2}>Tanya admin</Link>
                    </>
                  )}
                </div>
                {jumlahBerjalan > 1 ? <Link href={to("/akun/pesanan")} className={s.lainnya}>Lihat {jumlahBerjalan - 1} pesanan lain yang berjalan</Link> : null}
              </div>
            </section>
          ) : ajakan ? (
            <KartuAjakan produk={ajakan} ukuran={ukuran} locale={locale} />
          ) : !produk && !gagal ? (
            <div className={`${s.kartu} ${s.tunggu}`} style={{ height: 420 }} aria-label="Memuat produk" />
          ) : (
            <section className={s.kartu}>
              <div className={s.isi}>
                <h2 className={s.judulBesar}>Belum ada pesanan yang berjalan</h2>
                <p className={s.sub}>Lihat koleksi SAMAQU dan temukan yang cocok untukmu.</p>
                <div className={s.tombol}><Link href={to("/katalog")} className={s.btn}>Lihat koleksi</Link></div>
              </div>
            </section>
          )}

          {adaSamping ? (
            <div className={s.samping}>
              {ulasan ? (
                <section className={`${s.kartu} ${s.ulas}`}>
                  <OrderItemThumb item={ulasan.item} lookup={photoLookup} className={s.kecil} imgClassName={s.fotoImg} />
                  <div>
                    <strong>Gimana {ulasan.item.product_name}-nya?</strong>
                    <small>{ulasan.ulang ? "Ulasanmu belum bisa tayang. Kirim ulang, ya." : "Ceritakan pengalamanmu, bantu pembeli lain."}</small>
                  </div>
                  <button type="button" className={s.btn2} onClick={() => setReviewItem(toReviewItem(ulasan.item))}>{ulasan.ulang ? "Kirim ulang ulasan" : "Beri ulasan"}</button>
                </section>
              ) : null}
              {ukuran ? (
                <section className={s.ukuran}>
                  <div><small>Ukuran terakhirmu</small><b>{ukuran}</b></div>
                  <p>{produk?.length ? `${produk.length} pilihan siap dikirim di ukuran ini.` : "Kami simpan supaya belanja berikutnya lebih cepat."}</p>
                  <Link href={to(`/katalog?ukuran=${ukuran}`)} className={s.btn2}>Lihat yang ready</Link>
                </section>
              ) : null}
            </div>
          ) : null}
        </div>

        {!loading ? <DashboardProductSection produk={produk && ajakan ? produk.slice(1) : produk} gagal={gagal} ukuran={ukuran} locale={locale} /> : null}

        {riwayat.length ? (
          <section>
            <div className={s.kepala}>
              <h2>Riwayat pesanan</h2>
              <Link href={to("/akun/pesanan")}>Lihat semua</Link>
            </div>
            <ul className={`${s.kartu} ${s.riwayat}`}>
              {riwayat.map((order) => {
                const item = order.order_items?.[0];
                const status = orderStatusKey(order);
                return (
                  <li key={order.id} className={status === "dibatalkan" ? s.batal : undefined}>
                    <button type="button" onClick={() => buka(order)}>
                      <OrderItemThumb item={item || {}} lookup={photoLookup} className={s.kecil} imgClassName={s.fotoImg} fallback={<div className={s.fotoKosong}><Ikon>{KOTAK}</Ikon></div>} />
                      <span><strong>{item?.product_name || "Produk"}</strong><small>{tglID(order.created_at)}</small></span>
                      <span className={s.kanan}><strong>{rupiah(order.total)}</strong><small>{statusInfo(status).label}</small></span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {/* Menu yang tidak ada di navigasi bawah HP (di laptop semuanya ada di sidebar). */}
        <nav className={s.pintas} aria-label="Pintasan akun">
          <Link href={to("/akun/wishlist")}><Ikon><path d="M12 20s-7-4.35-7-9a4 4 0 0 1 7-2.65A4 4 0 0 1 19 11c0 4.65-7 9-7 9Z" /></Ikon>Wishlist</Link>
          <Link href={to("/akun/ulasan")}><Ikon><path d="M12 3l2.6 5.4 5.9.9-4.3 4.2 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.3l5.9-.9Z" /></Ikon>Ulasan</Link>
          <Link href={to("/akun/panduan-ukuran")}><Ikon><path d="M3 14 14 3l7 7L10 21z" /><path d="M7.5 12.5 9 14M10.5 9.5 12 11M13.5 6.5 15 8" /></Ikon>Ukuran</Link>
          <Link href={to("/akun/bantuan")}><Ikon><path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12Z" /></Ikon>Bantuan</Link>
        </nav>
      </div>

      <CustomerOrderDrawer order={selectedOrder} lacakLangsung={lacak} onClose={() => setSelectedOrder(null)} />

      {reviewItem ? (
        <ReviewFormModal
          item={reviewItem}
          onClose={() => setReviewItem(null)}
          onSaved={(review) => {
            if (review.order_item_id) {
              setReviewStatus((prev) => {
                const next = new Map(prev);
                next.set(String(review.order_item_id), String(review.status || "pending"));
                return next;
              });
            }
            setReviewItem(null);
          }}
        />
      ) : null}
    </>
  );
}
