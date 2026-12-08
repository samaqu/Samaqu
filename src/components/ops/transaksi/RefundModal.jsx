"use client";

import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { formatRupiah } from "@/components/ops/transaksi/transaksi-format";

/**
 * Catat refund uang saja dari detail pesanan. Barang TIDAK kembali ke stok
 * (untuk barang kembali, pakai menu Retur). Omset Laporan terpotong di tanggal refund.
 */
export default function RefundModal({ order, onClose, onDone }) {
  const items = useMemo(() => (order?.items || []).filter((it) => it.id), [order]);
  const [picked, setPicked] = useState({});
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const pickedItems = items.filter((it) => picked[it.id]);
  const itemsTotal = pickedItems.reduce((sum, it) => sum + (Number(it.price) || 0) * (Number(it.quantity) || 1), 0);

  const toggle = (it) => {
    const next = { ...picked, [it.id]: !picked[it.id] };
    setPicked(next);
    // Nominal otomatis = harga barang yang dipilih; tetap bisa diubah.
    const total = items
      .filter((x) => next[x.id])
      .reduce((sum, x) => sum + (Number(x.price) || 0) * (Number(x.quantity) || 1), 0);
    setAmount(total ? String(total) : "");
  };

  const submit = async () => {
    setError("");
    setBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      const res = await fetch("/api/ops/refund", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          order_number: order.order_number,
          items: pickedItems.map((it) => ({ order_item_id: it.id, qty: Number(it.quantity) || 1 })),
          refund_amount: Number(String(amount).replace(/\D/g, "")) || 0,
          notes,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error || "Gagal mencatat refund");
      onDone?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mencatat refund");
    } finally {
      setBusy(false);
    }
  };

  const nominal = Number(String(amount).replace(/\D/g, "")) || 0;
  const disabled = busy || pickedItems.length === 0 || nominal <= 0 || nominal > itemsTotal;

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 10000, background: "rgba(15,23,42,.45)", display: "grid", placeItems: "center", padding: 16 }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ width: "100%", maxWidth: 440, background: "#fff", borderRadius: 16, padding: 20, boxShadow: "0 20px 60px rgba(0,0,0,.25)" }}
      >
        <h3 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>Refund pesanan {order.order_number}</h3>
        <p style={{ fontSize: 12.5, color: "#64748b", margin: "4px 0 12px" }}>
          Uang dikembalikan ke customer. Barang tidak masuk stok, dan omset berkurang sebesar nominal refund.
        </p>

        <div style={{ display: "grid", gap: 6 }}>
          {items.map((it) => (
            <label
              key={it.id}
              style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", border: "1px solid #e2e8f0", borderRadius: 10, cursor: "pointer", fontSize: 13.5 }}
            >
              <input type="checkbox" checked={!!picked[it.id]} onChange={() => toggle(it)} />
              <span style={{ flex: 1 }}>
                <b>{it.product_name}</b>
                <small style={{ display: "block", color: "#64748b" }}>
                  {[it.size, `× ${it.quantity}`].filter(Boolean).join(" · ")}
                </small>
              </span>
              <b>Rp {formatRupiah((Number(it.price) || 0) * (Number(it.quantity) || 1))}</b>
            </label>
          ))}
        </div>

        <label style={{ display: "block", fontSize: 12.5, fontWeight: 700, margin: "12px 0 4px" }}>Nominal refund (Rp)</label>
        <input
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          inputMode="numeric"
          placeholder="0"
          style={{ width: "100%", padding: "9px 11px", border: "1px solid #cbd5e1", borderRadius: 10, fontSize: 14 }}
        />
        {nominal > itemsTotal ? (
          <p style={{ color: "#b91c1c", fontSize: 12, margin: "4px 0 0" }}>Tidak boleh lebih dari harga barang yang dipilih.</p>
        ) : null}

        <label style={{ display: "block", fontSize: 12.5, fontWeight: 700, margin: "12px 0 4px" }}>Catatan (opsional)</label>
        <input
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          style={{ width: "100%", padding: "9px 11px", border: "1px solid #cbd5e1", borderRadius: 10, fontSize: 14 }}
        />

        {error ? <p style={{ color: "#b91c1c", fontSize: 12.5, margin: "10px 0 0" }}>{error}</p> : null}

        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
          <button type="button" onClick={onClose} disabled={busy} style={{ flex: 1, height: 40, border: 0, borderRadius: 10, background: "#f1f5f9", fontWeight: 800, cursor: "pointer" }}>
            Batal
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={disabled}
            style={{ flex: 1.4, height: 40, border: 0, borderRadius: 10, background: disabled ? "#fca5a5" : "#dc2626", color: "#fff", fontWeight: 800, cursor: disabled ? "not-allowed" : "pointer" }}
          >
            {busy ? "Menyimpan…" : "Catat Refund"}
          </button>
        </div>
      </div>
    </div>
  );
}
