"use client";

/**
 * Menu Promo di panel admin: satu promo = satu kartu (saklar + isi singkat), setelannya dibuka di laci samping.
 * Data dan cara simpan memakai hook yang sama dengan /admin/promo, jadi aturannya tidak pernah beda.
 * Kartu memakai nilai TERSIMPAN (`saved`), laci memakai isi form, supaya isian yang belum disimpan tidak terlihat berlaku.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ExternalLink, Gift, Loader2, Tag, Truck, X } from "lucide-react";
import ConfirmDialog from "@/components/ops/ConfirmDialog";
import PemandanganBanner from "@/components/ops/PemandanganBanner";
import { DEFAULT_JABO_CITIES, hitungPromoOngkir, tanggalWib } from "@/lib/promo/ongkir-promo";
import { PROMO_ORDER_PATH } from "@/lib/promo/free-cover-hanger";
import { SITE_URL } from "@/lib/site-config";
import { faseTeks, usePromoBot } from "../promo-bot/use-promo-bot";
import { PreviewCard } from "../promo-fch/PreviewCard";
import { ProdukCard } from "../promo-fch/ProdukCard";
import { PROMO_FORM_CSS } from "../promo-fch/primitives";
import { usePromoWebsite } from "../promo-fch/use-promo-website";
import "@/components/ops/tema-panel.css";
import "@/components/ai-performance/ai-performance.css";
import "./promo-panel.css";

type Id = "jabo" | "luar" | "web" | "bot";
type Kartu = {
  id: Id;
  nama: string;
  ikon: ReactNode;
  aktif: boolean;
  status: string;
  utama: string;
  ket: string;
  tempat: string;
  mulai: string;
  selesai: string;
  /** Porsi kuota yang sudah terpakai (persen); hanya promo website. */
  terpakai?: number;
  lain?: [string, string];
};

const rp = (n: number) => `Rp${Math.round(n).toLocaleString("id-ID")}`;
const angka = (v: string) => v.replace(/\D/g, "");
const ribuan = (v: string) => (angka(v) ? Number(angka(v)).toLocaleString("id-ID") : "");
const tgl = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const masa = (mulai: string, selesai: string) =>
  mulai && selesai ? `${tgl(mulai)} sampai ${tgl(selesai)}` : mulai ? `Mulai ${tgl(mulai)}` : selesai ? `Sampai ${tgl(selesai)}` : "Sampai dimatikan";

function Masa({ mulai, selesai, onChange }: { mulai: string; selesai: string; onChange: (mulai: string, selesai: string) => void }) {
  const [pilih, setPilih] = useState(Boolean(mulai || selesai));
  return (
    <fieldset className="pmo-grup">
      <legend>Berlaku sampai kapan?</legend>
      <div className="pmo-pil">
        <button type="button" aria-pressed={!pilih} onClick={() => { setPilih(false); onChange("", ""); }}>Sampai dimatikan</button>
        <button type="button" aria-pressed={pilih} onClick={() => setPilih(true)}>Pilih tanggal</button>
      </div>
      {pilih ? (
        <>
          <div className="pmo-dua">
            <label><span>Mulai</span><input type="date" value={mulai} onChange={(e) => onChange(e.target.value, selesai)} /></label>
            <label><span>Selesai</span><input type="date" value={selesai} min={mulai || undefined} onChange={(e) => onChange(mulai, e.target.value)} /></label>
          </div>
          <small>Tanggal mulai dan selesai ikut dihitung (jam WIB). Boleh diisi salah satu saja.</small>
        </>
      ) : null}
    </fieldset>
  );
}

