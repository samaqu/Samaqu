"use client";

/** Barang yang dijual satu admin (Performa Admin). Cover yang dibayar dan jasa potong ikut; cover gratis hanya jadi keterangan. */

import { useState } from "react";
import Image from "next/image";
import { Gift, Package } from "lucide-react";
import type { ProdukTerjualData, ProdukTerjualRow } from "@/components/ai-performance/ProdukTerjualAi";

export type BarangData = ProdukTerjualData & {
  /** Unit cover & hanger gratis, di luar daftar. */
  gratis: number;
  /** Foto per id produk. */
  foto: Record<string, string>;
};

const bulat = (v: number) => Math.round(v).toLocaleString("id-ID");
const rp = (v: number) => `Rp${bulat(v)}`;
const TERLIHAT = 10;

/** Kunci baris per series = "s:<id produk>"; baris per produk memakai foto series yang paling laku. */
const fotoDari = (row: ProdukTerjualRow, foto: Record<string, string>) =>
  [row.key, ...row.seriesBreakdown.map((s) => s.key)].map((key) => foto[key.replace(/^s:/, "")]).find(Boolean);

function Foto({ src, lebar }: { src?: string; lebar: number }) {
  return (
    <span className="brg-foto" aria-hidden="true">
      {src ? <Image src={src} alt="" width={lebar} height={Math.round(lebar * 1.3)} /> : <Package size={22} />}
    </span>
  );
}

function Ukuran({ row }: { row: ProdukTerjualRow }) {
  const isi = (row.seriesBreakdown.length > 1 ? row.seriesBreakdown : row.sizes).filter((s) => s.label !== "Tanpa ukuran");
  return <div className="brg-ukuran">{isi.map((s) => <span key={s.label}>{s.label}<b>x{s.units}</b></span>)}</div>;
}

export default function BarangTerjual({ data, nama, periode, nominal, tanpaOrder }: {
  data: BarangData | null;
  nama: string;
  periode: string;
  nominal: number;
  tanpaOrder: { closing: number; nominal: number };
}) {
  const [urut, setUrut] = useState<"units" | "revenue">("units");
  const [mode, setMode] = useState<"series" | "product">("series");
  const [semua, setSemua] = useState(false);

  if (!data || data.modes.series.rows.length === 0) {
    return (
      <section className="aip-blok">
        <h2>Barang yang dijual {nama}</h2>
        <p>{data ? `Belum ada barang terjual ${periode === "bulan ini" ? periode : `pada ${periode}`}.` : "Daftar barang belum bisa dimuat. Tekan tombol muat ulang di atas."}</p>
      </section>
    );
  }

  const { rows, totals } = data.modes[mode];
  const urutan = [...rows].sort((a, b) => b[urut] - a[urut] || b.revenue - a.revenue);
  const daftar = urutan.slice(3, semua ? undefined : TERLIHAT);
  /** "Thobe Broken White — Jiharkah" + "Kain B-01" → judul dan keterangan. */
  const teks = (row: ProdukTerjualRow) => {
    const [judul, series] = row.name.split(" \u2014 ");
    return { judul, ket: [series, row.subname].filter(Boolean).join(", ") };
  };

  return (
    <section className="aip-blok">
      <div className="brg-kepala">
        <div>
          <h2>Barang yang dijual {nama}</h2>
          <p><b>{bulat(totals.units)} pcs</b> dari {bulat(data.orders)} pesanan {periode === "bulan ini" ? periode : `pada ${periode}`}</p>
        </div>
        <div className="brg-atur">
          <div role="group" aria-label="Urutkan">
            {([["units", "Paling banyak"], ["revenue", "Nilai terbesar"]] as const).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={urut === key} onClick={() => setUrut(key)}>{label}</button>
            ))}
          </div>
          <div role="group" aria-label="Kelompokkan">
            {([["series", "Per series"], ["product", "Per produk"]] as const).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={mode === key} onClick={() => setMode(key)}>{label}</button>
            ))}
          </div>
        </div>
      </div>

      <ol className="brg-juara">
        {urutan.slice(0, 3).map((row) => {
          const { judul, ket } = teks(row);
          return (
            <li key={row.key}>
              <Foto src={fotoDari(row, data.foto)} lebar={160} />
              <div className="isi">
                <h3>{judul}</h3>
                <p className="ket">{ket}</p>
                <span className="pcs">{bulat(row.units)} <small>pcs</small></span>
                <span className="rp">{rp(row.revenue)}</span>
                <Ukuran row={row} />
              </div>
            </li>
          );
        })}
      </ol>

      <ul className="brg-daftar">
        {daftar.map((row) => {
          const { judul, ket } = teks(row);
          return (
            <li key={row.key}>
              <Foto src={fotoDari(row, data.foto)} lebar={64} />
              <span className="nama"><b>{judul}</b><small>{ket}</small></span>
              <Ukuran row={row} />
              <span className="pcs">{bulat(row.units)} pcs</span>
              <span className="rp">{rp(row.revenue)}</span>
            </li>
          );
        })}
      </ul>
      {urutan.length > TERLIHAT ? (
        <button type="button" className="brg-lagi" onClick={() => setSemua(!semua)}>
          {semua ? "Tampilkan lebih sedikit" : `Lihat ${urutan.length - TERLIHAT} barang lainnya`}
        </button>
      ) : null}

      <div className="brg-bawah">
        <dl className="brg-total">
          <div><dt>Barang di daftar ini</dt><dd>{rp(totals.revenue)}</dd></div>
          {tanpaOrder.closing > 0 ? <div><dt>{tanpaOrder.closing} closing yang belum punya nomor pesanan</dt><dd>{rp(tanpaOrder.nominal)}</dd></div> : null}
          <div className="jumlah"><dt>Total penjualan</dt><dd>{rp(nominal)}</dd></div>
        </dl>
        <div className="brg-gratis">
          <Gift size={20} aria-hidden="true" />
          <div>
            {data.gratis > 0 ? <p><b>{data.gratis} cover &amp; hanger gratis tidak dihitung</b>Itu hadiah promo, jadi tidak menambah penjualan dan bonus. Yang ada di daftar hanya cover yang dibayar.</p> : <p><b>Tidak ada cover &amp; hanger gratis</b></p>}
            <p>Harga sudah dipotong diskon, belum termasuk ongkir.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
