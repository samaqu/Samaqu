/** Kartu produk live chat yang cocok dengan jawaban. Murni, diuji di scripts/test-chat-kartu.mts. */
export interface KartuUkuran {
  name?: string;
  price: number;
  /** Ukuran yang dijual → harganya. Kosong = produk tanpa ukuran baju. */
  sizePrices?: Record<string, number>;
  /** Punya ukuran yang bisa Pre-Order. */
  po?: boolean;
}

/** "2xl" → "XXL", "xxxl" → "3XL" (bentuk di katalog). */
export function normalUkuran(value: unknown): string {
  return String(value ?? "").trim().toUpperCase().replace(/^2XL$/, "XXL").replace(/^XXXL$/, "3XL");
}

/**
 * Jawaban menyebut 3XL: hanya produk yang punya 3XL yang ditampilkan, dengan harga 3XL-nya.
 * Jawaban menawarkan Pre-Order: produk yang tidak bisa Pre-Order (mis. kain C-01) tidak ikut tampil.
 * shortcut: hanya 3XL, karena ukuran lain ada di hampir semua produk; perluas kalau ukuran lain ikut terbatas.
 */
export function kartuUntukJawaban<T extends KartuUkuran>(semua: T[], answer: string): T[] {
  // Pencarian bisa melebar ke warna lain; yang tampil hanya warna yang disebut di jawaban (kalau ada yang cocok).
  const teks = answer.toLowerCase();
  const disebut = semua.filter((card) => {
    const warna = String(card.name || "").replace(/^(thobe|kandora|koko|vest)\s+/i, "").replace(/\s+[a-c]-\d+$/i, "").toLowerCase();
    return warna !== "" && teks.includes(warna);
  });
  const cards = disebut.length ? disebut : semua;
  if (!/\b(3XL|XXXL)\b/i.test(answer)) {
    // "belum bisa pre-order" bukan tawaran.
    const tawaran = answer.replace(/\b(belum|tidak|nggak|gak|ga)\s+(bisa|ada|tersedia)\s+(lewat\s+)?pre-?order/gi, "");
    const po = /pre-?order/i.test(tawaran) ? cards.filter((card) => card.po) : [];
    return po.length ? po : cards;
  }
  return cards.flatMap((card) => (card.sizePrices?.["3XL"] ? [{ ...card, price: card.sizePrices["3XL"] }] : []));
}

export interface UkuranProduk {
  nama: string;
  kain: string;
  series: string;
  ukuran: { size: string; stok: number; po: boolean }[];
}

/**
 * Status tiap ukuran per barang + kain, dihitung dari SEMUA hasil pencarian. Tanpa ini model menyimpulkan "kosong, harus
 * pre-order" dari beberapa series saja, padahal series lain masih punya ukuran itu.
 */
export function ringkasUkuran(rows: UkuranProduk[]): string {
  const grup = new Map<string, Map<string, { ada: string[]; po: string[] }>>();
  for (const row of rows) {
    const kunci = `${row.nama} kain ${row.kain}`;
    const perUkuran = grup.get(kunci) ?? new Map<string, { ada: string[]; po: string[] }>();
    grup.set(kunci, perUkuran);
    for (const u of row.ukuran) {
      const isi = perUkuran.get(u.size) ?? { ada: [], po: [] };
      perUkuran.set(u.size, isi);
      if (u.stok > 0) isi.ada.push(`${row.series || row.nama}${u.stok <= 2 ? " (tinggal sedikit)" : ""}`);
      else if (u.po) isi.po.push(row.series || row.nama);
    }
  }
  const urut = ["XS", "S", "M", "L", "XL", "XXL", "3XL"];
  return [...grup]
    .map(([kunci, perUkuran]) => {
      const bagian = [...perUkuran]
        .sort((a, b) => urut.indexOf(a[0]) - urut.indexOf(b[0]))
        .map(([size, { ada, po }]) =>
          ada.length
            ? `${size}: ADA di ${ada.join(", ")}${po.length ? `; pre-order di ${po.join(", ")}` : ""}`
            : po.length
              ? `${size}: kosong di semua series, PRE-ORDER BISA di ${po.join(", ")}`
              : `${size}: kosong di semua series, pre-order tidak bisa`,
        );
      return `* ${kunci} -> ${bagian.join(" | ")}`;
    })
    .join("\n");
}
