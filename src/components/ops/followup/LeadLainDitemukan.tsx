import { fmtWibDate, fmtWibDateTime, type LeadDitemukan } from "@/lib/ops-followup";

/** Hasil cari yang bukan tugas di halaman ini. Sengaja tanpa tombol kirim: bisa jadi customer minta tidak dihubungi. */
export default function LeadLainDitemukan({ items, halaman }: { items: LeadDitemukan[]; halaman: LeadDitemukan["jalur"] }) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-bold text-[#5d7486]">Ditemukan, tapi bukan tugas di halaman ini</p>
      {items.map((l) => (
        <div key={l.id} className="rounded-2xl border border-[#e3ebf1] bg-white p-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-base font-black tabular-nums text-[#2a1a22]">{l.kontak}</span>
            <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${l.aktif ? "bg-[#e3f5ec] text-[#13683f]" : "bg-slate-100 text-slate-700"}`}>
              {l.status}
            </span>
          </div>
          {l.alasan ? <p className="mt-1.5 text-sm font-semibold text-slate-700">Alasan: {l.alasan}</p> : null}
          <p className="mt-1.5 text-xs font-semibold text-[#5d7486]">
            {[
              l.produk,
              l.sumber,
              l.tanggal ? `Masuk ${fmtWibDate(l.tanggal)}` : null,
              l.lastContactAt ? `Terakhir dihubungi ${fmtWibDateTime(l.lastContactAt)}` : "Belum pernah dihubungi",
              l.pic && l.pic !== "Agent" ? `PIC ${l.pic}` : null,
            ].filter(Boolean).join(" · ")}
          </p>
          {l.jalur !== halaman ? (
            <p className="mt-1.5 text-xs font-bold text-[#2f6f9e]">
              {l.jalur === "Agent" ? "Ada di AI Performance, tab Follow-up Agent" : "Ada di menu Follow-up"}
            </p>
          ) : null}
        </div>
      ))}
    </div>
  );
}
