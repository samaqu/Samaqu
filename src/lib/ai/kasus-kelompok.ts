/** Gabung kasus per nomor dan pisahkan yang sudah ada pesanan/draft SESUDAH kasus terakhirnya. */
export interface KasusMentah { id: string; sender: string; created_at: string; [k: string]: unknown }
export interface Pesanan { phone: string; nomor: string; at: string }

const ekor = (v: string) => String(v || "").replace(/\D/g, "").slice(-10);

/** `rows` terbaru dulu. Yang mewakili tiap nomor = kasus terbarunya. */
export function kelompokkanKasus<T extends KasusMentah>(rows: T[], pesanan: Pesanan[]) {
  const perNomor = new Map<string, T & { jumlah: number }>();
  for (const r of rows) {
    const ada = perNomor.get(ekor(r.sender));
    if (ada) ada.jumlah++;
    else perNomor.set(ekor(r.sender), { ...r, jumlah: 1 });
  }
  const menunggu: Array<T & { jumlah: number }> = [];
  const beres: Array<T & { jumlah: number; pesanan: string }> = [];
  for (const [nomor, kasus] of perNomor) {
    const cocok = pesanan.find((p) => ekor(p.phone) === nomor && Date.parse(p.at) >= Date.parse(kasus.created_at));
    if (cocok) beres.push({ ...kasus, pesanan: cocok.nomor });
    else menunggu.push(kasus);
  }
  return { menunggu, beres };
}
