"use client";

import { useState } from "react";
import { Check, CircleAlert, Printer } from "lucide-react";
import { cetakProduksi, tandaiProduksi } from "@/lib/cetak-produksi";
import { useToast } from "@/components/ops/ui/use-toast";
import "./cetak-massal.css";

/** Belum pernah dicetak, atau isinya berubah setelah dicetak. */
const perluCetak = (order) => !order.produksi_printed_at || order.produksi_berubah;

const waktuCetak = (iso) => {
  const d = new Date(iso);
  const tanggal = d.toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short" });
  return `${tanggal}, ${d.toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" })}`;
};

/** Tanda cetak PDF produksi di baris daftar Pre-Order. */
export function TandaProduksi({ order }) {
  if (!order.produksi_printed_at) return <small className="cm-tanda">Belum dicetak</small>;
  if (order.produksi_berubah)
    return (
      <>
        <small className="cm-tanda berubah" title={`Terakhir dicetak ${order.produksi_printed_by}, ${waktuCetak(order.produksi_printed_at)}`}>
          <CircleAlert size={12} strokeWidth={2.6} aria-hidden="true" /> Cetak ulang
        </small>
        <small>Isinya berubah</small>
      </>
    );
  return (
    <small className="cp-sudah" title={`Dicetak ${order.produksi_printed_by}, ${waktuCetak(order.produksi_printed_at)}`}>
      <Check size={12} strokeWidth={3} aria-hidden="true" /> Dicetak {waktuCetak(order.produksi_printed_at).split(",")[0]}
    </small>
  );
}

/**
 * Kartu di atas daftar Pre-Order: pilih PO, cetak PDF produksinya sekaligus, atau tandai tanpa mencetak.
 * Tidak tampil kalau semua sudah dicetak dan tidak ada yang dicentang.
 */
export default function KartuCetakProduksi({ daftar, terpilih, onPilih, onSelesai }) {
  const { toast } = useToast();
  const [sibuk, setSibuk] = useState("");
  const belum = daftar.filter(perluCetak);
  const sudah = daftar.length - belum.length;
  const n = terpilih.length;
  if (belum.length === 0 && n === 0) return null;
  const semuaSudah = n > 0 && !terpilih.some(perluCetak);

  const jalankan = async (nama, aksi, berhasil) => {
    setSibuk(nama);
    try {
      await aksi();
      onPilih([]);
      toast({ title: berhasil, variant: "success" });
    } catch (error) {
      toast({ title: "Belum berhasil", description: error?.message || "Coba lagi sebentar.", variant: "destructive" });
    } finally {
      setSibuk("");
      onSelesai();
    }
  };
  const cetak = (ringkas) =>
    jalankan(ringkas ? "ringkas" : "cetak", () => cetakProduksi(terpilih.map((order) => order.order_number), ringkas), `PDF ${n} PO sudah diunduh`);
  const tandai = (printed) =>
    jalankan(
      "tandai",
      () => tandaiProduksi(terpilih.map((order) => ({ order_number: order.order_number, key: order.produksi_key })), printed),
      printed ? `${n} PO ditandai sudah dicetak` : `Tanda cetak ${n} PO dibatalkan`,
    );

  return (
    <section className="cm-kartu" aria-label="Cetak PDF produksi" data-testid="po-cetak">
      <div aria-live="polite">
        <h3>{n > 0 ? `${n} PO dipilih` : `${sudah} dari ${daftar.length} PO sudah dicetak untuk produksi`}</h3>
        <p>
          {n > 0
            ? "Versi baru: semua PO digabung, hemat kertas. Versi lama: 1 PO 1 lembar. Setelah PDF terunduh, PO otomatis ditandai sudah dicetak."
            : "Centang PO di daftar, atau pilih semua yang belum dicetak."}
        </p>
      </div>
      <div className="cm-aksi cp-aksi">
        {n > 0 ? (
          <>
            <button type="button" className="btn-sec" disabled={Boolean(sibuk)} onClick={() => onPilih([])}>
              Batal pilih
            </button>
            <button type="button" className="btn-sec" disabled={Boolean(sibuk)} onClick={() => void tandai(!semuaSudah)}>
              {sibuk === "tandai" ? "Menyimpan…" : semuaSudah ? "Batalkan tanda cetak" : "Tandai sudah dicetak"}
            </button>
            <button type="button" className="btn cp-cetak cp-lama" disabled={Boolean(sibuk)} onClick={() => void cetak(false)}>
              <Printer size={16} aria-hidden="true" /> {sibuk === "cetak" ? "Menyiapkan PDF…" : "Cetak versi lama"}
            </button>
            <button type="button" className="btn cp-cetak" disabled={Boolean(sibuk)} onClick={() => void cetak(true)}>
              <Printer size={16} aria-hidden="true" /> {sibuk === "ringkas" ? "Menyiapkan PDF…" : "Cetak versi baru"}
            </button>
          </>
        ) : (
          <button type="button" className="btn" onClick={() => onPilih(belum)}>
            Pilih yang belum dicetak ({belum.length})
          </button>
        )}
      </div>
      <div className="cm-garis" role="progressbar" aria-valuemin={0} aria-valuemax={daftar.length} aria-valuenow={sudah} aria-label="PO sudah dicetak">
        <i style={{ transform: `scaleX(${sudah / daftar.length})` }} />
      </div>
    </section>
  );
}
