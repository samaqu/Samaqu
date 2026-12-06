import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

// The Base44 sandbox preview proxies the dev server through `3000-<suffix>`, so the
// browser's Origin differs from localhost and Next blocks dev assets/HMR for it.
// Sandbox-only: enabled just when BASE44_PREVIEW_MODE === "1" (unset ⇒ original config).
const previewHostSuffix = process.env.BASE44_PUBLIC_HOST_SUFFIX;
const allowedDevOrigins =
  process.env.BASE44_PREVIEW_MODE === "1" && previewHostSuffix
    ? [`3000-${previewHostSuffix}`]
    : undefined;

/**
 * Header keamanan untuk semua respons.
 *
 * Sengaja tanpa `Content-Security-Policy` yang memblokir: aplikasi memuat Meta Pixel,
 * Vercel Analytics, Supabase Storage, Cloudinary, dan iframe embed. CSP ketat akan
 * memutus salah satunya. Rekomendasi CSP ada di laporan audit (mode report-only dulu).
 *
 * `X-Frame-Options: SAMEORIGIN` + `frame-ancestors 'self'` menjaga klikjacking tanpa
 * memblokir embed internal. Kalau suatu saat butuh embed lintas domain, ubah di sini.
 */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    // Kamera hanya untuk pengunjung biasa; kamera/mikrofon tidak dipakai fitur lain.
    value: "camera=(self), microphone=(), geolocation=(self), payment=(), usb=(), interest-cohort=()",
  },
  {
    key: "Strict-Transport-Security",
    // 2 tahun, berlaku untuk subdomain. Domain produksi selalu HTTPS (Vercel).
    value: "max-age=63072000; includeSubDomains",
  },
  { key: "X-DNS-Prefetch-Control", value: "on" },
];

/**
 * Redirect permanen (301) URL lama WordPress → halaman padanan di situs sekarang.
 *
 * Aturannya:
 *  - Hanya path yang memang SUDAH TIDAK ADA route-nya. `/cart`, `/akun`, `/akun/login`,
 *    `/akun/register`, dan `/feed/meta.csv` adalah route aktif sekarang → sengaja TIDAK
 *    di-redirect (aturan hanya menyasar path lama tanpa prefix locale seperti `/register`).
 *  - Query string tidak ditangani di sini, jadi `/?p=123` / `/?page_id=…` tidak tersentuh.
 *  - Versi ber-locale dibuat eksplisit: `/id/...` → `/id/...`, `/en/...` → `/en/...`.
 *  - Dipasang di `next.config.ts` (bukan middleware) supaya dievaluasi SEBELUM locale
 *    routing, sehingga `/contact` tidak sempat di-rewrite jadi `/<locale>/contact`.
 *
 * Catatan: file ini tidak bisa memakai alias `@/…`, jadi daftar locale ditulis di sini.
 */
const LOCALES = ["id", "en"] as const;

/** Pasangan path lama → tujuan (tanpa prefix locale). "/" berarti beranda. */
const LEGACY_PATHS: { source: string; destination: string }[] = [
  { source: "/contact", destination: "/faq#hubungi" },
  { source: "/contact-us", destination: "/faq#hubungi" },
  { source: "/hubungi-kami", destination: "/faq#hubungi" },
  { source: "/about", destination: "/tentang-kami" },
  { source: "/about-us", destination: "/tentang-kami" },
  { source: "/shop", destination: "/katalog" },
  { source: "/product/:path*", destination: "/katalog" },
  { source: "/category/:path*", destination: "/katalog" },
  { source: "/tag/:path*", destination: "/katalog" },
  { source: "/my-account", destination: "/akun" },
  // `/register` lama (WordPress) → daftar akun. Route sekarang hidup di `/akun/register`,
  // jadi `/register` sendiri memang 404 tanpa aturan ini.
  { source: "/register", destination: "/akun/register" },
  { source: "/login", destination: "/akun/login" },
  { source: "/wp-login.php", destination: "/" },
  { source: "/wp-admin/:path*", destination: "/" },
  { source: "/xmlrpc.php", destination: "/" },
];

