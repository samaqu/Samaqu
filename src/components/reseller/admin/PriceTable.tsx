"use client";

import type { CatalogRow } from "./api";
import ProductGroupRow, { type CatalogGroup } from "./ProductGroupRow";
import MobilePriceList from "./MobilePriceList";

/** Tabel Produk & Harga: desktop tabel rapat, mobile kartu per series. */
export default function PriceTable({
  groups,
  defaultDiscount,
  selected,
  savingId,
  onSelectGroup,
  onSelectRow,
  onToggle,
  onMinSellCommit,
  isNewRow,
}: {
  groups: CatalogGroup[];
  defaultDiscount: number;
  selected: Set<string>;
  savingId: string | null;
  onSelectGroup: (ids: string[], checked: boolean) => void;
  onSelectRow: (id: string, checked: boolean) => void;
  onToggle: (row: CatalogRow) => void;
  onMinSellCommit: (row: CatalogRow, value: number | null) => void;
  isNewRow: (row: CatalogRow) => boolean;
}) {
  return (
    <div className="pd-tabel rsa-tabel">
      <div className="hidden md:block">
        <table className="rsa-harga">
          <colgroup>
            <col style={{ width: 34 }} />
            <col />
            <col style={{ width: 100 }} />
            <col style={{ width: 112 }} />
            <col style={{ width: 150 }} />
            <col style={{ width: 200 }} />
            <col style={{ width: 62 }} />
          </colgroup>
          <thead>
            <tr>
              <th> </th>
              <th>Series</th>
              <th className="kanan">Harga katalog</th>
              <th>Diskon</th>
              <th className="kanan">Harga beli reseller</th>
              <th
               
                title="Batas terendah harga jual reseller. Kosong = harga katalog; tidak bisa di bawah harga beli."
              >
                Harga minimum jual
              </th>
              <th className="tengah">Dijual</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <ProductGroupRow
                key={group.key}
                group={group}
                defaultDiscount={defaultDiscount}
                selected={selected}
                savingId={savingId}
                onSelectGroup={(checked) => onSelectGroup(group.rows.map((row) => row.id), checked)}
                onSelectRow={onSelectRow}
                onToggle={onToggle}
                onMinSellCommit={onMinSellCommit}
                isNewRow={isNewRow}
              />
            ))}
            {groups.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-slate-500 text-sm font-semibold">
                  Tidak ada produk yang cocok dengan filter.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div className="md:hidden p-3">
        {groups.length === 0 ? (
          <p className="py-8 text-center text-slate-500 text-sm font-semibold">
            Tidak ada produk yang cocok dengan filter.
          </p>
        ) : (
          <MobilePriceList
            groups={groups}
            defaultDiscount={defaultDiscount}
            selected={selected}
            savingId={savingId}
            onSelectGroup={onSelectGroup}
            onSelectRow={onSelectRow}
            onToggle={onToggle}
            onMinSellCommit={onMinSellCommit}
            isNewRow={isNewRow}
          />
        )}
      </div>

      <p className="rsa-kaki">
        <b>Harga minimum jual</b> adalah batas terendah harga jual reseller. Kosong berarti sama dengan harga katalog, dan
        tidak bisa di bawah harga beli reseller. Hanya produk Katalog website yang bisa dijual reseller.
      </p>
    </div>
  );
}
