"use client";

/**
 * Tab "Repeat" di Laporan Leads: semua pelanggan yang order ulang pada bulan terpilih atau semua bulan.
 * Hanya membaca (/api/ops/leads/repeat). Detail memakai panel dan kartu pesanan yang sama dengan Detail Lead.
 */

import { useCallback, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, MapPin, MessageCircle } from "lucide-react";
import { base44 } from "@/lib/ops-api";
import { PanelDetailShell, rupiah } from "@/components/ops/transaksi/PanelDetailPesanan";
import { formatTanggalSingkatID } from "@/components/ops/transaksi/transaksi-format";
import { KartuPesanan } from "@/components/ops/leads/LeadDetailDrawer";
import { waNumber } from "@/lib/whatsapp";
import { wibDateOf } from "@/lib/leads-repeat";

const JENIS = {
  baru: { label: "Repeat bulan ini", bg: "#E7F6EC", warna: "#166534" },
  lama: { label: "Pelanggan lama", bg: "#EEF0F3", warna: "#374151" },
};

const URUTAN = {
  terbaru: ["Terbaru", (a, b) => b.last_order_at.localeCompare(a.last_order_at)],
  nilai: ["Nilai terbesar", (a, b) => b.value_in_range - a.value_in_range],
  sering: ["Paling sering order", (a, b) => b.count - a.count || b.spend - a.spend],
  nama: ["Nama A-Z", (a, b) => a.nama.localeCompare(b.nama, "id")],
};

const CSS = `
.rp-tab { display: flex; flex-direction: column; gap: 16px; }
.rp-sum { display: grid; gap: 12px; grid-template-columns: repeat(3, minmax(0, 1fr)); }
.rp-kartu { background: #fff; border: 1px solid #E6E8EC; border-radius: 20px; padding: 18px; min-width: 0; }
.rp-kartu.gelap { background: linear-gradient(100deg, #18181B, #27272A); border: none; color: #fff; }
.rp-sum span { display: block; font-size: 13px; font-weight: 700; opacity: .65; }
.rp-sum strong { display: block; margin-top: 6px; font-size: 28px; font-weight: 800; line-height: 1.1; font-variant-numeric: tabular-nums; }
.rp-sum small { display: block; margin-top: 6px; font-size: 13px; opacity: .7; }
.rp-filter { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
.rp-filter button { min-height: 40px; padding: 8px 14px; border-radius: 999px; border: 1px solid #E6E8EC; background: #fff; color: #374151; font-size: 13px; font-weight: 800; cursor: pointer; }
.rp-filter button[aria-pressed="true"] { background: #18181B; border-color: #18181B; color: #fff; }
.rp-periode { margin-bottom: 0; }
.rp-list { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.rp-baris { width: 100%; display: grid; align-items: center; gap: 6px 14px; text-align: left; cursor: pointer; background: #fff; color: #111; border: 1px solid #E6E8EC; border-radius: 14px; padding: 14px;
  grid-template-columns: minmax(0, 2.2fr) minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 1fr) 18px; grid-template-areas: "nama jenis ke nilai panah"; }
.rp-baris:hover { background: #FAFAFB; border-color: #C9CDD4; }
.rp-tab button:focus-visible { outline: 2px solid #2563EB; outline-offset: 2px; }
.rp-nama { grid-area: nama; min-width: 0; }
.rp-nama b { color: #111; display: block; font-size: 15px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rp-sub { display: block; font-size: 12px; font-weight: 500; color: #4B5563; }
.rp-badge { grid-area: jenis; justify-self: start; font-size: 12px; font-weight: 800; border-radius: 999px; padding: 5px 10px; }
.rp-ke { color: #111; grid-area: ke; font-size: 14px; font-weight: 700; }
.rp-nilai { color: #111; grid-area: nilai; text-align: right; font-size: 15px; font-weight: 800; font-variant-numeric: tabular-nums; }
.rp-panah { grid-area: panah; color: #9CA3AF; }
.rp-info { margin: 0; font-size: 14px; color: #6B7280; }
.rp-urut { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-bottom: 12px; font-size: 13px; font-weight: 700; color: #4B5563; }
.rp-urut select { min-height: 40px; padding: 8px 12px; border-radius: 12px; border: 1px solid #E6E8EC; background: #fff; color: #111; font-size: 14px; font-weight: 700; }
@media (max-width: 720px) {
  .rp-tab { gap: 10px; }
  .rp-sum { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .rp-sum .gelap { grid-column: 1 / -1; }
  .rp-sum .rp-kartu { padding: 12px 14px; border-radius: 16px; }
  .rp-sum strong { font-size: 22px; margin-top: 2px; }
  .rp-sum small { font-size: 12px; margin-top: 2px; }
  .rp-filter { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
  .rp-filter button { flex: none; }
  section.rp-kartu { padding: 10px; border-radius: 16px; }
  .rp-urut { justify-content: space-between; }
  .rp-urut select { flex: 1; font-size: 16px; }
  .rp-baris { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "nama nilai" "jenis ke"; padding: 12px; }
  .rp-ke { justify-self: end; }
  .rp-panah { display: none; }
}
`;

