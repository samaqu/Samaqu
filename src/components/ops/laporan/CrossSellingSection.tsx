"use client";

import { useQuery } from "@tanstack/react-query";
import { Loader2, ShoppingBag } from "lucide-react";
import { bagiPersen, type CrossSellingBaris, type CrossSellingBagian } from "@/lib/promo-fch-report";
import { fetchPromoFch, type PromoFchData } from "@/components/ops/laporan/PromoFchSection";

/**
 * "Cross-selling" — Laporan Office (di bawah Rincian Biaya Free Gift).
 *
 * Cover & Hanger dan Kabak yang DIBELI customer, dipisah menurut PENJUAL: PIC lead yang tersambung ke pesanan
 * (mis. Agent, Lea), Website, atau "Belum ada PIC" kalau pesanan belum tersambung ke lead. Dengan begitu pemilik bisa
 * mengecek berapa yang terjual lewat Agent dan berapa lewat tiap admin.
 * Angka dari `/api/ops/promo-fch` (pesanan sah, satu bulan WIB); uangnya sudah ikut Total Omset. Hanya membaca.
 */

const WARNA = ["bg-zinc-900", "bg-zinc-600", "bg-zinc-400", "bg-zinc-300", "bg-zinc-200"];
const TANPA_PIC = "Belum ada PIC";
const WEBSITE = "Website";

const nfmt = (value: number | null | undefined) =>
  (Number(value) || 0).toLocaleString("id-ID", { maximumFractionDigits: 0 });
const rp = (value: number | null | undefined) => `Rp ${nfmt(value)}`;

const totalRp = (b: CrossSellingBagian) => b.cover.omzet + b.kabak.omzet;

/** PIC dulu (terbesar di atas), lalu Website, lalu "Belum ada PIC" paling bawah. */
function urutkan(rows: CrossSellingBaris[]): CrossSellingBaris[] {
  const bobot = (nama: string) => (nama === TANPA_PIC ? 2 : nama === WEBSITE ? 1 : 0);
  return [...rows].sort((a, b) => bobot(a.nama) - bobot(b.nama) || totalRp(b) - totalRp(a) || a.nama.localeCompare(b.nama, "id"));
}

function Sel({ unit, omzet }: { unit: number; omzet: number }) {
  if (unit <= 0) return <span className="text-zinc-300">-</span>;
  return (
    <span className="block">
      <span className="block font-black text-zinc-900">{rp(omzet)}</span>
      <span className="block text-[11px] font-semibold text-zinc-500">{nfmt(unit)} unit</span>
    </span>
  );
}

