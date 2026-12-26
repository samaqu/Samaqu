"use client";

/**
 * Tab "Panduan" di Performa Admin: cara bonus dihitung (dengan angka admin itu sendiri), aturan nilai kerja, dan cara
 * koordinasi. Isinya dari dokumen Panduan Bonus dan Catatan Koordinasi; hitungannya memakai lib/nilai-kerja.ts.
 */
import { ATURAN, hitungBonus, persenBonus } from "@/lib/nilai-kerja";

const TINGKAT_CAIR = [
  { cair: 100, nilai: "Nilai 90 sampai 100" },
  { cair: 85, nilai: "Nilai 80 sampai 89" },
  { cair: 70, nilai: "Nilai 70 sampai 79" },
  { cair: 0, nilai: "Di bawah 70" },
];

const DIHITUNG: [string, string][] = [
  ["Lead bulan ini yang jadi beli", "Lead yang PIC-nya kamu dan masuk di bulan itu."],
  ["Customer yang beli lagi", "Kalau lead dan order ulangnya di bulan yang sama."],
  ["Chat dari bot yang kamu lanjutkan", "Dihitung kalau kamu yang melanjutkan sampai pembeli bayar. PIC lead-nya diganti ke nama kamu."],
  ["Hanya harga barang", "Sesudah diskon. Ongkir dan cover gratis tidak dihitung. Uang yang dikembalikan ke pembeli dikurangi."],
  ["Kapan dibayar", "Bersama gaji bulan berikutnya, setelah penjualan dicek tanggal 1 sampai 3."],
];

const PENGURANG: [string, string][] = [
  ["Mencatat pesanan sudah dibayar, padahal uangnya belum dicek di rekening", "Bonus bulan itu hilang"],
  ["Bilang ke pembeli \"sudah dilaporkan ke kurir\", padahal belum", "Bonus bulan itu hilang"],
  ["Menjanjikan potongan harga atau uang kembali tanpa izin Surya", "Dipotong setengah"],
  ["Salah kirim karena catatan pesanan tidak dibaca", "Dipotong 25% tiap kali"],
];

const LANGKAH: [string, string][] = [
  ["Lagi ngapain", "Sebut kegiatannya: packing, ngecas HP, bantu Dimas, atau input pesanan."],
  ["Kira-kira selesai kapan", "Misalnya 5 menit, 30 menit, atau jam berapa."],
  ["Chat dipegang siapa", "Minta chat dipegang dulu. Saat packing, fokus packing, chat dipegang Surya."],
  ["Kabari begitu selesai", "Lapor sudah selesai dan ambil chat lagi, tanpa harus ditanya."],
];

const KALIMAT: [string, string][] = [
  ["Ngecas HP atau ke bawah sebentar", "Lagi ngecas HP di bawah Ka, 5 menit lagi naik, chat tolong dipegang dulu."],
  ["Mulai packing", "Ka, saya packing dulu ya, sekitar 30 menit, chat tolong dipegang."],
  ["Packing selesai", "Ka, packing udah, chat saya pegang lagi."],
  ["Diminta bantu orang lain", "Ka, saya diminta bantu Dimas siapin photoshoot sekitar 45 menit. Chat tolong dipegang dulu ya."],
  ["Ternyata lebih lama", "Ka, packing masih sekitar 15 menit lagi, chat tolong dipegang dulu ya."],
  ["Ditanya lagi ngapain", "Lagi input pesanan Ka, 10 menit lagi selesai. Chat aman, saya yang pegang."],
];

const rp = (v: number) => `Rp${Math.round(v).toLocaleString("id-ID")}`;

export default function PanduanBonus({ nominal, rata, periode }: { nominal: number; rata: number | null; periode: string }) {
  const cair = rata === null ? 100 : persenBonus(rata);
  return (
    <div className="prf-panduan">
      <section className="aip-blok">
        <h2>Cara bonus dihitung</h2>
        <p>Tidak ada target minimal. Makin banyak penjualan, makin besar bonusnya.</p>
        <div className="rumus">
          <div><small>Penjualan {periode}</small><b>{rp(nominal)}</b></div>
          <span aria-label="dikali">×</span>
          <div><small>Bonus</small><b>1%</b></div>
          <span aria-label="dikali">×</span>
          <div><small>{rata === null ? "Nilai kerja belum diisi" : `Nilai kerja ${rata.toLocaleString("id-ID")}`}</small><b>{cair}%</b></div>
          <span aria-label="sama dengan">=</span>
          <div className="hasil"><small>{rata === null ? "Perkiraan bonus" : "Bonus sejauh ini"}</small><b>{rp(hitungBonus(nominal, rata))}</b></div>
        </div>
        <ul className="cair" aria-label="Nilai kerja dan bagian bonus yang cair">
          {TINGKAT_CAIR.map((t) => (
            <li key={t.cair} className={rata !== null && t.cair === cair ? "kini" : undefined}>
              <b>Cair {t.cair}%</b><span>{t.nilai}</span>{rata !== null && t.cair === cair ? <em>Posisi sekarang</em> : null}
            </li>
          ))}
        </ul>
      </section>

      <section className="aip-blok">
        <h2>Yang dihitung</h2>
        <dl className="baris">{DIHITUNG.map(([judul, isi]) => <div key={judul}><dt>{judul}</dt><dd>{isi}</dd></div>)}</dl>
      </section>

      <section className="aip-blok">
        <h2>5 aturan supaya bonus cair penuh</h2>
        <p>Tiap hari kerja mulai dari 100 poin. Catatan Ringan membuat poin aturan itu tinggal setengah, catatan Sedang membuatnya nol.</p>
        <dl className="baris poin">{ATURAN.map((a) => <div key={a.key}><dt>{a.nama}</dt><dd>{a.isi}</dd><dd className="nilai"><b>{a.poin}</b> poin</dd></div>)}</dl>
      </section>

      <section className="aip-blok">
        <h2>Yang mengurangi bonus</h2>
        <ul className="kurang">{PENGURANG.map(([hal, akibat]) => <li key={hal}><span>{hal}</span><b className="prf-label buruk">{akibat}</b></li>)}</ul>
        <p className="kaki">Paket telat dari kurir, stok habis, atau salah dari gudang bukan salah kamu. Gaji tetap tidak pernah dipotong.</p>
      </section>

      <section className="aip-blok">
        <h2>Cara koordinasi yang benar</h2>
        <p>Setiap pindah kegiatan atau meninggalkan meja, sampaikan empat hal ini supaya tidak ada chat pelanggan yang menunggu.</p>
        <ol className="langkah">{LANGKAH.map(([judul, isi]) => <li key={judul}><b>{judul}</b><span>{isi}</span></li>)}</ol>
      </section>

      <section className="aip-blok">
        <h2>Kalimat siap pakai</h2>
        <p>Tinggal ganti waktu dan kegiatannya.</p>
        <dl className="baris">{KALIMAT.map(([kapan, kalimat]) => <div key={kapan}><dt>{kapan}</dt><dd>&ldquo;{kalimat}&rdquo;</dd></div>)}</dl>
      </section>
    </div>
  );
}
