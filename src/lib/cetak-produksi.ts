import { supabase } from "@/lib/supabase";

const JALUR = "/api/ops/preorder/produksi";

async function kirim(method: "POST" | "PATCH", body: unknown, gagal: string): Promise<Response> {
  const { data } = await supabase.auth.getSession();
  const res = await fetch(JALUR, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token || ""}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || gagal);
  return res;
}

export interface TandaProduksi {
  order_number: string;
  /** Sidik isi yang dicetak / dilihat admin (`produksi_key`). */
  key: string;
}

/** Simpan atau cabut tanda "Dicetak". */
export async function tandaiProduksi(orders: TandaProduksi[], printed: boolean): Promise<void> {
  await kirim("PATCH", { orders, printed }, "Tanda cetak gagal disimpan.");
}

/**
 * Unduh satu PDF produksi berisi semua PO yang diminta (satu lembar per PO, atau `ringkas` = dirapatkan), lalu tandai "Dicetak". Tanda baru disimpan SETELAH berkasnya
 * diterima, supaya unduhan yang putus tidak membuat PO dikira sudah dicetak.
 */
export async function cetakProduksi(orderNumbers: string[], ringkas = false): Promise<void> {
  const res = await kirim("POST", { order_numbers: orderNumbers, ringkas }, "Gagal membuat PDF produksi.");
  const tanda: TandaProduksi[] = JSON.parse(res.headers.get("X-Produksi-Keys") || "[]");
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "")?.[1] || "PO-Produksi.pdf";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  try {
    await tandaiProduksi(tanda, true);
  } catch {
    throw new Error("PDF sudah terunduh, tapi tandanya gagal disimpan. Pilih lagi PO-nya, lalu klik Tandai sudah dicetak.");
  }
}
