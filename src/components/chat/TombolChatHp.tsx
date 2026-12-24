"use client";

import { RobotIcon } from "./shared";

/** Dikirim tombol chat HP, diterima `ChatWidget` untuk membuka panel. */
export const EVENT_BUKA_CHAT = "samaqu:buka-chat";

/**
 * Tombol chat versi HP (< md), di sebelah keranjang. Menggantikan tombol melayang yang menutupi produk.
 * Hanya tampil saat `ChatWidget` siap (body[data-chat-siap], lihat globals.css), jadi tidak ada tombol mati
 * kalau chat dinonaktifkan atau halamannya tidak memuat chat.
 */
export default function TombolChatHp() {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(EVENT_BUKA_CHAT))}
      className="tombol-chat-hp shrink-0 h-10 items-center gap-2 rounded-full pl-3 pr-4 font-ui text-[14px] font-semibold transition-transform duration-200 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"
      style={{ background: "#111", color: "#fff" }}
    >
      <RobotIcon size={20} />
      Chat
    </button>
  );
}