/** Coba hitung dengan rumus yang dipakai checkout, form transaksi, dan bot. */
function CobaHitung({ jenis, maks, persen }: { jenis: "jabo" | "luar"; maks: number; persen: number }) {
  const [tarif, setTarif] = useState(jenis === "jabo" ? 9000 : 38000);
  const h = hitungPromoOngkir({
    tarif,
    kotaResmi: jenis === "jabo" ? "JABO" : "LUAR",
    promo: { today: "", jabo: maks > 0, jaboMax: maks, luar: maks > 0 && persen > 0, luarPercent: persen, luarMax: maks, fchBot: false, jaboCities: ["JABO"], jntDiscountPercent: 0 },
  });
  return (
    <div className="pmo-hitung">
      <label><span>Coba hitung, geser ongkir J&amp;T-nya</span><input type="range" min={8000} max={160000} step={1000} value={tarif} aria-valuetext={rp(tarif)} onChange={(e) => setTarif(Number(e.target.value))} /></label>
      <dl>
        <div><dt>Ongkir asli</dt><dd>{rp(h.original)}</dd></div>
        <div><dt>Potongan</dt><dd>{h.discount ? `-${rp(h.discount)}` : "Rp0"}</dd></div>
        <div className="total"><dt>Customer bayar</dt><dd>{h.pay ? rp(h.pay) : "Gratis"}</dd></div>
      </dl>
    </div>
  );
}

function Laci({ judul, lebar, terkunci, onTutup, children }: { judul: string; lebar?: boolean; /** Ada isian belum disimpan: klik di luar dan Esc tidak menutup. */ terkunci: boolean; onTutup: () => void; children: ReactNode }) {
  const tutup = useRef<HTMLButtonElement | null>(null);
  const aksi = useRef({ terkunci, onTutup });
  aksi.current = { terkunci, onTutup };
  useEffect(() => {
    const asal = document.activeElement as HTMLElement | null;
    const gulir = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    tutup.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !aksi.current.terkunci) aksi.current.onTutup();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = gulir;
      asal?.focus();
    };
  }, []);
  return (
    <div className="pmo-lapis" onClick={(e) => { if (e.target === e.currentTarget && !terkunci) onTutup(); }}>
      <section className={`pmo-laci${lebar ? " lebar" : ""}`} role="dialog" aria-modal="true" aria-label={judul}>
        <header><h2>{judul}</h2><button ref={tutup} type="button" aria-label="Tutup" onClick={onTutup}><X size={20} /></button></header>
        {children}
      </section>
    </div>
  );
}

