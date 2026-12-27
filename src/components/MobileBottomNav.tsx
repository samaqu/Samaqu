"use client";

/**
 * Nav bawah ala aplikasi (mobile) untuk halaman toko: Beranda · Katalog · Open Order ·
 * Pesanan · Akun. HP (< md): bar datar selebar layar. Tablet: bar "liquid" Meniscus. Muncul di bawah breakpoint `lg` — sama dengan navbar atas yang beralih ke
 * drawer di sana — dan hanya dipasang di route group `(customer)`.
 *
 * Bar aksi bawah milik halaman (keranjang, checkout, detail produk) digeser naik setinggi
 * `--mobile-nav-h` supaya tidak bertumpuk dengan bar ini, dan layout memberi padding bawah
 * sebesar variabel yang sama (lihat globals.css).
 */

import { useRef, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import MeniscusTabBar, { type MeniscusItem } from "@/components/ui/meniscus-liquid-tab-bar";
import { useSafeLocale } from "@/lib/safe-i18n";
import { useIsCustomerLoggedIn } from "@/lib/use-customer-login";

/** Warna manik: hitam, selaras dengan palet toko (ikon aktif putih). */
const ACCENT = "#111111";

type NavItem = {
  href: string;
  label: string;
  /** Ikon garis 24×24. */
  icon: ReactNode;
  match: (path: string) => boolean;
};

/** Path tanpa prefix locale supaya pencocokan tidak bergantung bahasa. */
function barePath(pathname: string | null): string {
  return (pathname ?? "/").replace(/^\/(id|en)(?=\/|$)/, "") || "/";
}

const ITEMS: NavItem[] = [
  {
    href: "/",
    label: "Beranda",
    match: (p) => p === "/",
    icon: (
      <>
        <path d="M3.5 10.6 12 3.9l8.5 6.7" />
        <path d="M5.7 9.2v9.1a1.6 1.6 0 0 0 1.6 1.6h9.4a1.6 1.6 0 0 0 1.6-1.6V9.2" />
        <path d="M9.9 19.9v-4.8a1.2 1.2 0 0 1 1.2-1.2h1.8a1.2 1.2 0 0 1 1.2 1.2v4.8" />
      </>
    ),
  },
  {
    href: "/katalog",
    label: "Katalog",
    match: (p) => p.startsWith("/katalog"),
    icon: (
      <>
        <rect x="4" y="4" width="6.6" height="6.6" rx="1.7" />
        <rect x="13.4" y="4" width="6.6" height="6.6" rx="1.7" />
        <rect x="4" y="13.4" width="6.6" height="6.6" rx="1.7" />
        <rect x="13.4" y="13.4" width="6.6" height="6.6" rx="1.7" />
      </>
    ),
  },
  {
    href: "/open-order",
    label: "Open Order",
    match: (p) => p.startsWith("/open-order"),
    icon: <path d="M8.6 4 4 6.9l1.9 3.5 2.1-1.1V20h8V9.3l2.1 1.1L20 6.9 15.4 4a3.6 3.6 0 0 1-6.8 0Z" />,
  },
  {
    href: "/akun/pesanan",
    label: "Pesanan",
    match: (p) => p.startsWith("/akun/pesanan"),
    icon: (
      <>
        <path d="M12 3.2 4.2 7.3v9.4l7.8 4.1 7.8-4.1V7.3L12 3.2Z" />
        <path d="m4.4 7.4 7.6 4.1 7.6-4.1M12 11.5v9.1" />
      </>
    ),
  },
  {
    href: "/akun",
    label: "Akun",
    match: (p) => p === "/akun" || (p.startsWith("/akun") && !p.startsWith("/akun/pesanan")),
    icon: (
      <>
        <circle cx="12" cy="8.5" r="3.7" />
        <path d="M4.9 20.1a7.35 7.35 0 0 1 14.2 0" />
      </>
    ),
  },
];

const BAR_ITEMS: MeniscusItem[] = ITEMS.map(({ label, icon }) => ({ label, icon, accent: ACCENT }));

export default function MobileBottomNav() {
  const pathname = usePathname();
  const router = useRouter();
  const locale = useSafeLocale();
  const customerLoggedIn = useIsCustomerLoggedIn();
  const bare = barePath(pathname);

  // Halaman di luar lima menu (mis. /cart): manik tetap di menu terakhir yang cocok.
  const last = useRef(0);
  const found = ITEMS.findIndex((item) => item.match(bare));
  if (found >= 0) last.current = found;
  else if (bare.startsWith("/cart")) last.current = 1; // keranjang = konteks belanja → manik di Katalog
  const active = last.current;

  const tujuan = (href: string) => (href === "/" ? (customerLoggedIn ? `/${locale}/akun` : `/${locale}`) : `/${locale}${href}`);
  function go(index: number) {
    router.push(tujuan(ITEMS[index].href));
  }

  return (
    <>
    {/* HP: menempel penuh di dasar layar. Tinggi 62px = --mobile-nav-h di globals.css. */}
    <nav
      aria-label="Navigasi bawah"
      className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white"
      style={{ borderTop: "1px solid rgba(0,0,0,.08)", paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <ul className="grid grid-cols-5 h-[61px] px-1">
        {ITEMS.map((item, i) => {
          const on = i === active;
          return (
            <li key={item.href}>
              <Link
                prefetch={false}
                href={tujuan(item.href)}
                aria-current={on ? "page" : undefined}
                className="flex h-full flex-col items-center justify-center gap-1 font-ui text-[11px] leading-none whitespace-nowrap transition-colors duration-200 active:opacity-60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-black"
                style={{ color: on ? "#111" : "#6f6f6f", fontWeight: on ? 600 : 500, WebkitTapHighlightColor: "transparent" }}
              >
                <svg viewBox="0 0 24 24" width={23} height={23} fill="none" stroke="currentColor" strokeWidth={on ? 2 : 1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  {item.icon}
                </svg>
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
    <nav
      aria-label="Navigasi bawah"
      className="max-md:hidden lg:hidden fixed bottom-0 inset-x-0 z-40 flex justify-center px-3 pointer-events-none"
      style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 8px)" }}
    >
      <div className="pointer-events-auto w-full max-w-[460px]">
        <MeniscusTabBar
          items={BAR_ITEMS}
          value={active}
          onChange={(i) => {
            // Ketuk menu yang sedang dibuka di halaman induknya = diam; dari subhalaman = kembali ke induk.
            if (bare !== ITEMS[i].href) go(i);
          }}
          theme="light"
          height={72}
          ariaLabel="Navigasi bawah"
        />
      </div>
    </nav>
    </>
  );
}
