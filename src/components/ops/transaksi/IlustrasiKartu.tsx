/**
 * Ilustrasi kecil di sudut kartu ringkasan menu Transaksi (panel admin). Murni hiasan (`aria-hidden`), warna rata.
 * Warnanya mengikuti tema panel lewat `--il-1..4` (lihat `.k-il` di `panel-transaksi.css`).
 */
export type JenisIlustrasi = "transaksi" | "omset" | "bayar" | "proses";

const GAMBAR: Record<JenisIlustrasi, React.ReactNode> = {
  // Tas belanja + struk
  transaksi: (
    <>
      <path className="s" d="M50 8h34v58l-5.7-4-5.7 4-5.6-4-5.7 4-5.6-4-5.7 4z" />
      <path className="ld" d="M57 20h20M57 29h20M57 38h12" />
      <path className="a" d="M12 34h44l5 50H7z" />
      <path className="d" d="M7.9 75h52.2l.9 9H7z" />
      <path className="lw" d="M23 43v-9c0-15 22-15 22 0v9" />
      <circle className="b" cx="72" cy="72" r="13" />
      <path className="lw" d="m66 72 4.5 4.5L79 68" />
    </>
  ),
  // Dompet + tumpukan koin
  omset: (
    <>
      <path className="s" d="M22 24 66 10l6 20H22z" />
      <path className="a" d="M8 28h62a7 7 0 0 1 7 7v38a7 7 0 0 1-7 7H15a7 7 0 0 1-7-7z" />
      <path className="d" d="M8 28h62a7 7 0 0 1 7 7v2H8z" />
      <path className="w" d="M56 48h24v16H56a8 8 0 0 1 0-16z" />
      <circle className="b" cx="58" cy="56" r="3.5" />
      <path className="b" d="M64 74h26v11a4 4 0 0 1-4 4H68a4 4 0 0 1-4-4z" />
      <ellipse className="s" cx="77" cy="74" rx="13" ry="4.5" />
      <path className="ld" d="M64 81.5c4 4 22 4 26 0" />
    </>
  ),
  // Tagihan + jam
  bayar: (
    <>
      <path className="s" d="M12 10h42l12 12v58H12z" />
      <path className="a" d="M54 10v12h12z" />
      <path className="ld" d="M22 32h30M22 42h30M22 52h16" />
      <circle className="a" cx="66" cy="64" r="22" />
      <circle className="w" cx="66" cy="64" r="16" />
      <path className="lb" d="M66 54v10l7 5" />
    </>
  ),
  // Paket + truk
  proses: (
    <>
      <path className="b" d="M18 10h32v26H18z" />
      <path className="w" d="M30 10h8v11h-8z" />
      <path className="a" d="M6 38h50v36H6z" />
      <path className="s" d="M56 48h16l14 13v13H56z" />
      <path className="d" d="M62 53h8l8 8H62z" />
      <path className="lw" d="M15 48h18M15 57h11" />
      <circle className="d" cx="22" cy="76" r="9" />
      <circle className="w" cx="22" cy="76" r="3.5" />
      <circle className="d" cx="70" cy="76" r="9" />
      <circle className="w" cx="70" cy="76" r="3.5" />
    </>
  ),
};

export default function IlustrasiKartu({ jenis }: { jenis: JenisIlustrasi }) {
  return (
    <svg className="k-il" viewBox="0 0 96 92" aria-hidden="true" focusable="false">
      {GAMBAR[jenis]}
    </svg>
  );
}
