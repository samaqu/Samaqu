import { PackagePlus } from "lucide-react";
import { groupDemand } from "@/lib/preorder";

const tone = (short) => (short > 0 ? "bg-red-100 text-red-700" : "bg-emerald-50 text-emerald-700");

/** Kebutuhan barang PO: satu baris per produk, ukuran jadi kolom. HP: kartu (tanpa geser samping). */
export default function PreorderDemandTable({ demand, onRestock }) {
  const { sizes, rows } = groupDemand(demand);
  const grid = { gridTemplateColumns: `minmax(0,2.4fr) repeat(${sizes.length}, minmax(0,1fr)) minmax(0,1fr) minmax(0,1fr)` };
  const totalNeed = rows.reduce((n, r) => n + r.total, 0);
  const totalShort = rows.reduce((n, r) => n + r.short, 0);
  const center = "flex flex-col items-center justify-center py-2 leading-tight";
  const label = (row) => [row.series.join(", "), row.color === "default" ? "" : row.color].filter(Boolean).join(" · ");

  return (
    <div data-testid="preorder-demand" className="mb-3 overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 dark:border-slate-800 dark:bg-[#1a1d28] dark:text-white">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <p className="text-sm font-black">Kebutuhan barang pre-order</p>
        <p className="text-xs font-semibold text-slate-500">
          {totalNeed} pcs dibutuhkan · <span className={totalShort ? "text-red-600" : "text-emerald-600"}>{totalShort ? `kurang ${totalShort} pcs` : "stok cukup"}</span>
        </p>
        {onRestock ? (
          <button
            type="button"
            data-testid="po-restock-open"
            onClick={onRestock}
            className="inline-flex items-center gap-1.5 rounded-full bg-amber-500 px-4 py-2 text-xs font-black text-white shadow-sm transition hover:bg-amber-600 active:scale-95"
          >
            <PackagePlus size={16} strokeWidth={2.2} aria-hidden="true" /> Isi barang datang
          </button>
        ) : null}
      </div>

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

      <div className="md:hidden">
        {rows.map((row) => (
          <div key={row.key} className="border-t border-slate-100 px-4 py-3 dark:border-slate-800">
            <div className="flex items-start justify-between gap-2">
              <span className="min-w-0">
                <b className="block text-sm">{row.name}</b>
                <span className="block text-[11px] text-slate-500">{label(row)}</span>
              </span>
              <span className="shrink-0 text-right text-sm font-black">
                {row.total} pcs
                <small className={`block text-[11px] ${row.short ? "text-red-600" : "text-emerald-600"}`}>{row.short ? `kurang ${row.short}` : "cukup"}</small>
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {row.cells.map((c) => (
                <span key={c.size} className={`rounded-lg px-2.5 py-1 text-xs font-black ${tone(c.short)}`}>
                  {c.size}: {c.need}{c.short ? ` (−${c.short})` : ""}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500 dark:border-slate-800">
        Angka = jumlah dibutuhkan, kotak merah = stok kurang. Series yang berbagi stok digabung. Barang yang sudah diambil dari stok tidak dihitung.
      </p>
    </div>
  );
}
