import { groupDemand } from "@/lib/preorder";

const tone = (short) => (short > 0 ? "bg-red-100 text-red-700" : "bg-emerald-50 text-emerald-700");

/** Kebutuhan barang PO: satu baris per produk, ukuran jadi kolom. HP: kartu (tanpa geser samping). */
export default function PreorderDemandTable({ demand }) {
  const { sizes, rows } = groupDemand(demand);
  const grid = { gridTemplateColumns: `minmax(0,2.4fr) repeat(${sizes.length}, minmax(0,1fr)) minmax(0,.9fr) minmax(0,.9fr)` };
  const totalNeed = rows.reduce((n, r) => n + r.total, 0);
  const totalShort = rows.reduce((n, r) => n + r.short, 0);
  const label = (row) => [row.series.join(", "), row.color === "default" ? "" : row.color].filter(Boolean).join(" · ");

  return (
    <div data-testid="preorder-demand" className="mb-3 overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 dark:border-slate-800 dark:bg-[#1a1d28] dark:text-white">
      <div className="flex flex-wrap items-baseline justify-between gap-1 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
        <p className="text-sm font-black">Kebutuhan barang pre-order</p>
        <p className="text-xs font-semibold text-slate-500">
          {totalNeed} pcs dibutuhkan · <span className={totalShort ? "text-red-600" : "text-emerald-600"}>{totalShort ? `kurang ${totalShort} pcs` : "stok cukup"}</span>
        </p>
      </div>

      <div className="hidden md:block">
        <div className="grid gap-1 px-4 py-2 text-center text-[11px] font-black uppercase text-slate-500" style={grid}>
          <span className="text-left">Produk</span>
          {sizes.map((s) => <span key={s}>{s}</span>)}
          <span>Total</span>
          <span>Kurang</span>
        </div>
        {rows.map((row) => (
          <div key={row.key} className="grid items-center gap-1 border-t border-slate-100 px-4 py-2 text-center dark:border-slate-800" style={grid}>
            <span className="min-w-0 text-left">
              <b className="block text-sm">{row.name}</b>
              <span className="block text-[11px] text-slate-500">{label(row)}</span>
            </span>
            {sizes.map((s) => {
              const cell = row.cells.find((c) => c.size === s);
              if (!cell) return <span key={s} className="text-slate-300">–</span>;
              return (
                <span key={s} className={`rounded-lg py-1 text-sm font-black tabular-nums ${tone(cell.short)}`} title={`Butuh ${cell.need}, stok ${cell.stock}`}>
                  {cell.need}
                  <small className="block text-[10px] font-semibold">{cell.short ? `kurang ${cell.short}` : "cukup"}</small>
                </span>
              );
            })}
            <span className="text-base font-black tabular-nums">{row.total}</span>
            <span className={`text-base font-black tabular-nums ${row.short ? "text-red-600" : "text-emerald-600"}`}>{row.short || "✓"}</span>
          </div>
        ))}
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
        Angka = jumlah dibutuhkan. Series yang berbagi stok digabung. Barang yang sudah diambil dari stok tidak dihitung.
      </p>
    </div>
  );
}
