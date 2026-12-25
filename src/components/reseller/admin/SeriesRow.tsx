"use client";

import { useEffect, useState } from "react";
import type { CatalogRow } from "./api";
import { rupiah } from "@/lib/reseller/format";
import RupiahInput from "@/components/reseller/RupiahInput";

function titleOf(row: CatalogRow, isSingle: boolean): string {
  if (isSingle) {
    return row.series ? `${row.name} — ${row.series}` : row.name;
  }
  return row.series || "—";
}

function discountOf(row: CatalogRow, defaultDiscount: number) {
  const special = row.reseller_discount_percent;
  const hasSpecial = special !== null && special !== undefined;
  return {
    hasSpecial,
    shown: hasSpecial ? Number(special) : defaultDiscount,
  };
}

/** Draft + commit harga minimum jual (auto-save saat blur/Enter). */
function useMinSell(
  row: CatalogRow,
  saving: boolean,
  onCommit: (value: number | null) => void
) {
  const [value, setValue] = useState(row.reseller_min_sell_price ?? 0);

  useEffect(() => {
    setValue(row.reseller_min_sell_price ?? 0);
  }, [row.id, row.reseller_min_sell_price]);

  const commit = () => {
    if (saving) return;
    const next = value > 0 ? value : null;
    if (next !== (row.reseller_min_sell_price ?? null)) onCommit(next);
  };

  return { value, setValue, commit };
}

function NewBadge({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <span className="pd-cip menipis">
      Baru
    </span>
  );
}

function DiscountCell({ row, defaultDiscount, muted }: { row: CatalogRow; defaultDiscount: number; muted: boolean }) {
  const { hasSpecial, shown } = discountOf(row, defaultDiscount);
  return (
    <span className="whitespace-nowrap">
      <span className={`font-bold text-[14px] ${muted ? "text-slate-500" : hasSpecial ? "text-slate-900" : "text-slate-500"}`}>
        {shown}%
      </span>
      <span
        className={`ml-1.5 ${hasSpecial ? "pd-khusus" : "text-[13px] text-slate-500"}`}
      >
        {hasSpecial ? "khusus" : "umum"}
      </span>
    </span>
  );
}

function MinSellField({
  row,
  saving,
  onCommit,
  compactLabel,
}: {
  row: CatalogRow;
  saving: boolean;
  onCommit: (value: number | null) => void;
  compactLabel?: boolean;
}) {
  const { value, setValue, commit } = useMinSell(row, saving, onCommit);
  const belowBuy = value > 0 && value < row.buy_price;
  return (
    <div>
      <RupiahInput
        value={value}
        onChange={setValue}
        onBlur={commit}
        compact
        disabled={saving}
        placeholder={
          !row.reseller_min_sell_price
            ? row.price.toLocaleString("id-ID")
            : "Belum diatur"
        }
        ariaLabel={`Harga minimum jual reseller ${row.series || row.name}`}
      />
      {belowBuy ? (
        <p className={`text-[12px] font-bold text-amber-700 ${compactLabel ? "" : "mt-0.5"}`}>
          Di bawah harga beli (batas tetap harga beli)
        </p>
      ) : null}
    </div>
  );
}

