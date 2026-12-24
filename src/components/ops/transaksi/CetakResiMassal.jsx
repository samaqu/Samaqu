"use client";

/**
 * Buat & cetak resi massal untuk antrean "Belum di packing".
 *
 * Hanya pesanan yang sudah ditandai "Sudah dicek" yang masuk. Alurnya: periksa ulang ke server → admin menyetujui →
 * resi dibuat SATU PER SATU lewat jalur yang sama dengan tombol "Buat Resi" → semua label dibuka di satu halaman cetak.
 * Tidak ada percobaan ulang otomatis: resi J&T adalah aksi sungguhan, dan panggilan yang putus bisa saja sudah berhasil.
 */

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Check, CircleAlert, Clock, LoaderCircle, Printer, X } from "lucide-react";
import { base44 } from "@/lib/ops-api";
import { alasanTidakMassal, belumPasti } from "@/lib/resi-massal";
import { itemVariantText } from "@/components/ops/transaksi/transaksi-format";
import "./cetak-massal.css";

/** Sama dengan TransaksiResiPanel: ukuran label terakhir yang dipakai admin. */
const LABEL_SIZE_KEY = "samaqu:ops-label-size";
const UKURAN = [
  ["100x150", "100 × 150 mm"],
  ["78x100", "78 × 100 mm"],
];
const PERIKSA_BERSAMAAN = 4;

function bacaUkuran() {
  try {
    return window.localStorage.getItem(LABEL_SIZE_KEY) === "78x100" ? "78x100" : "100x150";
  } catch {
    return "100x150";
  }
}

const ringkasBarang = (order) => {
  const pertama = order.items?.[0];
  if (!pertama) return order.item_summary || "";
  const varian = itemVariantText(pertama);
  const lain = order.items.length - 1;
  return `${pertama.product_name}${varian ? `, ${varian}` : ""} × ${pertama.quantity}${lain > 0 ? ` dan ${lain} lainnya` : ""}`;
};

/** Kartu di atas daftar: sudah berapa yang dicek + dua langkah berikutnya. */
export function KartuCekPesanan({ antrean, dilewati, onCek, onBuat }) {
  const sudah = antrean.filter((order) => order.packing_checked_at).length;
  const sisa = antrean.length - sudah;
  if (antrean.length === 0) return null;
  return (
    <section className="cm-kartu" aria-label="Cek pesanan sebelum buat resi">
      <div>
        <h3>
          {sudah} dari {antrean.length} pesanan sudah dicek
        </h3>
        <p>
          {sisa > 0 ? "Buka pesanannya, pastikan barang dan alamatnya benar, lalu tandai sudah dicek." : "Semua sudah dicek. Resinya bisa dibuat sekaligus."}
          {dilewati > 0 ? ` ${dilewati} pesanan lain tidak ikut, alasannya ada di daftar.` : ""}
        </p>
      </div>
      <div className="cm-aksi">
        {sisa > 0 ? (
          <button type="button" className={sudah > 0 ? "btn-sec" : "btn"} onClick={onCek}>
            {sudah > 0 ? `Lanjut cek (${sisa})` : "Mulai cek"}
          </button>
        ) : null}
        {sudah > 0 ? (
          <button type="button" className="btn" onClick={onBuat}>
            Buat dan cetak resi ({sudah})
          </button>
        ) : null}
      </div>
      <div className="cm-garis" role="progressbar" aria-valuemin={0} aria-valuemax={antrean.length} aria-valuenow={sudah} aria-label="Pesanan sudah dicek">
        <i style={{ transform: `scaleX(${sudah / antrean.length})` }} />
      </div>
    </section>
  );
}

const IKON = { siap: Check, berhasil: Check, masalah: CircleAlert, ragu: CircleAlert, gagal: X, antre: Clock };

function BarisResi({ baris }) {
  const { order, status, ket } = baris;
  const jalan = status === "periksa" || status === "proses";
  const Ikon = jalan ? LoaderCircle : IKON[status];
  return (
    <li>
      <span className={`cm-ikon ${status}`}>
        <Ikon size={15} strokeWidth={2.6} className={jalan ? "cm-putar" : undefined} aria-hidden="true" />
      </span>
      <div>
        <strong>{order.customer_name}</strong>
        <span>{ringkasBarang(order)}</span>
        <span>{order.order_number}</span>
        {ket ? <span className={`cm-ket ${status}`}>{ket}</span> : null}
      </div>
    </li>
  );
}

