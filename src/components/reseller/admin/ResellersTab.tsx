"use client";

import { useMemo, useState } from "react";
import { XCircle, CheckCircle, Pencil, Plus, Search, ShoppingBag } from "lucide-react";
import { AdminApiError, opsResellerApi, type ResellerAdminRow } from "./api";
import { rupiah } from "@/lib/reseller/format";
import type { LevelTier } from "@/lib/reseller/level";
import { ConfirmActionModal } from "./Modal";
import ResellerFormModal from "./ResellerFormModal";

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  active: { label: "Aktif", cls: "aman" },
  suspended: { label: "Nonaktif", cls: "menipis" },
  rejected: { label: "Ditolak", cls: "habis" },
  pending: { label: "Menunggu", cls: "biasa" },
};

export default function ResellersTab({
  rows,
  loading,
  defaultDiscount,
  levels,
  onChanged,
  onOpenDetail,
  onCreateOrder,
}: {
  rows: ResellerAdminRow[];
  loading: boolean;
  /** Diskon default pengaturan reseller (persen), untuk reseller tanpa diskon khusus. */
  defaultDiscount: number;
  /** Tiga level yang berlaku (nama + batas), untuk pilihan level manual di form. */
  levels: LevelTier[];
  onChanged: () => void;
  onOpenDetail: (row: ResellerAdminRow) => void;
  /** Buka tab "Buat Pesanan" dengan reseller ini sudah terpilih (hanya reseller Aktif). */
  onCreateOrder?: (row: ResellerAdminRow) => void;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [form, setForm] = useState<{ open: boolean; initial: ResellerAdminRow | null }>({ open: false, initial: null });
  const [toggle, setToggle] = useState<ResellerAdminRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (status !== "all" && row.status !== status) return false;
      if (!needle) return true;
      return (
        row.store_name.toLowerCase().includes(needle) ||
        row.owner_name.toLowerCase().includes(needle) ||
        String(row.whatsapp || "").includes(needle) ||
        String(row.city || "").toLowerCase().includes(needle)
      );
    });
  }, [rows, query, status]);

  const setActive = async (row: ResellerAdminRow, active: boolean) => {
    setBusy(true);
    setError("");
    try {
      await opsResellerApi.updateReseller(row.id, { status: active ? "active" : "suspended" });
      setToggle(null);
      onChanged();
    } catch (e) {
      setError(e instanceof AdminApiError ? e.message : "Gagal mengubah status.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rsa-isi">
      <div className="rsa-alat">
        <div className="rsa-cari">
          <Search size={18} aria-hidden="true" />
          <input
            className="rsa-isian"
            placeholder="Cari nama toko, pemilik, WA, kota…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          className="rsa-isian"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          aria-label="Filter status"
        >
          <option value="all">Semua status</option>
          <option value="active">Aktif</option>
          <option value="suspended">Nonaktif</option>
          <option value="rejected">Ditolak</option>
        </select>
        <button
          type="button"
          onClick={() => setForm({ open: true, initial: null })}
          className="rsa-tombol utama"
        >
          <Plus size={15} /> Tambah Reseller
        </button>
      </div>

      {error ? <div className="rsa-pesan salah">{error}</div> : null}

      <div className="pd-tabel rsa-tabel">
        {loading ? (
          <div className="rsa-kosong polos">Memuat reseller…</div>
        ) : filtered.length === 0 ? (
          <div className="rsa-kosong polos">
            <b>{rows.length === 0 ? "Belum ada reseller" : "Tidak ada reseller yang cocok"}</b>
            {rows.length === 0 ? "Klik “Tambah Reseller” untuk membuat akun pertama." : "Ubah kata pencarian atau pilihan statusnya."}
          </div>
        ) : (
          <div>
            <table>
              <thead>
                <tr>
                  <th>Toko</th>
                  <th>WhatsApp</th>
                  <th className="kanan">Saldo</th>
                  <th>Diskon</th>
                  <th>Level</th>
                  <th>Status</th>
                  <th className="kanan">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => {
                  const badge = STATUS_BADGE[row.status] || STATUS_BADGE.pending;
                  const aktif = row.status === "active";
                  const ikutDefault = row.discount_percent === null || row.discount_percent === undefined || row.discount_percent === "";
                  return (
                    <tr key={row.id} className="bisa-klik" onClick={() => onOpenDetail(row)}>
                      <td className="judul">
                        <button
                          type="button"
                          className="rsa-toko"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenDetail(row);
                          }}
                        >
                          <b>{row.store_name}</b>
                          {row.owner_name !== row.store_name ? <small>{row.owner_name}</small> : null}
                        </button>
                      </td>
                      <td data-label="WhatsApp">
                        <span>{row.whatsapp || "—"}</span>
                        {row.city ? <small>{row.city}</small> : null}
                      </td>
                      <td data-label="Saldo" className="kanan">
                        <b className="uang">{rupiah(row.saldo?.saldo_tersedia ?? 0)}</b>
                        {(row.saldo?.saldo_ditahan ?? 0) > 0 ? <small className="ingat">ditahan {rupiah(row.saldo?.saldo_ditahan ?? 0)}</small> : null}
                      </td>
                      <td data-label="Diskon">
                        <b>{ikutDefault ? defaultDiscount : Number(row.discount_percent)}%</b>
                        <small>{ikutDefault ? "diskon umum" : "diskon khusus"}</small>
                      </td>
                      <td data-label="Level">
                        {row.level ? (
                          <>
                            <b>{row.level.label}</b>
                            <small>
                              {rupiah(row.level.rata_rata)}/bulan
                              {row.level.manual ? ", diatur manual" : ""}
                            </small>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td data-label="Status">
                        <span className={`pd-cip ${badge.cls}`}>{badge.label}</span>
                      </td>
                      <td className="aksi">
                        <div className="rsa-aksi" onClick={(e) => e.stopPropagation()}>
                          {onCreateOrder && aktif ? (
                            <button type="button" className="rsa-tombol lembut" title="Buat pesanan" aria-label={`Buat pesanan untuk ${row.store_name}`} onClick={() => onCreateOrder(row)}>
                              <ShoppingBag size={17} aria-hidden="true" /> <span>Pesan</span>
                            </button>
                          ) : null}
                          <button type="button" className="rsa-tombol ikon" title="Ubah data" aria-label={`Ubah ${row.store_name}`} onClick={() => setForm({ open: true, initial: row })}>
                            <Pencil size={17} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className={`rsa-tombol ikon ${aktif ? "bahaya" : ""}`}
                            title={aktif ? "Nonaktifkan" : "Aktifkan"}
                            aria-label={`${aktif ? "Nonaktifkan" : "Aktifkan"} ${row.store_name}`}
                            onClick={() => setToggle(row)}
                          >
                            {aktif ? <XCircle size={17} aria-hidden="true" /> : <CheckCircle size={17} aria-hidden="true" />}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {form.open ? (
        <ResellerFormModal
          initial={form.initial}
          defaultDiscount={defaultDiscount}
          levels={levels}
          onClose={() => setForm({ open: false, initial: null })}
          onSaved={onChanged}
        />
      ) : null}

      {toggle ? (
        <ConfirmActionModal
          title={toggle.status === "active" ? "Nonaktifkan reseller" : "Aktifkan reseller"}
          description={
            toggle.status === "active"
              ? `Nonaktifkan ${toggle.store_name}? Reseller tidak bisa login sampai diaktifkan lagi.`
              : `Aktifkan kembali ${toggle.store_name}? Reseller bisa login dan berjualan lagi.`
          }
          confirmLabel={toggle.status === "active" ? "Nonaktifkan" : "Aktifkan"}
          tone={toggle.status === "active" ? "danger" : "primary"}
          busy={busy}
          onClose={() => setToggle(null)}
          onConfirm={() => setActive(toggle, toggle.status !== "active")}
        />
      ) : null}
    </div>
  );
}