function Detail({ customer, semua, onClose }) {
  useEffect(() => {
    if (!customer) return undefined;
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [customer, onClose]);

  const wa = waNumber(customer?.telepon || "");
  return (
    <PanelDetailShell open={!!customer} onClose={onClose} tema="mono">
      {customer ? (
        <div className="dp-wrap tema-mono">
          <div className="dp-header">
            <div className="dp-header-txt">
              <span className="dp-sumber">{semua ? `${customer.count} transaksi` : JENIS[customer.jenis].label}</span>
              <h1 className="dp-judul">{customer.nama}</h1>
            </div>
            <button type="button" className="dp-tutup" onClick={onClose} aria-label="Tutup">✕</button>
          </div>
          <div className="dp-isi">
            <section className="dp-kartu">
              <div className="dp-ringkas">
                <div className="dp-ringkas-baris"><span>Nomor WhatsApp</span><span>{customer.telepon || "-"}</span></div>
                <div className="dp-ringkas-baris"><span>Jumlah transaksi</span><span>{customer.count}</span></div>
                <div className="dp-ringkas-baris"><span>Order pertama</span><span>{formatTanggalSingkatID(wibDateOf(customer.first_order_at))}</span></div>
                <div className="dp-ringkas-baris"><span>Terakhir beli</span><span>{formatTanggalSingkatID(wibDateOf(customer.last_order_at))}</span></div>
                <div className="dp-ringkas-garis" />
                <div className="dp-ringkas-total"><span>Total belanja</span><span>{rupiah(customer.spend)}</span></div>
              </div>
            </section>

            <section className="dp-kartu">
              <div className="dp-kepala">
                <div className="dp-kepala-kiri">
                  <span className="dp-kepala-ikon pink"><MapPin size={14} strokeWidth={2} /></span>
                  <span className="dp-kepala-judul">Alamat terakhir</span>
                </div>
              </div>
              {customer.address ? (
                <p className="dp-alamat-jalan">{customer.address.lengkap}</p>
              ) : (
                <p className="dp-kosong-teks">Alamat belum tercatat di transaksi.</p>
              )}
            </section>

            {customer.orders.map((order, index) => (
              <KartuPesanan key={order.order_number} order={order} urutan={customer.count - index} />
            ))}

            <div className="dp-footer">
              <button
                type="button"
                className="dp-tombol utama"
                disabled={!/^628[1-9][0-9]{6,10}$/.test(wa)}
                onClick={() => window.open(`https://wa.me/${wa}`, "_blank", "noopener,noreferrer")}
              >
                <MessageCircle size={13} /> Chat WhatsApp
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </PanelDetailShell>
  );
}

export default function RepeatTab({ monthKey, monthLabel }) {
  const [filter, setFilter] = useState("semua");
  const [selected, setSelected] = useState(null);
  const [urut, setUrut] = useState("terbaru");
  const [semua, setSemua] = useState(false); // true = semua bulan; label bulan (baru/lama) tidak berlaku
  const close = useCallback(() => setSelected(null), []);
  const [year, month] = monthKey.split("-").map(Number);
  const start = semua ? "2000-01-01" : `${monthKey}-01`;
  const end = semua ? "2999-12-31" : `${monthKey}-${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, "0")}`;
  const periode = semua ? "semua bulan" : monthLabel;
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["leads", "repeat", start, end],
    queryFn: () => base44.entities.Lead.repeat(start, end),
    staleTime: 60_000,
    retry: false,
  });

  const all = data?.repeat_customers || [];
  const lama = all.filter((c) => c.jenis === "lama").length;
  const rows = (semua || filter === "semua" ? all : all.filter((c) => c.jenis === filter)).slice().sort(URUTAN[urut][1]);
  const orders = all.reduce((sum, c) => sum + c.orders_in_range, 0);
  const value = all.reduce((sum, c) => sum + c.value_in_range, 0);

  return (
    <div className="rp-tab">
      <style>{CSS}</style>
      <div className="rp-filter rp-periode">
        {[[false, monthLabel], [true, "Semua bulan"]].map(([nilai, label]) => (
          <button key={label} type="button" aria-pressed={semua === nilai} onClick={() => setSemua(nilai)}>{label}</button>
        ))}
      </div>
      {isLoading ? (
        <p className="rp-info">Memuat data repeat…</p>
      ) : isError ? (
        <div className="rp-filter">
          <p className="rp-info">Data repeat belum bisa dimuat.</p>
          <button type="button" onClick={() => refetch()}>Coba lagi</button>
        </div>
      ) : (
        <>
          <div className="rp-sum">
            <div className="rp-kartu"><span>Order ulang</span><strong>{orders}</strong><small>pesanan, {periode}</small></div>
            <div className="rp-kartu"><span>Pelanggan</span><strong>{all.length}</strong><small>{semua ? "pernah order lebih dari sekali" : `${all.length - lama} repeat bulan ini, ${lama} pelanggan lama`}</small></div>
            <div className="rp-kartu gelap"><span>Nilai order ulang</span><strong>{rupiah(value)}</strong><small>harga produk, tanpa ongkir</small></div>
          </div>

          <section className="rp-kartu">
            {semua ? null : (
            <div className="rp-filter">
              {[["semua", `Semua ${all.length}`], ["baru", `Repeat bulan ini ${all.length - lama}`], ["lama", `Pelanggan lama ${lama}`]].map(([key, label]) => (
                <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>
              ))}
            </div>
            )}
            <label className="rp-urut">
              Urutkan
              <select value={urut} onChange={(e) => setUrut(e.target.value)}>
                {Object.entries(URUTAN).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            {rows.length === 0 ? (
              <p className="rp-info">Belum ada order ulang untuk pilihan ini ({periode}).</p>
            ) : (
              <ul className="rp-list">
                {rows.map((c) => (
                  <li key={c.phone}>
                    <button type="button" className="rp-baris" onClick={() => setSelected(c)}>
                      <span className="rp-nama"><b>{c.nama}</b><span className="rp-sub">{c.telepon}</span></span>
                      <span className="rp-badge" style={{ background: JENIS[semua ? "lama" : c.jenis].bg, color: JENIS[semua ? "lama" : c.jenis].warna }}>{semua ? `${c.count}x order` : JENIS[c.jenis].label}</span>
                      <span className="rp-ke">Order ke-{c.nth}<span className="rp-sub">{formatTanggalSingkatID(c.date)}</span></span>
                      <span className="rp-nilai">{rupiah(c.value_in_range)}</span>
                      <ChevronRight size={18} className="rp-panah" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
      <Detail customer={selected} semua={semua} onClose={close} />
    </div>
  );
}
