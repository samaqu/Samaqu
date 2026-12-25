"use client";

import { useState } from "react";
import { ArrowDownToLine, ArrowUpFromLine, Check, CheckCircle, Image as ImageIcon, ReceiptText } from "lucide-react";
import {
  AdminApiError,
  opsResellerApi,
  type QueueOrderPayment,
  type QueuePayload,
  type QueueTopup,
  type QueueWithdrawal,
} from "./api";
import { rupiah, tglJamID } from "@/lib/reseller/format";
import { bankDisplayName } from "@/lib/reseller/banks";
import { ConfirmActionModal, Modal } from "./Modal";

type Chip = "semua" | "topup" | "kekurangan" | "penarikan";

const CHIPS: { key: Chip; label: string }[] = [
  { key: "semua", label: "Semua" },
  { key: "topup", label: "Top up" },
  { key: "kekurangan", label: "Bayar kekurangan" },
  { key: "penarikan", label: "Penarikan" },
];

function maskWa(value: string | null | undefined): string {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length <= 4) return digits || "-";
  return `${digits.slice(0, 4)}••••${digits.slice(-3)}`;
}

/** Label metode pembayaran yang dipilih reseller (data lama default "bsi"). */
const metode = (value: string | null | undefined) => (value === "qris" ? "QRIS" : "Transfer BSI");

const JENIS = {
  topup: { label: "Top up saldo", icon: ArrowDownToLine, setuju: "Uang masuk" },
  kekurangan: { label: "Bayar kekurangan", icon: ReceiptText, setuju: "Uang masuk" },
  penarikan: { label: "Tarik saldo", icon: ArrowUpFromLine, setuju: "Sudah ditransfer" },
} as const;

