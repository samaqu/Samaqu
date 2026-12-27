import { formatRupiah } from "@/components/ops/transaksi/transaksi-format";
import "./cetak-massal.css";

/** Ringkasan di tab "Sisa DP belum lunas": total yang masih harus dibayar customer dari daftar yang sedang tampil. */
export default function KartuSisaDp({ daftar, periode }) {
  if (daftar.length === 0) return null;
  const jumlah = (ambil) => daftar.reduce((sum, order) => sum + (Number(ambil(order)) || 0), 0);
  const sisa = jumlah((order) => order.balance_due);
  const total = jumlah((order) => order.total);
  const masuk = Math.max(0, total - sisa);
  const persen = total > 0 ? Math.round((masuk / total) * 100) : 0;

  return (
    <section className="cm-kartu dp-kartu" aria-label="Total sisa DP" data-testid="po-sisa-dp">
      <div>
        <p>Sisa yang belum dibayar</p>
        <strong className="dp-sisa">Rp {formatRupiah(sisa)}</strong>
        <p>
          {daftar.length} pre-order · {periode}
        </p>
      </div>
      <dl className="dp-rinci">
        <div>
          <dt>DP sudah masuk</dt>
          <dd>Rp {formatRupiah(masuk)}</dd>
        </div>
        <div>
          <dt>Total pesanan</dt>
          <dd>Rp {formatRupiah(total)}</dd>
        </div>
      </dl>
      <div className="cm-garis" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={persen} aria-label="Bagian yang sudah dibayar">
        <i style={{ transform: `scaleX(${persen / 100})` }} />
      </div>
    </section>
  );
}
