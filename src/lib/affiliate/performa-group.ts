/**
 * Pengelompokan tabel "Performa Berdasarkan". Fungsi murni, diuji di performa-group.test.mjs.
 * Setiap klik dan pesanan masuk tepat satu baris, jadi jumlah tiap tab sama dengan total periode.
 */

export interface PerformaLink {
  id: string;
  code: string;
  campaign: string | null;
  source: string | null;
  product_name: string | null;
}

export interface PerformaOrder {
  status: string;
  subtotal: number;
  items: { product_name: string | null }[];
  commission?: { link_id: string | null; amount: number; status: string } | null;
}

export interface PerformaRow {
  key: string;
  clicks: number;
  orders: number;
  sales: number;
  commission: number;
}

/** Pesanan yang dicatat admin dengan kode affiliate tidak punya tautan. */
const NO_LINK = "Tanpa tautan";

function orderedProduct(order: PerformaOrder | null): string {
  const names = new Set((order?.items || []).map((i) => i.product_name).filter(Boolean) as string[]);
  if (names.size === 0) return "Produk lain";
  return names.size === 1 ? [...names][0] : "Beberapa produk";
}

export function groupPerforma(
  links: PerformaLink[],
  clicks: { link_id: string | null }[],
  orders: PerformaOrder[],
) {
  const linkMap = new Map(links.map((l) => [l.id, l]));

  const group = (keyOf: (link: PerformaLink | undefined, order: PerformaOrder | null) => string) => {
    const map = new Map<string, PerformaRow>();
    const row = (key: string) => {
      const found = map.get(key) || { key, clicks: 0, orders: 0, sales: 0, commission: 0 };
      map.set(key, found);
      return found;
    };
    for (const click of clicks) row(keyOf(linkMap.get(click.link_id || ""), null)).clicks += 1;
    for (const order of orders) {
      const current = row(keyOf(linkMap.get(order.commission?.link_id || ""), order));
      current.orders += 1;
      if (!["dibatalkan", "pending"].includes(order.status)) current.sales += Number(order.subtotal || 0);
      if (order.commission && order.commission.status !== "ditolak") {
        current.commission += Number(order.commission.amount || 0);
      }
    }
    return [...map.values()];
  };

  return {
    byProduct: group((link, order) => link?.product_name || orderedProduct(order)),
    byLink: group((link) => link?.code || NO_LINK),
    byCampaign: group((link) => (link ? link.campaign || "Tanpa kampanye" : NO_LINK)),
    bySource: group((link) => (link ? link.source || "Tanpa sumber" : NO_LINK)),
  };
}

/**
 * Jumlah pesanan per id produk. Pesanan lewat tautan dihitung ke produk tautannya; pesanan yang
 * dicatat admin (tanpa tautan) ke tiap produk di dalamnya, satu kali walau ukurannya beberapa.
 */
export function countOrdersByProduct(
  productByLink: Map<string, string>,
  commissions: { link_id: string | null; breakdown: { productId: string }[] | null }[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const c of commissions) {
    const linked = productByLink.get(c.link_id || "");
    const products = linked ? [linked] : new Set((c.breakdown || []).map((b) => b.productId));
    for (const id of products) counts.set(id, (counts.get(id) || 0) + 1);
  }
  return counts;
}
