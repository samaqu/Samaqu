/** Pencarian bebas urutan: tiap kata harus jadi AWAL salah satu kata di teks. Ukuran (S, M, L, XL…) harus persis. */
export function cocokKata(teks: string, kueri: string): boolean {
  const pecah = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const kata = pecah(teks);
  return pecah(kueri).every((q) => (/^(xs|s|m|l|xl|xxl|3xl)$/.test(q) ? kata.includes(q) : kata.some((k) => k.startsWith(q))));
}
