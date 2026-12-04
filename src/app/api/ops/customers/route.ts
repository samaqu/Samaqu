import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isOpsAdmin, unauthorized } from "@/lib/ops-auth";
import { buildCustomerDirectory } from "@/lib/customer-directory";
import { activationLinkIfPending } from "@/lib/customer-activation";
import { notifyCustomerActivationLink } from "@/lib/fonnte";

/**
 * Pusat data pelanggan untuk dashboard ops (`/ops/pelanggan`) — sumber yang sama
 * dengan panel Pelanggan admin (`/api/admin/customers`), hanya beda gerbang auth
 * (admin SAMAQU) dan bentuk respons (`{ items }`, mengikuti route /api/ops/* lain).
 */
export async function GET(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();

  const items = await buildCustomerDirectory(getSupabaseAdmin());
  return NextResponse.json({ items });
}

/** Kirim ulang link buat password. Nomor diambil dari database, bukan dari klien. */
export async function POST(req: NextRequest) {
  if (!(await isOpsAdmin(req))) return unauthorized();

  const id = String((await req.json().catch(() => null))?.id || "");
  const { data: customer } = await getSupabaseAdmin().from("customers").select("name, whatsapp").eq("id", id).maybeSingle();
  if (!customer) return NextResponse.json({ error: "Pelanggan tidak ditemukan" }, { status: 404 });

  const url = await activationLinkIfPending(customer.whatsapp);
  if (!url) return NextResponse.json({ error: "Akun sudah aktif, atau nomor ini punya lebih dari satu akun" }, { status: 409 });

  const sent = await notifyCustomerActivationLink(customer.name, customer.whatsapp, url);
  if (!sent) return NextResponse.json({ error: "WhatsApp gagal terkirim" }, { status: 502 });
  return NextResponse.json({ ok: true });
}
