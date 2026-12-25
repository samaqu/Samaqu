"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import {
  AdminApiError,
  opsResellerApi,
  type CatalogRow,
  type CatalogUpdate,
} from "./api";
import type { CatalogGroup } from "./ProductGroupRow";
import BulkBar from "./BulkBar";
import PriceTable from "./PriceTable";
import { AdminToast } from "./Modal";

const NEW_SERIES_DAYS = 7;

/** Tab "Produk & Harga": diskon default + tabel per series + aksi massal. */
export default function PriceTab() {
  const [rows, setRows] = useState<CatalogRow[]>([]);
  const [defaultDiscount, setDefaultDiscount] = useState(25);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [status, setStatus] = useState<"all" | "on" | "off">("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [toast, setToast] = useState<{ message: string; tone: "ok" | "err" } | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  const load = useCallback(async (preserveSelection = false) => {
    try {
      const res = await opsResellerApi.catalog();
      setRows(res.data);
      setDefaultDiscount(res.default_discount);
      setError("");
      if (!preserveSelection) setSelected(new Set());
      else
        setSelected((prev) => {
          const ids = new Set(res.data.map((row) => row.id));
          return new Set([...prev].filter((id) => ids.has(id)));
        });
    } catch {
      setError("Gagal memuat produk. Coba lagi.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const categories = useMemo(
    () => [...new Set(rows.map((row) => row.category).filter(Boolean))].sort(),
    [rows]
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (category !== "all" && row.category !== category) return false;
      if (status === "on" && !row.reseller_enabled) return false;
      if (status === "off" && row.reseller_enabled) return false;
      if (!needle) return true;
      return `${row.name} ${row.series || ""} ${row.kain || ""}`.toLowerCase().includes(needle);
    });
  }, [rows, query, category, status]);

  const groups = useMemo<CatalogGroup[]>(() => {
    const map = new Map<string, CatalogGroup>();
    for (const row of filtered) {
      const key = `${row.category}|${row.name}`;
      const group = map.get(key) || {
        key,
        name: row.name,
        category: row.category,
        kain: row.kain,
        rows: [],
      };
      group.rows.push(row);
      map.set(key, group);
    }
    return [...map.values()];
  }, [filtered]);

  const isNewRow = (row: CatalogRow) => {
    if (row.reseller_enabled || !row.created_at) return false;
    const age = Date.now() - new Date(row.created_at).getTime();
    return age >= 0 && age <= NEW_SERIES_DAYS * 86_400_000;
  };

  const toggleSelectRow = (id: string, checked: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const selectGroup = (ids: string[], checked: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  /** Simpan satu perubahan baris. Reload menjaga harga beli/min jual tetap akurat. */
  const saveRow = async (row: CatalogRow, updates: CatalogUpdate, message: string) => {
    setSavingId(row.id);
    try {
      await opsResellerApi.saveCatalog([updates]);
      await load(true);
      setToast({ message, tone: "ok" });
    } catch (e) {
      setToast({ message: e instanceof AdminApiError ? e.message : "Gagal menyimpan.", tone: "err" });
    } finally {
      setSavingId(null);
    }
  };

  const saveToggle = (row: CatalogRow) =>
    saveRow(
      row,
      { id: row.id, reseller_enabled: !row.reseller_enabled },
      `${row.series || row.name} ${!row.reseller_enabled ? "dinyalakan" : "dimatikan"} untuk reseller.`
    );

  const saveMinSell = (row: CatalogRow, value: number | null) =>
    saveRow(
      row,
      { id: row.id, reseller_min_sell_price: value },
      value === null
        ? `Harga minimum jual ${row.series || row.name} dikosongkan (ikut harga beli).`
        : `Harga minimum jual ${row.series || row.name} disimpan.`
    );

  const applyBulk = async (updates: CatalogUpdate[], message: string): Promise<boolean> => {
    setBulkBusy(true);
    try {
      await opsResellerApi.saveCatalog(updates);
      setSelected(new Set());
      await load();
      setToast({ message, tone: "ok" });
      return true;
    } catch (e) {
      setToast({ message: e instanceof AdminApiError ? e.message : "Gagal menyimpan perubahan.", tone: "err" });
      return false;
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div className="rsa-isi">
      <div className="rsa-alat">
        <div className="rsa-cari">
          <Search size={18} aria-hidden="true" />
          <input
            className="rsa-isian"
            placeholder="Cari produk, series, atau kain…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          className="rsa-isian"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          aria-label="Filter kategori"
        >
          <option value="all">Semua kategori</option>
          {categories.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
        <select
          className="rsa-isian"
          value={status}
          onChange={(e) => setStatus(e.target.value as "all" | "on" | "off")}
          aria-label="Filter status reseller"
        >
          <option value="all">Semua status</option>
          <option value="on">Dijual ke reseller</option>
          <option value="off">Belum dijual</option>
        </select>
      </div>

      {error ? (
        <div className="rsa-pesan salah">
          {error}{" "}
          <button type="button" className="underline font-bold" onClick={() => load()}>
            Coba lagi
          </button>
        </div>
      ) : null}

      <BulkBar selectedIds={[...selected]} busy={bulkBusy} onApply={applyBulk} />

      {loading ? (
        <div className="rsa-kosong">
          Memuat produk…
        </div>
      ) : (
        <PriceTable
          groups={groups}
          defaultDiscount={defaultDiscount}
          selected={selected}
          savingId={savingId}
          onSelectGroup={selectGroup}
          onSelectRow={toggleSelectRow}
          onToggle={saveToggle}
          onMinSellCommit={saveMinSell}
          isNewRow={isNewRow}
        />
      )}

      {toast ? <AdminToast message={toast.message} tone={toast.tone} onClose={() => setToast(null)} /> : null}
    </div>
  );
}
