"use client";

/**
 * Penanda kemajuan kerja hari ini untuk admin yang sedang login: "12 dari 24 selesai".
 * `selesai` = lead berbeda yang hasilnya sudah dicatat akun ini hari ini; `sisa` = lead yang masih jatuh tempo hari ini.
 * Target = selesai + sisa (lead yang selesai pindah jadwal, jadi tidak lagi terhitung di `sisa`). Hanya tampilan, tanpa data baru.
 */
export default function ProgressHariIni({ selesai, sisa, className = "" }: { selesai: number; sisa: number; className?: string }) {
  const target = selesai + sisa;
  if (target <= 0) return null;
  const persen = Math.min(100, Math.round((selesai / target) * 100));
  const beres = sisa === 0;
  return (
    <div className={className} role="group" aria-label="Kemajuan follow-up hari ini">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-black text-white">
          {beres ? "Semua lead hari ini beres ✓" : `Hari ini: ${selesai} dari ${target} selesai`}
        </p>
        <span className="text-xs font-bold text-white/70">{persen}%</span>
      </div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/15" aria-hidden>
        <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${persen}%`, background: beres ? "#7be0a8" : "#a8f0cb" }} />
      </div>
    </div>
  );
}