function legacyRedirects() {
  const rules: { source: string; destination: string; permanent: boolean }[] = [];
  const localize = (locale: string, path: string) => (path === "/" ? `/${locale}` : `/${locale}${path}`);

  for (const rule of LEGACY_PATHS) {
    rules.push({ ...rule, permanent: true });
  }

  // /feed: route aktif hanya "/feed/meta.csv". Sisanya (feed WordPress) diarahkan ke beranda.
  rules.push({ source: "/feed", destination: "/", permanent: true });
  rules.push({ source: "/feed/:path((?!meta\\.csv$).*)", destination: "/", permanent: true });

  // Sitemap WordPress → sitemap Next.
  rules.push({ source: "/sitemap_index.xml", destination: "/sitemap.xml", permanent: true });
  rules.push({ source: "/wp-sitemap.xml", destination: "/sitemap.xml", permanent: true });

  for (const locale of LOCALES) {
    for (const rule of LEGACY_PATHS) {
      rules.push({
        source: `/${locale}${rule.source}`,
        destination: localize(locale, rule.destination),
        permanent: true,
      });
    }
    rules.push({ source: `/${locale}/feed`, destination: `/${locale}`, permanent: true });
    rules.push({ source: `/${locale}/feed/:path((?!meta\\.csv$).*)`, destination: `/${locale}`, permanent: true });
    rules.push({ source: `/${locale}/sitemap_index.xml`, destination: "/sitemap.xml", permanent: true });
    rules.push({ source: `/${locale}/wp-sitemap.xml`, destination: "/sitemap.xml", permanent: true });
  }

  // Redirect lama ini hanya untuk toko. Subdomain portal affiliate punya halamannya sendiri (middleware me-rewrite ke /affiliate/*),
  // mis. /login: tanpa pengecualian ini `affiliate.samaqu.id/login` terlempar ke /akun/login (404) dan affiliate tidak bisa masuk.
  return rules.map((rule) => ({ ...rule, missing: [{ type: "host" as const, value: "affiliate.samaqu.id" }] }));
}

const nextConfig: NextConfig = {
  async redirects() {
    return legacyRedirects();
  },
  async headers() {
    // Aset publik di folder ini jarang diganti. Cache 7 hari + revalidasi latar
    // supaya pengunjung berulang tidak mengunduh ulang (hemat CDN Requests).
    const publicMediaHeaders = [
      { key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400" },
    ];
    const publicMediaFolders = [
      "/images/:path*",
      "/fonts/:path*",
      "/video/:path*",
      "/series/:path*",
      "/products/:path*",
      "/promo/:path*",
      "/bio-images/:path*",
      "/campaign/:path*",
      "/assets/:path*",
      "/garansi/:path*",
    ];
    return [
      {
        // Semua route, termasuk API dan aset statis.
        source: "/:path*",
        headers: securityHeaders,
      },
      ...publicMediaFolders.map((source) => ({ source, headers: publicMediaHeaders })),
      // Favicon diminta di setiap pindah halaman; tanpa cache panjang tiap kali dihitung 1 CDN Request.
      { source: "/favicon.ico", headers: publicMediaHeaders },
      { source: "/favicon.svg", headers: publicMediaHeaders },
    ];
  },
  images: {
    // Semua `next/image` memakai loader Cloudflare (bukan `/_next/image` Vercel), jadi
    // `formats`, `minimumCacheTTL`, dan `remotePatterns` tidak dipakai lagi. Format (AVIF/WebP)
    // dipilih Cloudflare lewat header Accept; cache diatur header R2 (immutable 1 tahun).
    loader: "custom",
    loaderFile: "./src/lib/cf-image-loader.ts",
  },
  experimental: {
    // Didaftarkan supaya resolusi import tetap eksplisit kalau ada penambahan ikon baru.
    // Catatan: paket ini sudah `sideEffects: false`, jadi tree-shaking tetap bekerja
    // tanpanya — daftar ini bukan penghematan ukuran bundle.
    optimizePackageImports: ["framer-motion", "lucide-react", "@phosphor-icons/react"],
  },
  // Font laporan PDF dibaca dari filesystem saat request (bukan lewat import), jadi
  // perlu didaftarkan eksplisit supaya ikut ter-bundle di deploy serverless.
  outputFileTracingIncludes: {
    "/api/ops/leads/report": ["./src/assets/fonts/**"],
  },
  ...(allowedDevOrigins ? { allowedDevOrigins } : {}),
};

export default withNextIntl(nextConfig);
