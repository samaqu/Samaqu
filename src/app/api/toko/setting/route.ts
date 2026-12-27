import { NextResponse } from "next/server";
import { bacaSetting } from "@/lib/toko-cache";

export const dynamic = "force-static";
/** Cadangan saja: perubahan pengaturan membuang cache ini seketika. */
export const revalidate = 21600;

export async function GET() {
  return NextResponse.json(await bacaSetting());
}
