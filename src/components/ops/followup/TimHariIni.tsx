"use client";

import type { ProgresAdmin } from "@/lib/followup-tim";

/** Baris kecil untuk penanggung jawab: berapa lead yang sudah diselesaikan tiap admin hari ini. Hanya tampil kalau server mengirimnya. */
export default function TimHariIni({ tim, className = "" }: { tim?: ProgresAdmin[]; className?: string }) {
  if (!tim || tim.length === 0) return null;
  return (
    <p className={`text-xs font-semibold text-white/75 ${className}`}>
      <span className="font-black text-white">Tim hari ini:</span>{" "}
      {tim.map((t, i) => (
        <span key={t.nama}>
          {i > 0 ? " · " : ""}
          {t.nama} <b className="text-white">{t.selesai}</b> selesai
        </span>
      ))}
    </p>
  );
}
