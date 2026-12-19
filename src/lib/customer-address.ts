/** Simpan alamat ke buku alamat pelanggan (tabel `saved_addresses`). Server-only. */
import type { getSupabaseAdmin } from "./supabase-admin";
import { localPhone } from "./whatsapp";

type Admin = ReturnType<typeof getSupabaseAdmin>;

export type AlamatBaru = {
  address: string;
  province: string;
  city: string;
  kecamatan: string;
  postal_code: string;
};

/**
 * Tambah alamat baru ke daftar alamat pelanggan. Alamat pertama otomatis jadi alamat utama.
 * `jikaKosong`: hanya simpan kalau buku alamatnya masih kosong (dipakai checkout website).
 * Gagal menyimpan tidak boleh menggagalkan pesanannya: alamat sudah tercatat di pesanan,
 * ini cuma menambahkannya ke buku alamat.
 */
export async function saveCustomerAddress(
  admin: Admin,
  customerId: string | null,
  name: string,
  whatsapp: string,
  shipping: AlamatBaru,
  opsi: { jikaKosong?: boolean } = {},
) {
  if (!customerId) return;
  const { data: existing } = await admin
    .from("saved_addresses")
    .select("id")
    .eq("customer_id", customerId)
    .limit(1);
  const isFirst = (existing || []).length === 0;
  if (opsi.jikaKosong && !isFirst) return;

  const { error } = await admin.from("saved_addresses").insert({
    customer_id: customerId,
    label: "Alamat",
    recipient_name: name || "Pelanggan",
    phone: localPhone(whatsapp),
    address: shipping.address,
    province: shipping.province,
    city: shipping.city,
    kecamatan: shipping.kecamatan,
    postal_code: shipping.postal_code,
    is_default: isFirst,
  });
  if (error) console.error("[ALAMAT] simpan alamat pelanggan:", error.message);
}
