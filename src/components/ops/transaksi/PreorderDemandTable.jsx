import { useState } from "react";
import { PackagePlus } from "lucide-react";
import { groupDemand } from "@/lib/preorder";
import "@/components/ops/tema-panel.css";
import "./kebutuhan-po.css";

/** HP: produk yang langsung tampil; sisanya lewat tombol supaya daftar pesanan tidak terdorong jauh ke bawah. */
const TAMPIL_AWAL = 3;

/** Kebutuhan barang PO: satu baris per produk, ukuran jadi kolom. HP: kartu (tanpa geser samping). */
export default function PreorderDemandTable({ demand, onRestock }) {
  const [semua, setSemua] = useState(false);
  const { sizes, rows } = groupDemand(demand);
  const grid = { gridTemplateColumns: `minmax(0,2.4fr) repeat(${sizes.length}, minmax(0,1fr)) minmax(0,1fr) minmax(0,1fr)` };
  const totalNeed = rows.reduce((n, r) => n + r.total, 0);
  const totalShort = rows.reduce((n, r) => n + r.short, 0);
  const center = "flex flex-col items-center justify-center py-2 leading-tight";
  const label = (row) => [row.series.join(", "), row.color === "default" ? "" : row.color].filter(Boolean).join(" · ");

  return (
    <section data-testid="preorder-demand" className="tp kb">
      <header className="kb-kepala">
        <div>
          <h2>{totalShort ? `Kurang ${totalShort} pcs untuk pre-order` : "Stok cukup untuk semua pre-order"}</h2>
          <p>{totalNeed - totalShort} dari {totalNeed} pcs yang dibutuhkan sudah ada stoknya.</p>
          <div className="kb-batang" aria-hidden="true"><i style={{ width: `${totalNeed ? ((totalNeed - totalShort) / totalNeed) * 100 : 0}%` }} /></div>
        </div>
        {onRestock ? (
          <button type="button" data-testid="po-restock-open" onClick={onRestock}>
            <PackagePlus size={18} strokeWidth={2.2} aria-hidden="true" /> Isi barang datang
          </button>
        ) : null}
      </header>

      <div className="hidden md:block">
        <div className="grid divide-x divide-slate-200 bg-slate-50 text-center text-[11px] font-black uppercase tracking-wider text-slate-500 dark:divide-slate-800 dark:bg-slate-900" style={grid}>
          <span className="px-4 py-2.5 text-left">Produk</span>
          {sizes.map((s) => <span key={s} className="py-2.5">{s}</span>)}
          <span className="py-2.5">Total</span>
          <span className="py-2.5">Kurang</span>
        </div>
        {rows.map((row) => (
          <div key={row.key} className="grid items-stretch divide-x divide-slate-200 border-t border-slate-200 text-center dark:divide-slate-800 dark:border-slate-800" style={grid}>
            <span className="min-w-0 px-4 py-2 text-left">
              <b className="block truncate text-[13px]">{row.name}</b>
              <span className="block truncate text-[11px] text-slate-500">{label(row)}</span>
            </span>
            {sizes.map((s) => {
              const cell = row.cells.find((c) => c.size === s);
              if (!cell) return <span key={s} />;
              return (
                <span key={s} className={`${center} ${cell.short ? "bg-red-50 text-red-700 dark:bg-red-950/40" : ""}`} title={`Butuh ${cell.need}, stok ${cell.stock}`}>
                  <b className="text-[15px] tabular-nums">{cell.need}</b>
                  {cell.short ? <small className="text-[10px] font-bold">kurang {cell.short}</small> : null}
                </span>
              );
            })}
            <span className={`${center} bg-slate-50 text-[15px] font-black tabular-nums dark:bg-slate-900`}>{row.total}</span>
            <span className={`${center} text-[15px] font-black tabular-nums ${row.short ? "text-red-600" : "text-emerald-600"}`}>{row.short || "✓"}</span>
          </div>
        ))}
        <div className="grid divide-x divide-slate-200 border-t-2 border-slate-300 bg-slate-50 text-center text-[13px] font-black tabular-nums dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900" style={grid}>
          <span className="px-4 py-2.5 text-left">Total</span>
          {sizes.map((s) => <span key={s} className="py-2.5">{rows.reduce((n, r) => n + (r.cells.find((c) => c.size === s)?.need || 0), 0)}</span>)}
          <span className="py-2.5">{totalNeed}</span>
          <span className={`py-2.5 ${totalShort ? "text-red-600" : "text-emerald-600"}`}>{totalShort || "✓"}</span>
        </div>
      </div>

      <div className="kb-hp">
        {(semua ? rows : rows.slice(0, TAMPIL_AWAL)).map((row) => (
          <article key={row.key}>
            <div className="kb-nama">
              <span><b>{row.name}</b><small>{label(row)}</small></span>
              <em className={row.short ? "kurang" : "cukup"}>{row.short ? `Kurang ${row.short}` : "Cukup"}</em>
            </div>
            <ul>
              {row.cells.map((c) => (
                <li key={c.size} className={c.short ? "kurang" : ""}>
                  <span>{c.size}</span>
                  <b>{c.need}</b>
                  <small>{c.short ? `kurang ${c.short}` : "ada"}</small>
                </li>
              ))}
            </ul>
          </article>
        ))}
        {rows.length > TAMPIL_AWAL ? (
          <button type="button" aria-expanded={semua} onClick={() => setSemua((buka) => !buka)}>{semua ? "Tampilkan lebih sedikit" : `Lihat ${rows.length - TAMPIL_AWAL} produk lainnya`}</button>
        ) : null}
      </div>
      <p className="kb-catatan">Angka besar = jumlah yang dibutuhkan pre-order. Series yang berbagi stok digabung.</p>
    </section>
  );
}