export default function QueueTab({
  queue,
  loading,
  onChanged,
  onOpenOrder,
}: {
  queue: QueuePayload | null;
  loading: boolean;
  onChanged: () => void;
  /** Buka Detail Transaksi untuk nomor pesanan di baris "Bayar kekurangan". */
  onOpenOrder?: (orderNumber: string) => void;
}) {
  const [chip, setChip] = useState<Chip>("semua");
  const [proof, setProof] = useState<string | null>(null);
  const [action, setAction] = useState<
    | { kind: "topup-approve" | "topup-reject"; row: QueueTopup }
    | { kind: "kekurangan-approve" | "kekurangan-reject"; row: QueueOrderPayment }
    | { kind: "penarikan-approve" | "penarikan-reject"; row: QueueWithdrawal }
    | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const total = queue ? queue.topups.length + queue.order_payments.length + queue.withdrawals.length : 0;
  const shown =
    chip === "semua"
      ? total
      : chip === "topup"
        ? queue?.topups.length ?? 0
        : chip === "kekurangan"
          ? queue?.order_payments.length ?? 0
          : queue?.withdrawals.length ?? 0;

  const run = async (fn: () => Promise<unknown>) => {
    setError("");
    setBusy(true);
    try {
      await fn();
      setAction(null);
      onChanged();
    } catch (e) {
      setError(e instanceof AdminApiError ? e.message : "Aksi gagal. Coba lagi.");
    } finally {
      setBusy(false);
    }
  };

  const jumlah = (key: Chip) =>
    key === "topup"
      ? queue?.topups.length ?? 0
      : key === "kekurangan"
        ? queue?.order_payments.length ?? 0
        : key === "penarikan"
          ? queue?.withdrawals.length ?? 0
          : total;

  const antrean = [
    ...(queue?.topups ?? []).map((row) => ({
      jenis: "topup" as const,
      row,
      bukti: row.proof_url,
      rincian: <>{row.code} · {metode(row.payment_method)}</>,
      tolak: () => setAction({ kind: "topup-reject", row }),
      terima: () => setAction({ kind: "topup-approve", row }),
    })),
    ...(queue?.order_payments ?? []).map((row) => ({
      jenis: "kekurangan" as const,
      row,
      bukti: row.proof_url,
      rincian: (
        <>
          Pesanan{" "}
          {row.orders?.order_number && onOpenOrder ? (
            <button type="button" className="rsa-tautan" onClick={() => onOpenOrder(row.orders!.order_number)}>
              {row.orders.order_number}
            </button>
          ) : (
            row.orders?.order_number || "—"
          )}{" "}
          · {metode(row.payment_method)}
        </>
      ),
      tolak: () => setAction({ kind: "kekurangan-reject", row }),
      terima: () => setAction({ kind: "kekurangan-approve", row }),
    })),
    ...(queue?.withdrawals ?? []).map((row) => ({
      jenis: "penarikan" as const,
      row,
      bukti: null,
      rincian: (
        <>
          Transfer <b>{rupiah(row.transfer_amount)}</b> ke {bankDisplayName(row.bank_name)} <b>{row.bank_number || "—"}</b> a.n. {row.bank_holder}
          {" "}(biaya admin {rupiah(row.admin_fee)})
        </>
      ),
      tolak: () => setAction({ kind: "penarikan-reject", row }),
      terima: () => setAction({ kind: "penarikan-approve", row }),
    })),
  ].filter((item) => chip === "semua" || item.jenis === chip);

  return (
    <div className="rsa-isi">
      <div className="rsa-saring" role="group" aria-label="Saring jenis antrean">
        {CHIPS.map((item) => (
          <button key={item.key} type="button" aria-pressed={chip === item.key} onClick={() => setChip(item.key)}>
            {item.label} <em>{jumlah(item.key)}</em>
          </button>
        ))}
      </div>

      {error ? <p className="rsa-pesan salah" role="alert">{error}</p> : null}

      {loading && !queue ? (
        <p className="rsa-kosong">Memuat antrean…</p>
      ) : shown === 0 ? (
        <div className="rsa-kosong">
          <CheckCircle size={30} aria-hidden="true" />
          <b>Semua beres</b>
          Tidak ada yang perlu dicek.
        </div>
      ) : (
        <ul className="rsa-antre">
          {antrean.map((item) => {
            const { icon: Icon, label, setuju } = JENIS[item.jenis];
            const pemilik = item.row.resellers?.owner_name;
            const toko = item.row.resellers?.store_name || "—";
            return (
              <li key={`${item.jenis}-${item.row.id}`}>
                <span className={`ikon ${item.jenis}`} aria-hidden="true"><Icon size={21} /></span>
                <div className="siapa">
                  <small>{label} · {tglJamID(item.row.created_at)}</small>
                  <b>{toko}</b>
                  <p>
                    {pemilik && pemilik !== toko ? `${pemilik} · ` : ""}
                    {maskWa(item.row.resellers?.whatsapp)}
                  </p>
                  <p>{item.rincian}</p>
                </div>
                <div className="uang">
                  <b>{rupiah(item.row.amount)}</b>
                  {item.jenis === "penarikan" ? <small>ditahan dari saldo</small> : null}
                </div>
                <div className="aksi">
                  {item.bukti ? (
                    <button type="button" className="rsa-tombol" onClick={() => setProof(item.bukti)}>
                      <ImageIcon size={17} aria-hidden="true" /> Bukti
                    </button>
                  ) : null}
                  <button type="button" className="rsa-tombol bahaya" onClick={item.tolak}>Tolak</button>
                  <button type="button" className="rsa-tombol utama" onClick={item.terima}>
                    <Check size={17} aria-hidden="true" /> {setuju}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {proof ? (
        <Modal title="Bukti transfer" onClose={() => setProof(null)} width={560}>
          <img src={proof} alt="Bukti transfer" className="w-full rounded-xl border border-slate-200" />
        </Modal>
      ) : null}

      {action ? (
        <ConfirmActionModal
          title={
            action.kind.startsWith("topup")
              ? action.kind === "topup-approve"
                ? "Konfirmasi top up"
                : "Tolak top up"
              : action.kind.startsWith("kekurangan")
                ? action.kind === "kekurangan-approve"
                  ? "Konfirmasi bayar kekurangan"
                  : "Tolak bayar kekurangan"
                : action.kind === "penarikan-approve"
                  ? "Konfirmasi penarikan"
                  : "Tolak penarikan"
          }
          description={
            action.kind.startsWith("topup")
              ? action.kind === "topup-approve"
                ? `Konfirmasi top up ${rupiah((action.row as QueueTopup).amount)} dari ${(action.row as QueueTopup).resellers?.store_name || "reseller"}? Saldo reseller langsung bertambah.`
                : `Tolak top up ${rupiah((action.row as QueueTopup).amount)} dari ${(action.row as QueueTopup).resellers?.store_name || "reseller"}? Tulis alasan untuk reseller.`
              : action.kind.startsWith("kekurangan")
                ? action.kind === "kekurangan-approve"
                  ? `Konfirmasi transfer ${rupiah((action.row as QueueOrderPayment).amount)} untuk pesanan ${(action.row as QueueOrderPayment).orders?.order_number || ""}? Pesanan langsung diproses.`
                  : `Pesanan ${(action.row as QueueOrderPayment).orders?.order_number || ""} akan dibatalkan, saldo dan stok dikembalikan. Tulis alasan untuk reseller.`
                : action.kind === "penarikan-approve"
                  ? `Sudah transfer ${rupiah((action.row as QueueWithdrawal).transfer_amount)} ke ${(action.row as QueueWithdrawal).bank_name} ${(action.row as QueueWithdrawal).bank_number || "—"} a.n. ${(action.row as QueueWithdrawal).bank_holder}? Tindakan ini tidak bisa dibatalkan.`
                  : `Tolak penarikan ${rupiah((action.row as QueueWithdrawal).amount)} dari ${(action.row as QueueWithdrawal).resellers?.store_name || "reseller"}? Saldo yang ditahan kembali ke saldo reseller.`
          }
          tone={action.kind.endsWith("approve") ? "primary" : "danger"}
          confirmLabel={action.kind.endsWith("approve") ? "Ya, lanjutkan" : "Tolak"}
          requireReason={action.kind.endsWith("reject")}
          busy={busy}
          onClose={() => setAction(null)}
          onConfirm={async (reason) => {
            const approve = action.kind.endsWith("approve");
            if (action.kind.startsWith("topup")) {
              await run(
                () => opsResellerApi.reviewTopup((action.row as QueueTopup).id, approve ? "approve" : "reject", approve ? undefined : reason)
              );
            } else if (action.kind.startsWith("kekurangan")) {
              await run(
                () => opsResellerApi.reviewOrderPayment((action.row as QueueOrderPayment).id, approve ? "approve" : "reject", approve ? undefined : reason)
              );
            } else {
              await run(
                () => opsResellerApi.reviewWithdrawal((action.row as QueueWithdrawal).id, approve ? "approve" : "reject", approve ? undefined : reason)
              );
            }
          }}
        />
      ) : null}
    </div>
  );
}
