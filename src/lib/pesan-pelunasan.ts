import { isPaketItem, labelItemName, titleWithVariant, variantName } from "./item-label";
import { lenganModelLabel } from "./lengan-pendek";

type Item = {
  product_id?: string | null; product_name?: string | null; series?: string | null;
  color?: string | null; size?: string | null; quantity?: number | null; lengan_model?: string | null;
};

/** "1 x Thobe Superblack Imalah, size XL"; Cover/Kabak cukup nama variannya, tanpa ukuran. */
function barisBarang(item: Item): string {
  const qty = Number(item.quantity) || 1;
  if (isPaketItem(item)) return `${qty} x ${variantName(item.color) || variantName(item.series) || item.product_name}`;
  const dasar = labelItemName({ product_name: item.product_name, series: variantName(item.series) });
  const nama = titleWithVariant(titleWithVariant(dasar, item.color, " "), lenganModelLabel(item), " ");
  const size = variantName(item.size);
  return `${qty} x ${nama}${size ? `, size ${size}` : ""}`;
}

/** Teks WA tombol "Ingatkan Pelunasan": pre-order ber-DP yang barangnya sudah jadi. */
export function pesanPelunasanPO(order: { order_number: string; balance_due: number; items?: Item[] | null }): string {
  return [
    "Halo Ka, pre-ordernya sudah jadi.",
    [`No. pesanan: ${order.order_number}`, ...(order.items || []).map(barisBarang)].join("\n"),
    `Tinggal pelunasan sisanya ya:\nRp${Number(order.balance_due).toLocaleString("id-ID")}`,
    // shortcut: rekening ditulis tetap, ambil dari payment_methods kalau rekeningnya pernah ganti
    "Transfer ke:\nBank BSI 7153280058\na.n. Ardo Babus Abdullah",
    "Kalau sudah transfer, kirim bukti transfernya di sini ya. Paketnya langsung saya siapkan untuk dikirim.",
  ].join("\n\n");
}
