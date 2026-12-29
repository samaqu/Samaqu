/** Kartu produk live chat yang cocok dengan jawaban. Murni, diuji di scripts/test-chat-kartu.mts. */
export interface KartuUkuran {
  price: number;
  /** Ukuran yang dijual → harganya. Kosong = produk tanpa ukuran baju. */
  sizePrices?: Record<string, number>;
}

/** "2xl" → "XXL", "xxxl" → "3XL" (bentuk di katalog). */
export function normalUkuran(value: unknown): string {
  return String(value ?? "").trim().toUpperCase().replace(/^2XL$/, "XXL").replace(/^XXXL$/, "3XL");
}

/**
 * Jawaban menyebut 3XL: hanya produk yang punya 3XL yang ditampilkan, dengan harga 3XL-nya.
 * shortcut: hanya 3XL, karena ukuran lain ada di hampir semua produk; perluas kalau ukuran lain ikut terbatas.
 */
export function kartuUntukJawaban<T extends KartuUkuran>(cards: T[], answer: string): T[] {
  if (!/\b(3XL|XXXL)\b/i.test(answer)) return cards;
  return cards.flatMap((card) => (card.sizePrices?.["3XL"] ? [{ ...card, price: card.sizePrices["3XL"] }] : []));
}
