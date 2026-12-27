import { NextResponse } from "next/server";
import { bacaKatalog } from "@/lib/toko-cache";

export const dynamic = "force-static";
/** Cadangan saja: perubahan produk membuang cache ini seketika. Jarang, karena tiap penulisan memakai kuota ISR. */
export const revalidate = 21600;

export async function GET() {
  return NextResponse.json(await bacaKatalog());
}
