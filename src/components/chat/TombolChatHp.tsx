"use client";

import type { CSSProperties, ReactNode } from "react";

/** Dikirim tombol chat HP, diterima `ChatWidget` untuk membuka panel. */
export const EVENT_BUKA_CHAT = "samaqu:buka-chat";
/** Membuka panel pilihan Tanya AI / WhatsApp Admin di `MobileBottomNav`. */
export const EVENT_BUKA_TANYA = "samaqu:buka-tanya";

/**
 * Pembuka chat AI versi HP (< md): di kolom pencarian katalog, di samping "Pilih Ukuran", dan di menu garis tiga.
 * Menggantikan tombol melayang yang menutupi produk. Hanya tampil saat `ChatWidget` siap (body[data-chat-siap],
 * lihat globals.css), jadi tidak ada tombol mati kalau chat dinonaktifkan atau halamannya tidak memuat chat.
 */
export default function TombolChatHp({ className = "", style, onBuka, children }: { className?: string; style?: CSSProperties; onBuka?: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={() => {
        if (!onBuka) { window.dispatchEvent(new Event(EVENT_BUKA_CHAT)); return; }
        // Dari menu: tunggu panel menu selesai menutup dulu.
        onBuka();
        setTimeout(() => window.dispatchEvent(new Event(EVENT_BUKA_CHAT)), 350);
      }}
      className={`tombol-chat-hp items-center font-ui focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black ${className}`}
      style={style}
    >
      {children}
    </button>
  );
}
