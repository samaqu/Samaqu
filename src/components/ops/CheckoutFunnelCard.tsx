"use client";

import { useQuery } from "@tanstack/react-query";
import { base44 } from "@/lib/ops-api";

/**
 * Corong Checkout: berapa sesi yang sampai di tiap langkah checkout (/ops/trafik).
 * Sumber: `checkout_events` lewat `/api/ops/checkout-funnel`. Satu batang = satu langkah,
 * panjangnya dibanding sesi yang membuka checkout.
 */
const LABEL: Record<string, string> = {
  lihat_checkout: "Membuka checkout",
  kontak_terisi: "Mengisi nama & WhatsApp",
  wilayah_dipilih: "Memilih wilayah / alamat",
  ongkir_tampil: "Ongkir muncul",
  ongkir_dipilih: "Memilih pengiriman",
  bayar_dipilih: "Memilih pembayaran",
  klik_buat_pesanan: "Menekan Buat Pesanan",
  pesanan_jadi: "Pesanan jadi",
};

const nfmt = (value: number) => new Intl.NumberFormat("id-ID").format(value);

export default function CheckoutFunnelCard({ days }: { days: number }) {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["ops-checkout-funnel", days],
    queryFn: () => base44.entities.Analytics.checkoutFunnel(days),
    staleTime: 5 * 60_000,
  });

  const langkah = data?.langkah ?? [];
  const awal = langkah[0]?.sesi ?? 0;

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex items-baseline justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Corong Checkout</h2>
          <p className="text-[11px] text-slate-500">{days} hari terakhir · dihitung per sesi (per tab browser)</p>
        </div>
        {data ? (
          <span className="text-[11px] font-semibold text-slate-400">
            tamu {nfmt(data.tamu.ya)} · login {nfmt(data.tamu.tidak)}
          </span>
        ) : null}
      </div>

      {isLoading ? (
        <div className="mt-4 h-40 animate-pulse rounded-lg bg-slate-100" />
      ) : isError ? (
        <p className="mt-4 text-xs font-semibold text-amber-700">
          {error instanceof Error ? error.message : "Corong belum bisa dimuat."}
        </p>
      ) : awal === 0 ? (
        <p className="mt-4 text-xs text-slate-500">
          Belum ada data. Angka muncul setelah ada pengunjung yang membuka checkout.
        </p>
      ) : (
        <>
          <ul className="mt-4 space-y-2.5">
            {langkah.map((row, index) => {
              const persen = awal > 0 ? Math.round((row.sesi / awal) * 100) : 0;
              const sebelumnya = index > 0 ? langkah[index - 1].sesi : null;
              const hilang = sebelumnya !== null && sebelumnya > row.sesi ? sebelumnya - row.sesi : 0;
              return (
                <li key={row.kejadian}>
                  <div className="flex items-baseline justify-between gap-3 text-xs">
                    <span className="font-semibold text-slate-700">{LABEL[row.kejadian] ?? row.kejadian}</span>
                    <span className="tabular-nums text-slate-500">
                      <b className="text-slate-900">{nfmt(row.sesi)}</b> · {persen}%
                      {hilang > 0 ? <span className="ml-2 text-red-600">−{nfmt(hilang)}</span> : null}
                    </span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-slate-900/80" style={{ width: `${Math.max(persen, row.sesi > 0 ? 2 : 0)}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="mt-4 grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Cover & Hanger</p>
              <p className="mt-1 text-xs text-slate-700">
                dihidupkan <b>{nfmt(data!.cover.on)}</b> sesi · dimatikan <b>{nfmt(data!.cover.off)}</b> sesi
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">klik "Sudah punya akun? Masuk": {nfmt(data!.loginKlik)} sesi</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Gagal membuat pesanan</p>
              {data!.gagal.length === 0 ? (
                <p className="mt-1 text-xs text-slate-500">Tidak ada.</p>
              ) : (
                <ul className="mt-1 space-y-0.5 text-xs text-slate-700">
                  {data!.gagal.map((row) => (
                    <li key={row.alasan} className="flex justify-between gap-3">
                      <span className="truncate">{row.alasan}</span>
                      <b className="tabular-nums">{nfmt(row.jumlah)}</b>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