/** Pesanan masih sama dan datanya lengkap untuk J&T? Mengembalikan alasan kalau tidak. */
async function periksa(order) {
  const [terbaru, cek] = await Promise.all([
    base44.entities.Transaction.orderByNumber(order.order_number),
    base44.entities.Resi.check(order.order_number),
  ]);
  if (!terbaru) return "Pesanan tidak ditemukan.";
  if (terbaru.awb_no) return `Sudah punya resi ${terbaru.awb_no}.`;
  const alasan = alasanTidakMassal(terbaru);
  if (alasan !== "") return alasan || "Sudah tidak di antrean packing.";
  if (!terbaru.packing_checked_at) return "Isinya berubah sejak dicek. Cek ulang pesanannya.";
  const kurang = (cek?.checks || []).find((c) => !c.ok);
  return kurang ? kurang.detail || `Belum lengkap: ${kurang.label}.` : "";
}

export default function CetakResiMassal({ orders, onClose, onSelesai }) {
  const kurangiGerak = useReducedMotion();
  // Daftar dikunci saat dibuka: penyegaran daftar transaksi di belakang tidak mengubah yang sedang diproses.
  const [baris, setBaris] = useState(() => orders.map((order) => ({ order, status: "periksa", ket: "" })));
  const [tahap, setTahap] = useState("periksa");
  const [setuju, setSetuju] = useState(false);
  const [ukuran, setUkuran] = useState(bacaUkuran);
  const kunci = useRef(false);
  const lembar = useRef(null);
  const berjalan = tahap === "buat";

  const ubah = (nomor, patch) => setBaris((rows) => rows.map((row) => (row.order.order_number === nomor ? { ...row, ...patch } : row)));

  useEffect(() => {
    let batal = false;
    const antre = orders.slice();
    const pekerja = async () => {
      for (let order = antre.shift(); order && !batal; order = antre.shift()) {
        let ket;
        try {
          ket = await periksa(order);
        } catch (error) {
          ket = error instanceof Error ? error.message : "Gagal diperiksa.";
        }
        if (!batal) ubah(order.order_number, ket ? { status: "masalah", ket } : { status: "siap", ket: "" });
      }
    };
    void Promise.all(Array.from({ length: PERIKSA_BERSAMAAN }, pekerja)).then(() => {
      if (!batal) setTahap("siap");
    });
    return () => {
      batal = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const sebelumnya = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    lembar.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      if (sebelumnya instanceof HTMLElement) sebelumnya.focus();
    };
  }, []);

  useEffect(() => {
    if (berjalan) {
      const tahan = (event) => event.preventDefault();
      window.addEventListener("beforeunload", tahan);
      return () => window.removeEventListener("beforeunload", tahan);
    }
    const esc = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [berjalan, onClose]);

  const siap = baris.filter((row) => row.status === "siap");
  const berhasil = baris.filter((row) => row.status === "berhasil");
  const bermasalah = baris.filter((row) => ["masalah", "gagal", "ragu"].includes(row.status));
  const dibuat = baris.filter((row) => row.ikut);
  const beres = dibuat.filter((row) => !["antre", "proses"].includes(row.status)).length;

  const buat = async () => {
    if (kunci.current || !setuju || siap.length === 0) return;
    kunci.current = true;
    const daftar = siap.map((row) => row.order.order_number);
    setBaris((rows) => rows.map((row) => (row.status === "siap" ? { ...row, status: "antre", ikut: true } : row)));
    setTahap("buat");
    for (const nomor of daftar) {
      ubah(nomor, { status: "proses", ket: "Membuat resi" });
      try {
        const hasil = await base44.entities.Transaction.createResi(nomor);
        ubah(nomor, { status: "berhasil", ket: `Resi ${hasil.awbNo}${hasil.packagingWarning ? ", kemasannya belum tercatat" : ""}` });
      } catch (error) {
        if (!belumPasti(error)) {
          ubah(nomor, { status: "gagal", ket: error?.message || "Gagal membuat resi." });
          continue;
        }
        // Koneksi putus / server galat: resinya bisa saja sudah jadi. Lihat datanya, jangan mengulang.
        const terbaru = await base44.entities.Transaction.orderByNumber(nomor).catch(() => null);
        // Tetap belum jelas: tanda ceknya dicabut supaya tidak ikut terbuat lagi di putaran berikutnya tanpa dilihat.
        if (!terbaru?.awb_no) await base44.entities.Transaction.packingCheck(nomor, false).catch(() => {});
        ubah(
          nomor,
          terbaru?.awb_no
            ? { status: "berhasil", ket: `Resi ${terbaru.awb_no}` }
            : { status: "ragu", ket: "Belum pasti jadi. Cek nomor pesanan ini di J&T dulu sebelum membuat resinya lagi." },
        );
      }
    }
    setTahap("selesai");
    onSelesai();
  };

  const cetak = () => {
    try {
      window.localStorage.setItem(LABEL_SIZE_KEY, ukuran);
    } catch {
      /* localStorage bisa diblokir; cetak tetap jalan */
    }
    const dasar = window.location.pathname.startsWith("/panel-admin") ? "/panel-admin/label" : "/admin/label";
    window.open(`${dasar}/${berhasil.map((row) => row.order.order_number).join(",")}?size=${ukuran}`, "_blank", "noopener,noreferrer");
  };

  const judul = {
    periksa: ["Memeriksa data", "Sebentar, alamat dan nomor customer dicocokkan dengan data J&T."],
    siap: [
      siap.length > 0 ? `${siap.length} pesanan siap dibuatkan resi` : "Belum ada yang bisa dibuat",
      bermasalah.length > 0 ? `${bermasalah.length} pesanan tidak ikut. Perbaiki dulu sesuai keterangannya.` : "Semua datanya lengkap.",
    ],
    buat: [`Membuat resi ${Math.min(beres + 1, dibuat.length)} dari ${dibuat.length}`, "Jangan tutup halaman ini sampai selesai."],
    selesai: [`${berhasil.length} resi sudah jadi`, dibuat.length > berhasil.length ? `${dibuat.length - berhasil.length} belum berhasil, lihat keterangannya.` : "Tinggal cetak labelnya."],
  }[tahap];
  const maju = tahap === "periksa" ? baris.filter((row) => row.status !== "periksa").length / baris.length : dibuat.length ? beres / dibuat.length : 0;

  return (
    <motion.div className="cm-latar" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={berjalan ? undefined : onClose}>
      <motion.div
        ref={lembar}
        tabIndex={-1}
        className="cm-lembar"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cm-judul"
        initial={kurangiGerak ? false : { y: 48 }}
        animate={{ y: 0 }}
        exit={kurangiGerak ? undefined : { y: 48 }}
        transition={{ type: "tween", duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="cm-kepala">
          <div aria-live="polite">
            <h2 id="cm-judul">{judul[0]}</h2>
            <p>{judul[1]}</p>
          </div>
          <button type="button" className="cm-tutup" onClick={onClose} disabled={berjalan} aria-label="Tutup">
            <X size={20} />
          </button>
        </header>

        {tahap === "periksa" || berjalan ? (
          <div className="cm-progres">
            <div className="cm-garis">
              <i style={{ transform: `scaleX(${maju})` }} />
            </div>
          </div>
        ) : null}

        <ul className="cm-daftar">
          {baris.map((row) => (
            <BarisResi key={row.order.order_number} baris={row} />
          ))}
        </ul>

        {tahap === "siap" && siap.length > 0 ? (
          <footer className="cm-kaki">
            <label className="cm-setuju">
              <input type="checkbox" checked={setuju} onChange={(event) => setSetuju(event.target.checked)} />
              <span>Paketnya siap dikirim. Resi langsung terdaftar di J&amp;T dan kurir akan menjemput.</span>
            </label>
            <button type="button" className="btn" disabled={!setuju} onClick={() => void buat()}>
              Buat {siap.length} resi
            </button>
          </footer>
        ) : null}

        {tahap === "selesai" ? (
          <footer className="cm-kaki">
            {berhasil.length > 0 ? (
              <>
                <div className="cm-ukuran" role="group" aria-label="Ukuran label">
                  {UKURAN.map(([kode, teks]) => (
                    <button key={kode} type="button" aria-pressed={ukuran === kode} onClick={() => setUkuran(kode)}>
                      {teks}
                    </button>
                  ))}
                </div>
                <button type="button" className="btn" onClick={cetak} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
                  <Printer size={17} aria-hidden="true" /> Cetak {berhasil.length} label
                </button>
              </>
            ) : (
              <button type="button" className="btn-sec" onClick={onClose}>
                Tutup
              </button>
            )}
          </footer>
        ) : null}
      </motion.div>
    </motion.div>
  );
}

/** Pembungkus animasi keluar-masuk; isi baru dibuat setiap kali dibuka. */
export function LembarResiMassal({ orders, onClose, onSelesai }) {
  return <AnimatePresence>{orders ? <CetakResiMassal key="resi-massal" orders={orders} onClose={onClose} onSelesai={onSelesai} /> : null}</AnimatePresence>;
}