export default function PromoPanelView() {
  const bot = usePromoBot();
  const web = usePromoWebsite();
  const [buka, setBuka] = useState<Id | null>(null);
  const [tab, setTab] = useState<"kuota" | "tulisan" | "produk">("kuota");
  const [tanya, setTanya] = useState<Kartu | null>(null);

  if (bot.loading || web.loading) {
    return <div className="tp aip"><div className="aip-muat"><Loader2 size={18} className="animate-spin" /> Memuat promo…</div></div>;
  }
  if (bot.missingColumn || web.missingColumn) {
    return <div className="tp aip"><p className="aip-galat" role="alert">Setelan promo gagal dimuat. Cek koneksi, lalu muat ulang halaman ini.</p></div>;
  }

  const today = tanggalWib();
  const b = bot.saved;
  const w = web.saved;
  const fase = (aktif: boolean, mulai: string, selesai: string) => faseTeks(aktif, mulai, selesai, today).text;
  const faseWeb = fase(w.active, w.startDate, w.endDate);
  const kartu: Kartu[] = [
    {
      id: "jabo", nama: "Gratis ongkir Jabodetabek", ikon: <Truck size={19} />, aktif: b.jaboActive, status: fase(b.jaboActive, b.jaboStart, b.jaboEnd),
      utama: `Maksimal ${rp(Number(b.jaboMax))}`, ket: `Ongkir sampai ${rp(Number(b.jaboMax))} jadi gratis. Lebih dari itu, customer bayar sisanya.`,
      tempat: "Form, website, bot WA", mulai: b.jaboStart, selesai: b.jaboEnd,
    },
    {
      id: "luar", nama: "Potongan ongkir luar Jabodetabek", ikon: <Truck size={19} />, aktif: b.luarActive, status: fase(b.luarActive, b.luarStart, b.luarEnd),
      utama: `Potong ${b.luarPercent}%`, ket: `Paling banyak ${rp(Number(b.luarMax))} per pesanan.`,
      tempat: "Form, website, bot WA", mulai: b.luarStart, selesai: b.luarEnd,
    },
    {
      id: "web", nama: "Free Cover Hanger website", ikon: <Gift size={19} />, aktif: w.active, status: faseWeb === "Sedang berjalan" && w.quotaLeft <= 0 ? "Bonus habis" : faseWeb,
      utama: `Sisa ${w.quotaLeft} dari ${w.quotaTotal} bonus`, ket: `Cover + Hanger gratis di pembelian pertama. ${web.productsOn} dari ${web.cards.length} produk ikut.`,
      tempat: "Halaman promo website", mulai: w.startDate, selesai: w.endDate,
      terpakai: w.quotaTotal > 0 ? ((w.quotaTotal - w.quotaLeft) / w.quotaTotal) * 100 : 0,
      lain: web.bonusStock === null ? undefined : ["Stok Cover + Hanger", `${web.bonusStock} pcs`],
    },
    {
      id: "bot", nama: "Free Cover Hanger lewat bot", ikon: <Gift size={19} />, aktif: b.fchBotActive, status: fase(b.fchBotActive, b.fchBotStart, b.fchBotEnd),
      utama: "Cover + Hanger gratis", ket: "Ditawarkan bot ke customer yang baru pertama beli.",
      tempat: "Bot WA", mulai: b.fchBotStart, selesai: b.fchBotEnd,
    },
  ];
  const jalan = kartu.filter((k) => k.status === "Sedang berjalan");
  const diam = kartu.filter((k) => k.status !== "Sedang berjalan");
  const dibuka = kartu.find((k) => k.id === buka);
  const sumber = buka === "web" ? web : bot;
  const galat = [bot.notice, web.notice].find((n) => n?.kind === "err")?.text;
  const sukses = [bot.notice, web.notice].find((n) => n?.kind === "ok")?.text;

  const mulaiAksi = () => {
    bot.reset();
    web.resetSettings();
  };
  const tutup = () => {
    if (sumber.saving) return;
    mulaiAksi();
    setBuka(null);
  };
  const simpan = async () => {
    if (await (buka === "web" ? web.saveSettings() : bot.save())) setBuka(null);
  };
  const gantiSaklar = async () => {
    if (!tanya) return;
    const aktif = !tanya.aktif;
    if (tanya.id === "web") await web.saveSettings({ ...w, active: aktif });
    else await bot.save({ ...b, [{ jabo: "jaboActive", luar: "luarActive", bot: "fchBotActive" }[tanya.id]]: aktif });
    setTanya(null);
  };

  const f = bot.form;
  const s = web.settings;
  const terpakai = Math.max(0, s.quotaTotal - s.quotaLeft);

  return (
    <section className="tp aip pmo">
      <header className="tp-banner pmo-hero">
        <PemandanganBanner jenis="promo" />
        <div className="aip-judul"><span><Tag size={19} aria-hidden="true" /></span><h1>Promo</h1></div>
        <strong aria-live="polite">{jalan.length} dari {kartu.length} promo sedang jalan</strong>
        <p>{diam.length ? `Tidak jalan: ${diam.map((k) => k.nama).join(", ")}.` : "Semua promo sedang jalan."}</p>
      </header>

      {galat && !buka ? <p className="aip-galat" role="alert">{galat}</p> : null}
      {sukses && !buka ? <p className="pmo-ok" role="status">{sukses}</p> : null}

      <div className="pmo-kisi">
        {kartu.map((k) => (
          <article key={k.id} className={`pmo-kartu${k.status === "Sedang berjalan" ? "" : " mati"}`}>
            <div className="atas">
              <span className="ikon" aria-hidden="true">{k.ikon}</span>
              <div><h2>{k.nama}</h2><small>{k.status}</small></div>
              <button type="button" className="pmo-saklar" role="switch" aria-checked={k.aktif} aria-label={k.nama} onClick={() => { mulaiAksi(); setTanya(k); }} />
            </div>
            <div className="isi"><b>{k.utama}</b><p>{k.ket}</p></div>
            {k.terpakai !== undefined ? <div className="aip-porsi" aria-hidden="true"><i style={{ width: `${k.terpakai}%` }} /></div> : null}
            <dl>
              <div><dt>Berlaku di</dt><dd>{k.tempat}</dd></div>
              <div><dt>Masa berlaku</dt><dd>{masa(k.mulai, k.selesai)}</dd></div>
              {k.lain ? <div><dt>{k.lain[0]}</dt><dd>{k.lain[1]}</dd></div> : null}
            </dl>
            <button type="button" className="pmo-tombol" onClick={() => { mulaiAksi(); setTab("kuota"); setBuka(k.id); }}>Atur promo ini</button>
          </article>
        ))}
      </div>

      {dibuka ? (
        <Laci key={dibuka.id} judul={dibuka.nama} lebar={buka === "web" && tab === "produk"} terkunci={sumber.dirty || sumber.saving} onTutup={tutup}>
          {buka === "jabo" ? (
            <>
              <label><span>Potongan paling banyak per pesanan (Rp)</span><input inputMode="numeric" value={ribuan(f.jaboMax)} onChange={(e) => bot.patch({ jaboMax: angka(e.target.value) })} /></label>
              <Masa mulai={f.jaboStart} selesai={f.jaboEnd} onChange={(jaboStart, jaboEnd) => bot.patch({ jaboStart, jaboEnd })} />
              <CobaHitung jenis="jabo" maks={Number(f.jaboMax)} persen={100} />
              <details>
                <summary>Lanjutan: daftar kota Jabodetabek</summary>
                <label><span>Satu kota atau kabupaten per baris</span><textarea rows={8} value={f.citiesText} onChange={(e) => bot.patch({ citiesText: e.target.value })} /></label>
                <small>Tulis persis seperti nama di data J&amp;T, misalnya KAB. BOGOR.</small>
                <button type="button" className="pmo-tombol" onClick={() => bot.patch({ citiesText: DEFAULT_JABO_CITIES.join("\n") })}>Kembalikan daftar bawaan</button>
              </details>
            </>
          ) : null}

          {buka === "luar" ? (
            <>
              <div className="pmo-dua">
                <label><span>Potongan (%)</span><input inputMode="numeric" value={f.luarPercent} onChange={(e) => bot.patch({ luarPercent: angka(e.target.value) })} /></label>
                <label><span>Paling banyak (Rp)</span><input inputMode="numeric" value={ribuan(f.luarMax)} onChange={(e) => bot.patch({ luarMax: angka(e.target.value) })} /></label>
              </div>
              <Masa mulai={f.luarStart} selesai={f.luarEnd} onChange={(luarStart, luarEnd) => bot.patch({ luarStart, luarEnd })} />
              <CobaHitung jenis="luar" maks={Number(f.luarMax)} persen={Number(f.luarPercent)} />
              <details>
                <summary>Lanjutan: diskon akun J&amp;T</summary>
                <label><span>Diskon akun VIP J&amp;T (%)</span><input inputMode="numeric" value={f.jntDiscountPercent} onChange={(e) => bot.patch({ jntDiscountPercent: angka(e.target.value) })} /></label>
                <small>Hanya untuk Laporan: memisahkan potongan yang ditanggung J&amp;T dan SAMAQU. Ongkir customer tidak berubah.</small>
              </details>
            </>
          ) : null}

          {buka === "bot" ? <Masa mulai={f.fchBotStart} selesai={f.fchBotEnd} onChange={(fchBotStart, fchBotEnd) => bot.patch({ fchBotStart, fchBotEnd })} /> : null}

          {buka === "web" ? (
            <>
              <div className="pmo-pil" role="group" aria-label="Bagian setelan">
                {([["kuota", "Kuota"], ["tulisan", "Tulisan"], ["produk", "Produk"]] as const).map(([key, teks]) => (
                  <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}>{teks}</button>
                ))}
              </div>
              {tab === "kuota" ? (
                <>
                  <label><span>Total bonus (pcs)</span><input inputMode="numeric" value={s.quotaTotal || ""} onChange={(e) => web.patchQuotaTotal(Number(angka(e.target.value)))} /></label>
                  <small>Sudah terpakai {terpakai}, sisa {s.quotaLeft}. Sisanya berkurang otomatis tiap ada pesanan yang dapat bonus.</small>
                  <Masa mulai={s.startDate} selesai={s.endDate} onChange={(startDate, endDate) => web.patch({ startDate, endDate })} />
                </>
              ) : null}
              {tab === "tulisan" ? (
                <>
                  <label><span>Label kecil</span><input value={s.eyebrow} placeholder="Pembelian Pertama" onChange={(e) => web.patch({ eyebrow: e.target.value })} /></label>
                  <label><span>Judul besar</span><input value={s.title} placeholder="Free Cover Hanger" onChange={(e) => web.patch({ title: e.target.value })} /></label>
                  <label><span>Penjelasan ({s.description.length}/240)</span><textarea rows={3} value={s.description} onChange={(e) => web.patch({ description: e.target.value })} /></label>
                  <label><span>Kalimat di bawah sisa bonus</span><input value={s.quotaNote} onChange={(e) => web.patch({ quotaNote: e.target.value })} /></label>
                  <small>Yang dikosongkan memakai tulisan bawaan website.</small>
                  <div className="pf-form">
                    <style>{PROMO_FORM_CSS}</style>
                    <PreviewCard active={s.active} eyebrow={s.eyebrow} title={s.title} description={s.description} quotaTotal={s.quotaTotal} quotaLeft={s.quotaLeft} quotaNote={s.quotaNote} startDate={s.startDate} endDate={s.endDate} />
                  </div>
                </>
              ) : null}
              {tab === "produk" ? (
                <div className="pf-form">
                  <style>{PROMO_FORM_CSS}</style>
                  <ProdukCard products={web.cards} savingId={web.savingId} notice={web.productNotice} onToggle={web.toggleProduct} onBulk={web.bulkToggle} variants={web.variantsByProduct} savingVariantId={web.savingVariantId} onToggleVariant={web.toggleVariant} />
                </div>
              ) : null}
              <a className="pmo-tautan" href={`${SITE_URL}${PROMO_ORDER_PATH}`} target="_blank" rel="noopener noreferrer">Lihat halaman promo <ExternalLink size={15} /></a>
            </>
          ) : null}

          {galat ? <p className="aip-galat" role="alert">{galat}</p> : null}
          {buka === "web" && tab === "produk" && !web.dirty ? (
            <footer><small>Perubahan produk langsung tersimpan.</small><button type="button" className="pmo-tombol utama" onClick={tutup}>Selesai</button></footer>
          ) : (
            <footer>
              <button type="button" className="pmo-tombol" disabled={sumber.saving} onClick={tutup}>Batal</button>
              <button type="button" className="pmo-tombol utama" disabled={!sumber.dirty || sumber.saving} onClick={() => void simpan()}>{sumber.saving ? "Menyimpan…" : "Simpan"}</button>
            </footer>
          )}
        </Laci>
      ) : null}

      <ConfirmDialog
        open={tanya !== null}
        title={tanya?.aktif ? "Matikan promo ini?" : "Nyalakan promo ini?"}
        message={tanya ? `${tanya.nama} akan ${tanya.aktif ? "berhenti" : tanya.status === "Mati" && (tanya.mulai || tanya.selesai) ? `berlaku sesuai tanggalnya (${masa(tanya.mulai, tanya.selesai)})` : "langsung berlaku"} di: ${tanya.tempat}. Pesanan yang sudah masuk tidak berubah.` : ""}
        confirmLabel={tanya?.aktif ? "Ya, matikan" : "Ya, nyalakan"}
        tone={tanya?.aktif ? "danger" : "default"}
        busy={bot.saving || web.saving}
        zIndex={150}
        onConfirm={() => void gantiSaklar()}
        onCancel={() => { if (!bot.saving && !web.saving) setTanya(null); }}
      />
    </section>
  );
}