export default function CrossSellingSection({ month }: { month: string }) {
  const { data, isLoading, isError, error, isFetching } = useQuery<PromoFchData>({
    queryKey: ["ops-promo-fch", month],
    queryFn: () => fetchPromoFch(month),
    staleTime: 30_000,
  });

  const rows = data?.crossSelling ? urutkan(data.crossSelling) : null;
  const jumlah: CrossSellingBagian | null = rows
    ? rows.reduce<CrossSellingBagian>(
        (acc, row) => ({
          cover: { unit: acc.cover.unit + row.cover.unit, omzet: acc.cover.omzet + row.cover.omzet },
          kabak: { unit: acc.kabak.unit + row.kabak.unit, omzet: acc.kabak.omzet + row.kabak.omzet },
        }),
        { cover: { unit: 0, omzet: 0 }, kabak: { unit: 0, omzet: 0 } },
      )
    : null;
  const total = jumlah ? totalRp(jumlah) : 0;
  const persen = rows ? bagiPersen(rows.map(totalRp)) : [];
  const adaTanpaPic = Boolean(rows?.some((row) => row.nama === TANPA_PIC));

  return (
    <section data-testid="cross-selling-card" className="lpr-rise rounded-3xl border border-[#E4E4E7] bg-[#EFEFF1] p-5 shadow-sm md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-white text-zinc-900 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <ShoppingBag size={18} strokeWidth={1.9} />
          </span>
          <div>
            <h2 className="text-sm font-black tracking-tight text-zinc-900">Cross-selling</h2>
            <p className="mt-0.5 text-xs font-medium text-zinc-500">
              Cover &amp; Hanger dan Kabak yang dibeli customer, dipisah menurut PIC yang menjualnya. Uangnya sudah ikut Total Omset.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-[#F9FAFB] px-3 py-1.5 text-[11px] font-bold text-zinc-600">{data?.period.label || month}</span>
          {isFetching ? <Loader2 size={14} className="animate-spin text-zinc-400" /> : null}
        </div>
      </div>

      {isLoading ? (
        <p className="mt-4 text-xs font-semibold text-zinc-500">Memuat cross-selling…</p>
      ) : isError || !data ? (
        <p className="mt-4 text-xs font-semibold text-rose-700">
          {error instanceof Error ? error.message : "Gagal memuat cross-selling."}
        </p>
      ) : !rows || !jumlah ? (
        <p className="mt-4 text-xs font-semibold text-zinc-500">Data cross-selling belum tersedia. Muat ulang halaman.</p>
      ) : rows.length === 0 ? (
        <p className="mt-4 text-xs font-semibold text-zinc-500">Belum ada cross-selling di {data.period.label}.</p>
      ) : (
        <div className="mt-4 rounded-2xl bg-white p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-5">
          <p className="text-[13px] font-black text-zinc-900">Siapa yang menjual?</p>
          <p className="mt-0.5 text-[12px] font-semibold text-zinc-500">
            Total cross-selling: <span className="font-black tabular-nums text-zinc-900">{rp(total)}</span>
          </p>

          {total > 0 ? (
            <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-zinc-100" role="img" aria-label="Porsi penjualan cross-selling">
              {rows.map((row, i) => (
                <div key={row.nama} className={WARNA[Math.min(i, WARNA.length - 1)]} style={{ width: `${persen[i]}%` }} />
              ))}
            </div>
          ) : null}

          <ul className="mt-3 space-y-2">
            {rows.map((row, i) => (
              <li key={row.nama} data-testid={`cross-selling-${row.nama}`} className="flex items-center gap-2 text-[13px]">
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${WARNA[Math.min(i, WARNA.length - 1)]}`} aria-hidden="true" />
                <span className="min-w-0 flex-1 font-bold text-zinc-800">{row.nama}</span>
                <span className="font-black tabular-nums text-zinc-900">{rp(totalRp(row))}</span>
                <span className="w-10 text-right text-[12px] font-bold tabular-nums text-zinc-500">{persen[i]}%</span>
              </li>
            ))}
          </ul>

          <div className="mt-4 overflow-x-auto rounded-xl border border-zinc-100">
            <table className="w-full min-w-[420px] text-left text-[12px]">
              <thead className="bg-zinc-50 text-[11px] font-bold text-zinc-500">
                <tr>
                  <th className="px-3 py-2 font-bold" />
                  <th className="px-3 py-2 text-right font-bold">Cover &amp; Hanger</th>
                  <th className="px-3 py-2 text-right font-bold">Kabak</th>
                  <th className="px-3 py-2 text-right font-bold">Total</th>
                </tr>
              </thead>
              <tbody className="tabular-nums text-zinc-700">
                {rows.map((row) => (
                  <tr key={row.nama} className="border-t border-zinc-100 align-top">
                    <td className="px-3 py-2 font-bold text-zinc-800">{row.nama}</td>
                    <td className="px-3 py-2 text-right"><Sel {...row.cover} /></td>
                    <td className="px-3 py-2 text-right"><Sel {...row.kabak} /></td>
                    <td className="px-3 py-2 text-right font-black text-zinc-900">{rp(totalRp(row))}</td>
                  </tr>
                ))}
                <tr className="border-t border-zinc-100 bg-zinc-50/70 align-top">
                  <td className="px-3 py-2 font-black text-zinc-900">Total</td>
                  <td className="px-3 py-2 text-right"><Sel {...jumlah.cover} /></td>
                  <td className="px-3 py-2 text-right"><Sel {...jumlah.kabak} /></td>
                  <td className="px-3 py-2 text-right font-black text-zinc-900">{rp(total)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[11px] font-semibold leading-relaxed text-zinc-500">
            PIC diambil dari lead yang tersambung ke pesanan.
            {adaTanpaPic ? ` "${TANPA_PIC}" = pesanan yang belum tersambung ke lead.` : ""} Cover &amp; Hanger yang digratiskan tidak
            dihitung di sini (ada di Rincian Biaya Free Gift di atas).
          </p>
        </div>
      )}
    </section>
  );
}
