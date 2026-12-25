"use client";

import { useEffect, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import "@/components/ops/tema-panel.css";
import "./reseller-admin.css";

/** Modal dasar untuk halaman admin reseller (di dalam halaman, bukan alert browser). */
export function Modal({
  title,
  onClose,
  children,
  width = 480,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  width?: number;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose]);

  return (
    <div className="tp rsa-jendela">
      <div className="tirai" onClick={onClose} />
      <div
        className="kotak"
        style={{ width }}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="kepala">
          <h3>{title}</h3>
          <button type="button" onClick={onClose} aria-label="Tutup">
            <X size={20} />
          </button>
        </div>
        <div className="isi">{children}</div>
      </div>
    </div>
  );
}

/**
 * Konfirmasi aksi uang: deskripsi wajib menyebut nama reseller + jumlah
 * (diberikan pemanggil). `reason` = tolak wajib alasan.
 */
export function ConfirmActionModal({
  title,
  description,
  confirmLabel,
  tone = "primary",
  busy,
  requireReason,
  reasonLabel = "Alasan",
  reasonPlaceholder = "Tulis alasan untuk reseller…",
  onConfirm,
  onClose,
}: {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  tone?: "primary" | "danger";
  busy?: boolean;
  requireReason?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const disabled = Boolean(busy) || Boolean(requireReason && !reason.trim());

  return (
    <Modal title={title} onClose={onClose}>
      <div className="text-sm text-slate-700 leading-relaxed">{description}</div>
      {requireReason ? (
        <div className="mt-4">
          <label className="rsa-label">
            {reasonLabel} <span className="text-red-500">*</span>
          </label>
          <textarea
            className="rsa-isian penuh"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={reasonPlaceholder}
            autoFocus
          />
        </div>
      ) : null}
      <div className="flex justify-end gap-2 mt-5">
        <button
          type="button"
          onClick={onClose}
          className="rsa-tombol"
        >
          Batal
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onConfirm(reason.trim())}
          className={`rsa-tombol ${tone === "danger" ? "merah" : "utama"}`}
        >
          {busy ? "Memproses…" : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

/** Notifikasi kecil di pojok bawah (dipakai tab Produk & Harga). */
export function AdminToast({
  message,
  tone,
  onClose,
}: {
  message: string;
  tone: "ok" | "err";
  onClose: () => void;
}) {
  useEffect(() => {
    const timer = window.setTimeout(onClose, 3500);
    return () => window.clearTimeout(timer);
  }, [onClose]);

  return (
    <div
      className={`fixed bottom-5 right-5 z-[400] px-4 py-3 rounded-xl shadow-xl text-sm font-bold text-white ${
        tone === "ok" ? "bg-emerald-600" : "bg-red-600"
      }`}
    >
      {message}
    </div>
  );
}
