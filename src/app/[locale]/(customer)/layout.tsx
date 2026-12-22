"use client";

import { ReactNode } from "react";
import { usePathname } from "next/navigation";
import Navbar from "@/components/Navbar";
import MobileBottomNav from "@/components/MobileBottomNav";
import ChatWidget from "@/components/ChatWidget";

/** Halaman yang tampil fokus tanpa navbar (mis. form Open Order). */
const NAVBAR_HIDDEN_SUFFIXES = ["/open-order"];

/**
 * Halaman detail produk: `/katalog/<id>` (daftar `/katalog` tidak termasuk).
 * Dipakai untuk menyembunyikan navbar atas HANYA di mobile (< md) — desktop
 * tetap menampilkan navbar seperti biasa. Halaman detail produk di mobile
 * sudah punya bilah aksi sendiri di bawah, jadi cukup pakai nav bawah.
 */
const PRODUCT_DETAIL_RE = /^\/katalog\/[^/]+\/?$/;

/** Path tanpa prefix locale (/id, /en) supaya pencocokan tidak bergantung bahasa. */
function barePathname(pathname: string | null): string {
  return (pathname ?? "/").replace(/^\/(id|en)(?=\/|$)/, "") || "/";
}

export default function CustomerLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const hideNavbar = NAVBAR_HIDDEN_SUFFIXES.some((suffix) => pathname?.endsWith(suffix));
  const bare = barePathname(pathname);
  const isProductDetail = PRODUCT_DETAIL_RE.test(bare);
  // Detail produk: sembunyikan navbar atas hanya di mobile; desktop tetap.
  const hideNavbarOnMobile = !hideNavbar && isProductDetail;
  // Checkout: halaman fokus — nav bawah mobile TIDAK dirender sama sekali (route-gated, semua
  // locale) supaya tidak bertumpuk dengan bar "Buat Pesanan". Tinggi nav di-nol-kan lewat class
  // `checkout-mobile` (lihat globals.css). Desktop ≥1024 tidak berubah.
  const isCheckout = bare === "/checkout";
  // Halaman Cek Resi: fokus ke form & hasil lacak. Nav bawah + chatbot disembunyikan
  // HANYA di mobile/tablet (< lg); desktop tetap seperti biasa.
  const isCekResi = bare === "/cek-resi";
  // Keranjang: sama seperti checkout, tombol chat melayang tidak dirender (menutupi item dan tombol checkout).
  const isCart = bare === "/cart";
  // Detail produk: nav bawah disembunyikan di mobile (punya bar harga sendiri) — lihat class
  // `pd-mobile` di globals.css. Open Order sekarang TAMPIL nav bawah supaya navigasi tetap mudah.
  const focusMobile = isProductDetail;

  return (
    // Detail produk & Open Order (mobile) tampil tanpa nav bawah: lewat class `pd-mobile`,
    // nav bawah disembunyikan dan --mobile-nav-h di-nol-kan (lihat globals.css).
    // Semua hanya berlaku < md, jadi tablet & desktop tak berubah.
    <div className={focusMobile ? "pd-mobile" : isCheckout || isCart ? "checkout-mobile" : undefined}>
      {!hideNavbar && (
        // `hidden md:block` → hilang < md (mobile), tampil ≥ md (desktop, tak diubah).
        <div className={hideNavbarOnMobile ? "hidden md:block" : undefined}>
          <Navbar />
        </div>
      )}
      {/* Ruang bawah untuk nav mobile (0 di desktop, lihat --mobile-nav-h).
          Cek Resi tidak merender nav bawah, jadi padding-nya juga 0. */}
      <div style={{ paddingBottom: isCekResi ? 0 : "var(--mobile-nav-h)" }}>{children}</div>
      {/* Nav bawah mobile: dirender di semua halaman toko KECUALI checkout dan Cek Resi
          (route-gated → tak bisa bocor ke halaman lain). Di checkout, bar "Buat Pesanan"
          mengambil alih dasar layar. */}
      {!isCheckout && !isCart && !isCekResi && <MobileBottomNav />}
      {!hideNavbar && (
        // Checkout: tombol chat melayang tidak dirender sama sekali (mengganggu form dan tombol bayar).
        // Cek Resi (mobile/tablet < lg): disembunyikan; desktop ≥1024 tetap tampil.
        isCheckout || isCart ? null : isCekResi ? (
          <div className="hidden lg:block">
            <ChatWidget />
          </div>
        ) : (
          <ChatWidget />
        )
      )}
    </div>
  );
}
