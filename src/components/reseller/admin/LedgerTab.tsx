"use client";

import { useCallback, useEffect, useState } from "react";
import { Pencil } from "lucide-react";
import { AdminApiError, opsResellerApi, type LedgerRow, type ResellerAdminRow } from "./api";
import { describeLedgerRow, rupiah, tglJamID } from "@/lib/reseller/format";
import MutationBadge from "./MutationBadge";
import RupiahInput from "@/components/reseller/RupiahInput";
import { Modal } from "./Modal";

const LEDGER_TYPES: { key: string; label: string }[] = [
  { key: "", label: "Semua jenis" },
  { key: "topup", label: "Top up" },
  { key: "order_debit", label: "Pesanan" },
  { key: "order_refund", label: "Refund pesanan" },
  { key: "withdrawal_hold", label: "Tarik saldo" },
  { key: "withdrawal_release", label: "Penarikan ditolak" },
  { key: "adjustment", label: "Koreksi admin" },
];

function currentMonth(): string {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 7);
}

/** Mutasi saldo semua reseller + koreksi manual (wajib catatan). */
export default function LedgerTab({
  resellers,
  onChanged,
}: {
  resellers: ResellerAdminRow[];
  onChanged: () => void;
}) {
  const [resellerId, setResellerId] = useState("");
  const [jenis, setJenis] = useState("");
  const [bulan, setBulan] = useState(currentMonth());
  const [rows, setRows] = useState<LedgerRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [adjustOpen, setAdjustOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await opsResellerApi.ledger({ reseller_id: resellerId || undefined, jenis: jenis || undefined, bulan, pageSize: 100 });
      setRows(res.data);
      setTotal(res.total);
    } catch {
      setError("Gagal memuat mutasi saldo.");
    } finally {
      setLoading(false);
    }
  }, [resellerId, jenis, bulan]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="rsa-isi">
      <div className="rsa-alat">
        <select
          className="rsa-isian"
          value={resellerId}
          onChange={(e) => setResellerId(e.target.value)}
          aria-label="Filter reseller"
        >
          <option value="">Semua reseller</option>
          {resellers.map((row) => (
            <option key={row.id} value={row.id}>
              {row.store_name}
            </option>
          ))}
        </select>
        <select
          className="rsa-isian"
          value={jenis}
          onChange={(e) => setJenis(e.target.value)}
          aria-label="Filter jenis"
        >
          {LEDGER_TYPES.map((type) => (
            <option key={type.key} value={type.key}>
              {type.label}
            </option>
          ))}
        </select>
        <input
          type="month"
          className="rsa-isian"
          value={bulan}
          onChange={(e) => setBulan(e.target.value)}
          aria-label="Filter bulan"
        />
        <button
          type="button"
          onClick={() => setAdjustOpen(true)}
          className="rsa-tombol utama"
        >
          <Pencil size={16} aria-hidden="true" /> Koreksi saldo
        </button>
      </div>

      {error ? <div className="rsa-pesan salah">{error}</div> : null}

      <div className="pd-tabel rsa-tabel">
        {loading ? (
          <div className="rsa-kosong polos">Memuat mutasi…</div>
        ) : rows.length === 0 ? (
          <div className="rsa-kosong polos">
            <b>Belum ada mutasi</b>
            Ubah reseller, jenis, atau bulannya.
          </div>
        ) : (
          <div>
            <table>
              <thead>
                <tr>
                  <th>Tanggal</th>
                  <th>Reseller</th>
                  <th>Mutasi</th>
                  <th className="kanan">Jumlah</th>
                  <th className="kanan">Saldo akhir</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const view = describeLedgerRow(row, { fullAccount: true, showActor: true });
                  const pemilik = row.resellers?.owner_name;
                  return (
                    <tr key={row.id}>
                      <td data-label="Tanggal" className="redup">{tglJamID(row.created_at)}</td>
                      <td data-label="Reseller">
                        <b>{row.resellers?.store_name || "—"}</b>
                        {pemilik && pemilik !== row.resellers?.store_name ? <small>{pemilik}</small> : null}
                      </td>
                      <td className="lebar">
                        <span className="rsa-mutasi">
                          <b>{view.title}</b>
                          <MutationBadge status={view.badge} />
                        </span>
                        <small>{view.description}</small>
                        {view.extra ? <small>{view.extra}</small> : null}
                      </td>
                      <td data-label="Jumlah" className="kanan">
                        <b className={`uang ${row.amount >= 0 ? "naik" : ""}`}>
                          {row.amount >= 0 ? "+" : "−"}
                          {rupiah(Math.abs(row.amount))}
                        </b>
                      </td>
                      <td data-label="Saldo akhir" className="kanan"><span className="uang">{rupiah(row.balance_after)}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {total > rows.length ? (
              <p className="rsa-kaki">
                Menampilkan {rows.length} dari {total} mutasi. Persempit filter untuk melihat sisanya.
              </p>
            ) : null}
          </div>
        )}
      </div>

      {adjustOpen ? (
        <KoreksiSaldoModal
          resellers={resellers}
          onClose={() => setAdjustOpen(false)}
          onSaved={() => {
            setAdjustOpen(false);
            load();
            onChanged();
          }}
        />
      ) : null}
    </div>
  );
}

function KoreksiSaldoModal({
  resellers,
  onClose,
  onSaved,
}: {
  resellers: ResellerAdminRow[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [resellerId, setResellerId] = useState("");
  const [direction, setDirection] = useState<"add" | "sub">("add");
  const [amount, setAmount] = useState(0);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    setError("");
    if (!resellerId) return setError("Pilih reseller dulu.");
    if (!amount || amount < 1) return setError("Jumlah koreksi tidak valid.");
    if (!note.trim()) return setError("Catatan koreksi wajib diisi.");
    setBusy(true);
    try {
      await opsResellerApi.adjust({
        reseller_id: resellerId,
        amount: direction === "add" ? amount : -amount,
        note: note.trim(),
      });
      onSaved();
    } catch (e) {
      setError(e instanceof AdminApiError ? e.message : "Gagal menyimpan koreksi.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Koreksi saldo" onClose={onClose} width={460}>
      <div className="space-y-3">
        <div>
          <label className="rsa-label">Reseller</label>
          <select
            className="rsa-isian penuh"
            value={resellerId}
            onChange={(e) => setResellerId(e.target.value)}
          >
            <option value="">— Pilih reseller —</option>
            {resellers.map((row) => (
              <option key={row.id} value={row.id}>
                {row.store_name} ({row.owner_name})
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="rsa-label">Arah</label>
            <select
              className="rsa-isian penuh"
              value={direction}
              onChange={(e) => setDirection(e.target.value as "add" | "sub")}
            >
              <option value="add">Tambah saldo</option>
              <option value="sub">Kurangi saldo</option>
            </select>
          </div>
          <div>
            <label className="rsa-label">Jumlah (Rp)</label>
            <RupiahInput value={amount} onChange={setAmount} placeholder="100.000" />
          </div>
        </div>
        <div>
          <label className="rsa-label">
            Catatan <span className="text-red-500">*</span>
          </label>
          <textarea
            className="rsa-isian penuh"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Alasan koreksi (wajib)"
          />
        </div>
        <p className="text-[12px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          Koreksi tercatat permanen di mutasi saldo dan tidak bisa dihapus.
        </p>
        {error ? <p className="text-sm text-red-600 font-semibold">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rsa-tombol">
            Batal
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={busy}
            className="rsa-tombol utama"
          >
            {busy ? "Menyimpan…" : "Simpan koreksi"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
