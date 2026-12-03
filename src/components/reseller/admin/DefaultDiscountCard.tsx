import type { CatalogUpdate } from "./api";

/** Helper update massal untuk tab Produk & Harga. */
export function buildDiscountUpdates(ids: string[], percent: number | null): CatalogUpdate[] {
  return ids.map((id) => ({ id, reseller_discount_percent: percent }));
}

export function buildEnabledUpdates(ids: string[], enabled: boolean): CatalogUpdate[] {
  return ids.map((id) => ({ id, reseller_enabled: enabled }));
}
