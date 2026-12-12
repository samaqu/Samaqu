"use client";

import { phone, time } from "./draft-format";
import type { NominalBedaCase } from "@/lib/nominal-beda";

/**
 * Eskalasi bot "nominal transfer beda dengan total pesanan" yang belum selesai.
 * Bot tidak mencatat closing untuk kasus ini (tidak ada draft), jadi ditampilkan di sini supaya tidak nyangkut
 * diam-diam. Dijawab/ditangani di Chat Academy; kartu hilang sendiri setelah eskalasinya selesai.
 * Tidak tampil sama sekali kalau tidak ada kasus.
 */
export default function NominalBedaList({ cases }: { cases: NominalBedaCase[] }) {
  if (!cases.length) return null;
  return (
    <div className="overflow-hidden rounded-2xl border bg-white shadow-[0_1px_3px_rgba(20,20,20,0.04)]" style={{ borderColor: "#E8D4A4" }}>
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3" style={{ borderColor: "#E8D4A4", background: "#FBF6EA" }}>
        <p className="text-[13px] font-black" style={{ color: "#6B4D12" }}>Nominal transfer beda</p>
        <p className="text-[10px] font-semibold" style={{ color: "#8A5A12" }}>{cases.length} perlu dicek</p>
      </div>
      <div className="grid gap-2 p-2 sm:grid-cols-2 xl:grid-cols-3">
        {cases.map((item) => (
          <div key={item.id} className="rounded-[15px] border p-3" style={{ borderColor: "#E7E6E1", background: "#fff" }}>
            <div className="flex items-start justify-between gap-2">
              <p className="min-w-0 truncate text-[13px] font-black" style={{ color: "#141414" }}>
                {item.sender_name || phone(item.sender)}
              </p>
              <span className="shrink-0 rounded-full px-2 py-0.5 text-[9px] font-bold" style={{ background: "#FBEFD9", color: "#8A5A12" }}>
                {item.status === "claimed" ? "Ditangani" : "Baru"}
              </span>
            </div>
            {item.sender_name ? (
              <p className="mt-0.5 text-[10px] tabular-nums" style={{ color: "#8A8880" }}>{phone(item.sender)}</p>
            ) : null}
            <p className="mt-2 line-clamp-3 text-[11px] leading-relaxed" style={{ color: "#6B6A64" }}>
              {item.summary || item.reason || "Nominal bukti transfer berbeda dengan total pesanan."}
            </p>
            <p className="mt-2 text-[10px]" style={{ color: "#8A8880" }}>{time(item.created_at)}</p>
          </div>
        ))}
      </div>
      <p className="border-t px-4 py-2.5 text-[11px] leading-relaxed" style={{ borderColor: "#E7E6E1", color: "#6B6A64" }}>
        Cek mutasi dan bukti transfernya, lalu tangani di Chat Academy. Kalau pembayarannya benar, buat transaksinya manual.
      </p>
    </div>
  );
}