/** Satu baris series (tabel desktop). */
export default function SeriesRow({
  row,
  defaultDiscount,
  seriesLabel,
  isSingle,
  indent,
  selected,
  isNew,
  saving,
  onSelect,
  onToggle,
  onMinSellCommit,
}: {
  row: CatalogRow;
  defaultDiscount: number;
  seriesLabel?: string;
  isSingle: boolean;
  indent: boolean;
  selected: boolean;
  isNew: boolean;
  saving: boolean;
  onSelect: (checked: boolean) => void;
  onToggle: () => void;
  onMinSellCommit: (value: number | null) => void;
}) {
  const muted = !row.reseller_enabled;
  const title = seriesLabel || titleOf(row, isSingle);

  return (
    <tr className={selected ? "pilih" : undefined}>
      <td>
        <input
          type="checkbox"
          checked={selected}
          onChange={(e) => onSelect(e.target.checked)}
          aria-label={`Pilih series ${title}`}
          style={{ accentColor: "var(--ra)", width: 18, height: 18 }}
        />
      </td>
      <td className={indent ? "anak" : undefined}>
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className={`font-bold text-[14px] leading-tight ${muted ? "text-slate-500" : "text-slate-800"}`}>
            {title}
          </span>
          <NewBadge show={isNew} />
        </div>
      </td>
      <td className={`kanan uang ${muted ? "text-slate-500" : "text-slate-700"}`}>
        {rupiah(row.price)}
      </td>
      <td>
        <DiscountCell row={row} defaultDiscount={defaultDiscount} muted={muted} />
      </td>
      <td className={`kanan uang font-bold ${muted ? "text-slate-500" : "text-slate-900"}`}>
        {rupiah(row.buy_price)}
      </td>
      <td>
        <div>
          <MinSellField row={row} saving={saving} onCommit={onMinSellCommit} />
        </div>
      </td>
      <td className="tengah">
        <DijualToggle row={row} saving={saving} onToggle={onToggle} label={title} />
      </td>
    </tr>
  );
}

/** Versi kartu ringkas untuk mobile (tanpa scroll horizontal). */
export function SeriesCard({
  row,
  defaultDiscount,
  seriesLabel,
  isSingle,
  selected,
  isNew,
  saving,
  onSelect,
  onToggle,
  onMinSellCommit,
}: {
  row: CatalogRow;
  defaultDiscount: number;
  seriesLabel?: string;
  isSingle: boolean;
  selected: boolean;
  isNew: boolean;
  saving: boolean;
  onSelect: (checked: boolean) => void;
  onToggle: () => void;
  onMinSellCommit: (value: number | null) => void;
}) {
  const muted = !row.reseller_enabled;
  const title = seriesLabel || titleOf(row, isSingle);

  return (
    <div className={`rsa-seri ${selected ? "pilih" : ""}`}>
      <div className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={selected}
          onChange={(e) => onSelect(e.target.checked)}
          aria-label={`Pilih series ${title}`}
          style={{ accentColor: "var(--ra)", width: 18, height: 18, marginTop: 2 }}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={`font-bold text-[14.5px] leading-tight ${muted ? "text-slate-500" : "text-slate-800"}`}>
              {title}
            </span>
            <NewBadge show={isNew} />
          </div>
        </div>
        <DijualToggle row={row} saving={saving} onToggle={onToggle} label={title} />
      </div>

      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2.5 text-[14px]">
        <div>
          <span className="rsa-label">Harga katalog</span>
          <span className={`font-bold ${muted ? "text-slate-500" : "text-slate-700"}`}>{rupiah(row.price)}</span>
        </div>
        <div>
          <span className="rsa-label">Diskon</span>
          <DiscountCell row={row} defaultDiscount={defaultDiscount} muted={muted} />
        </div>
        <div>
          <span className="rsa-label">Harga beli</span>
          <span className={`font-bold ${muted ? "text-slate-500" : "text-slate-900"}`}>{rupiah(row.buy_price)}</span>
        </div>
        <div>
          <span className="rsa-label">Harga minimum jual</span>
          <MinSellField row={row} saving={saving} onCommit={onMinSellCommit} compactLabel />
        </div>
      </div>
    </div>
  );
}

function DijualToggle({
  row,
  saving,
  onToggle,
  label,
}: {
  row: CatalogRow;
  saving: boolean;
  onToggle: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={row.reseller_enabled}
      aria-label={`Dijual ke reseller: ${label}`}
      disabled={saving}
      onClick={onToggle}
      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors disabled:opacity-60 ${
        row.reseller_enabled ? "rsa-nyala" : "bg-slate-300"
      }`}
    >
      <span
        className="inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow transition-transform"
        style={{ transform: row.reseller_enabled ? "translateX(22px)" : "translateX(3px)" }}
      />
    </button>
  );
}
