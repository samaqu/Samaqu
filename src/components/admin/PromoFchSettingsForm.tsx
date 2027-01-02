"use client";

/**
 * Pengaturan promo "Free Cover Hanger" — isi halaman /admin/promo. Panel admin memakai `PromoPanelView`; data dan cara simpannya sama (`use-promo-website.ts`).
 *
 * Dipecah jadi komponen kecil di folder `promo-fch/` supaya gampang ditambah bagian baru.
 *
 * LOGIC TIDAK BERUBAH:
 *  - Pengaturan disimpan lewat `saveSettings()` ke `store_settings` (baris id = 1, kolom promo_fch_*).
 *  - Produk promo dibaca dari `products` dan ditulis ke `products.promo_fch_enabled`.
 *  - Sakelar produk ini SENGAJA terpisah dari `open_order_enabled`.
 *
 * Perubahan perilaku yang disengaja (sesuai permintaan):
 *  - Ubah "Total kuota" TIDAK me-reset sisa. Sisa baru = total baru − terpakai.
 *  - "Sisa bonus" tidak bisa diketik lagi; kuota berkurang otomatis di server.
 */

import { useState } from "react";
import { AlertTriangle, Check, ExternalLink, Loader2, Tag } from "lucide-react";
import { PROMO_ORDER_PATH } from "@/lib/promo/free-cover-hanger";
import { SITE_URL } from "@/lib/site-config";
import { StatusCard } from "./promo-fch/StatusCard";
import { TeksCard } from "./promo-fch/TeksCard";
import { KuotaCard } from "./promo-fch/KuotaCard";
import { PeriodeCard } from "./promo-fch/PeriodeCard";
import { PreviewCard } from "./promo-fch/PreviewCard";
import { RingkasanCard } from "./promo-fch/RingkasanCard";
import { ProdukCard } from "./promo-fch/ProdukCard";
import { usePromoWebsite } from "./promo-fch/use-promo-website";
import { SaveBar } from "./promo-fch/SaveBar";
import { PROMO_FORM_CSS, TEXT, TEXT_MUTED } from "./promo-fch/primitives";

