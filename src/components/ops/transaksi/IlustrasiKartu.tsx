/**
 * Ikon dua warna di pojok kartu ringkasan menu Transaksi (panel admin). Murni hiasan (`aria-hidden`).
 * Warnanya mengikuti tema panel lewat `--il-1..3` (lihat `.k-il` di `panel-transaksi.css`).
 */
export type JenisIlustrasi = "transaksi" | "omset" | "bayar" | "proses";

const GAMBAR: Record<JenisIlustrasi, React.ReactNode> = {
  // Tas belanja
  transaksi: <><path className="f" d="M5.2 8.5h13.6l1.2 12H4z" /><path className="x" d="M8.7 11.5V7a3.3 3.3 0 0 1 6.6 0v4.5" /></>,
  // Dompet
  omset: <><path d="M4 7.5 15.5 4v3.5" /><path className="f" d="M3.5 7.5h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" /><path className="x" d="M20.5 12H16a2 2 0 0 0 0 4h4.5" /></>,
  // Jam (menunggu pembayaran)
  bayar: <><circle className="f" cx="12" cy="12" r="8.7" /><path className="x" d="M12 7v5.3l3.4 2" /></>,
  // Paket
  proses: <><path className="f" d="m12 3.3 8 4.2v9l-8 4.2-8-4.2v-9z" /><path d="m4 7.5 8 4.3 8-4.3M12 11.8v8.9" /><path className="x" d="m8 5.4 8 4.3v3.3" /></>,
};

export default function IlustrasiKartu({ jenis }: { jenis: JenisIlustrasi }) {
  return (
    <span className="k-il" aria-hidden="true">
      <svg viewBox="0 0 24 24" focusable="false">{GAMBAR[jenis]}</svg>
    </span>
  );
}
