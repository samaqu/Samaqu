// Halaman cetak laporan kerja admin. Supabase tidak menyajikan HTML dari fungsinya, jadi website hanya meneruskan:
// ambil HTML jadi dari fungsi `laporan-mcp` (tautan terenkripsi, kedaluwarsa 12 jam), lalu sajikan sebagai halaman.
// Tidak ada rahasia di sini dan tidak ada akses data: semua keputusan (siapa boleh melihat apa) ada di fungsi.
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const FUNGSI = (process.env.LAPORAN_FUNGSI_URL || "https://rbjxjdgqtcwwbvuwtlpg.supabase.co/functions/v1/laporan-mcp").replace(/\/+$/, "");

const pesan = (judul: string, isi: string, status: number) =>
  new NextResponse(
    `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>${judul}</title><body style="font-family:system-ui;max-width:520px;margin:15vh auto;padding:0 20px"><h2>${judul}</h2><p>${isi}</p></body>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } },
  );

export async function GET(req: NextRequest) {
  const d = req.nextUrl.searchParams.get("d") || "";
  if (!/^[A-Za-z0-9_-]{20,4000}$/.test(d)) return pesan("Tautan tidak valid", "Minta tautan laporan yang baru lewat Claude.", 400);
  try {
    const res = await fetch(`${FUNGSI}/laporan?d=${d}`, { cache: "no-store" });
    const json = await res.json().catch(() => null);
    if (res.status === 410) return pesan("Tautan sudah kedaluwarsa", "Tautan laporan berlaku 12 jam. Minta tautan yang baru lewat Claude.", 410);
    if (!res.ok || !json?.html) return pesan("Laporan belum bisa dibuka", json?.error || "Coba minta tautan baru lewat Claude.", 502);
    return new NextResponse(String(json.html), {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" },
    });
  } catch {
    return pesan("Laporan belum bisa dibuka", "Server laporan tidak merespons. Coba lagi sebentar lagi.", 502);
  }
}
