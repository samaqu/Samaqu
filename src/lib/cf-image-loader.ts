import type { ImageLoaderProps } from "next/image";
import { cloudinaryUrl } from "@/lib/cloudinary";
import { IMG_HOST, toImgUrl } from "@/lib/image-url";

/**
 * Loader `next/image` yang TIDAK memakai `/_next/image` (Vercel Image Optimization).
 *
 * - Media R2 (host lama `samaqu-media.samaqu.workers.dev` atau `img.samaqu.id`) →
 *   `img.samaqu.id/cdn-cgi/image/...` (Cloudflare Images Transformations): resize + AVIF/WebP
 *   otomatis sesuai header Accept browser. Disajikan dari CDN Cloudflare, bukan Vercel.
 * - Cloudinary → transformasi Cloudinary sendiri (helper yang sudah ada).
 * - Sumber lain (Supabase, aset lokal `/…`) → dikembalikan apa adanya (jalur lama, belum dioptimasi).
 *
 * Lebar dibulatkan ke ember tetap supaya jumlah transformasi unik (kuota 5.000/bulan) kecil
 * dan URL stabil/ter-cache. Kualitas default 75 (sama dengan perilaku `next/image` sebelumnya).
 */
const WIDTH_BUCKETS = [200, 400, 828, 1200, 1920];

export default function cfImageLoader({ src, width, quality }: ImageLoaderProps): string {
  const w = WIDTH_BUCKETS.find((b) => b >= width) ?? WIDTH_BUCKETS[WIDTH_BUCKETS.length - 1];

  if (src.includes("res.cloudinary.com")) return cloudinaryUrl(src, { width: w });

  let url: URL;
  try {
    url = new URL(toImgUrl(src));
  } catch {
    return src; // path relatif (aset lokal)
  }
  if (url.origin !== new URL(IMG_HOST).origin) return src;

  return `${url.origin}/cdn-cgi/image/width=${w},quality=${quality ?? 75},format=auto${url.pathname}`;
}