export default function PromoFchSettingsForm() {
  const {
    loading, missingColumn, saving, dirty, notice, settings, patch, patchQuotaTotal, saveSettings, resetSettings,
    cards, productsOn, bonusStock, productNotice, savingId, toggleProduct, bulkToggle, variantsByProduct, savingVariantId, toggleVariant,
  } = usePromoWebsite();
  /** false = pengaturan read-only; tombol "Edit pengaturan" membukanya, simpan/batal menguncinya lagi. */
  const [editing, setEditing] = useState(false);

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-16 text-[13px]" style={{ color: TEXT_MUTED }}>
        <Loader2 size={16} className="animate-spin" /> Memuat pengaturan promo…
      </div>
    );
  }

  const bonusExhausted = settings.quotaLeft <= 0;
  const status = !settings.active ? "Nonaktif" : bonusExhausted ? "Bonus habis" : "Sedang berjalan";
  const statusTone = !settings.active
    ? { bg: "#F1F1F1", bd: "#DDDDDD", fg: "#6b6b6b" }
    : bonusExhausted
      ? { bg: "#FEF6E7", bd: "#F5DDA8", fg: "#8a4b08" }
      : { bg: "#EAF7F0", bd: "#BFE6D2", fg: "#1F6F45" };

  return (
    <div className="pf-form flex flex-col gap-5 pb-4">
      {/* Gaya isian & kartu halaman promo. Di-scope `.pf-form` supaya reset border dari
          preflight Tailwind tidak ikut — CSS global tidak diubah. */}
      <style>{PROMO_FORM_CSS}</style>
      {/* ── Header halaman ── */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="flex items-center gap-2 text-[22px] font-bold" style={{ color: TEXT }}>
              <Tag size={20} strokeWidth={2.2} /> Promo Free Cover Hanger
            </h1>
            <span
              className="rounded-full px-2.5 py-1 text-[11px] font-semibold"
              style={{ background: statusTone.bg, border: `1px solid ${statusTone.bd}`, color: statusTone.fg }}
            >
              {status}
            </span>
          </div>
          <p className="mt-1.5 max-w-2xl text-[12.5px] leading-relaxed" style={{ color: TEXT_MUTED }}>
            Bonus Cover Hanger gratis untuk pembelian pertama. Atur teks, kuota, periode, dan produk yang ikut promo.
          </p>
        </div>
        <a
          /*
           * URL ABSOLUT ke domain website (bukan path relatif).
           * Panel admin juga dibuka lewat subdomain `admin.samaqu.id`, dan di sana
           * middleware me-rewrite setiap path ke `/panel-admin/...` — sehingga path relatif
           * `/promo/free-cover-hanger/pesan` jadi 404. Halaman promo hanya ada di domain
           * website, jadi selalu arahkan ke SITE_URL.
           */
          href={`${SITE_URL}${PROMO_ORDER_PATH}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12px] font-semibold"
          style={{ border: "1px solid var(--bd)", color: TEXT, background: "var(--card)" }}
        >
          Lihat halaman promo <ExternalLink size={13} />
        </a>
      </header>

      {notice ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-[12.5px]"
          style={
            notice.kind === "ok"
              ? { background: "#EAF7F0", border: "1px solid #BFE6D2", color: "#1F6F45" }
              : { background: "#FDECEC", border: "1px solid #F5C2C2", color: "#B42318" }
          }
        >
          {notice.kind === "ok" ? (
            <Check size={15} className="mt-0.5 shrink-0" />
          ) : (
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      ) : null}

      {missingColumn ? (
        <div
          className="flex items-start gap-2 rounded-xl p-4 text-[12.5px]"
          style={{ background: "#FEF6E7", border: "1px solid #F5DDA8", color: "#8a4b08" }}
        >
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>
            Kolom <code>promo_fch_*</code> belum ada di database. Jalankan{" "}
            <code>supabase/migrations/20261031_promo_free_cover_hanger.sql</code> dan{" "}
            <code>20261101_promo_fch_quota_logic.sql</code> dulu — sebelum itu penyimpanan akan gagal.
          </span>
        </div>
      ) : null}

      {/* ── Layout 2 kolom: form di kiri, preview sticky di kanan ── */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
        <div className="flex min-w-0 flex-col gap-5">
          {/* Terkunci (hanya baca) sampai "Edit pengaturan" ditekan. Sakelar produk di bawah
              tersimpan per klik, jadi sengaja di luar fieldset ini. */}
          <fieldset disabled={!editing} className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0">
            <StatusCard
              active={settings.active}
              onChange={(active) => patch({ active })}
              bonusExhausted={bonusExhausted}
            />
            <TeksCard
              eyebrow={settings.eyebrow}
              title={settings.title}
              description={settings.description}
              onChange={patch}
            />
            <KuotaCard
              quotaTotal={settings.quotaTotal}
              quotaLeft={settings.quotaLeft}
              quotaNote={settings.quotaNote}
              onChange={(next) => {
                if (next.quotaTotal !== undefined) patchQuotaTotal(next.quotaTotal);
                if (next.quotaNote !== undefined) patch({ quotaNote: next.quotaNote });
              }}
            />
            <PeriodeCard startDate={settings.startDate} endDate={settings.endDate} onChange={patch} />
          </fieldset>
          <ProdukCard
            products={cards}
            savingId={savingId}
            notice={productNotice}
            onToggle={toggleProduct}
            onBulk={bulkToggle}
            variants={variantsByProduct}
            savingVariantId={savingVariantId}
            onToggleVariant={toggleVariant}
          />
          <SaveBar
            dirty={dirty}
            saving={saving}
            locked={!editing}
            onEdit={() => setEditing(true)}
            onReset={() => {
              resetSettings();
              setEditing(false);
            }}
            onSave={async () => {
              if (await saveSettings()) setEditing(false);
            }}
          />
        </div>

        <div className="flex flex-col gap-5 lg:sticky lg:top-4">
          <PreviewCard
            active={settings.active}
            eyebrow={settings.eyebrow}
            title={settings.title}
            description={settings.description}
            quotaTotal={settings.quotaTotal}
            quotaLeft={settings.quotaLeft}
            quotaNote={settings.quotaNote}
            startDate={settings.startDate}
            endDate={settings.endDate}
          />
          <RingkasanCard
            productsOn={productsOn}
            productsTotal={cards.length}
            quotaTotal={settings.quotaTotal}
            quotaLeft={settings.quotaLeft}
            bonusStock={bonusStock}
            startDate={settings.startDate}
            endDate={settings.endDate}
          />
        </div>
      </div>
    </div>
  );
}
