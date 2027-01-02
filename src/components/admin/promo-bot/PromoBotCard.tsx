"use client";

/**
 * Kartu "Promo yang disebut bot" di /admin/promo. Panel admin memakai `PromoPanelView`; data dan cara simpannya sama (`use-promo-bot.ts`).
 *
 * KARTU TERPISAH dari pengaturan Promo Free Cover Hanger website di atasnya: kolom, simpan, dan statusnya
 * sendiri (`promo_ongkir_*` dan `promo_bot_*` di `store_settings`). Pengaturan promo FCH website
 * (`promo_fch_*`) tidak dibaca maupun diubah di sini.
 *
 * Yang diatur di sini dibaca bot WhatsApp tiap membalas, juga checkout website dan draft pesanan:
 *  - Free ongkir Jabodetabek (saklar + tanggal)
 *  - Potongan ongkir luar Jabodetabek (saklar + tanggal + persen)
 *  - Free Cover Hanger khusus bot (saklar + tanggal; bawaan NYALA = perilaku bot sebelum fitur ini)
 */

import { useState } from "react";
import { AlertTriangle, Check, Megaphone } from "lucide-react";
import { DEFAULT_JABO_CITIES, tanggalWib } from "@/lib/promo/ongkir-promo";
import { Card, FieldLabel, HelperText, PROMO_COLORS, PROMO_FORM_CSS, TEXT, TEXT_MUTED } from "../promo-fch/primitives";
import { ToggleSwitch } from "../promo-fch/ToggleSwitch";
import { SaveBar } from "../promo-fch/SaveBar";
import { faseTeks, usePromoBot, type Fase } from "./use-promo-bot";

function PeriodeFields({
  idPrefix,
  start,
  end,
  onChange,
  disabled,
}: {
  idPrefix: string;
  start: string;
  end: string;
  onChange: (patch: { start?: string; end?: string }) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div>
        <FieldLabel htmlFor={`${idPrefix}-start`}>Mulai tanggal</FieldLabel>
        <input
          id={`${idPrefix}-start`}
          type="date"
          className="pf-input"
          value={start}
          disabled={disabled}
          onChange={(e) => onChange({ start: e.target.value })}
        />
      </div>
      <div>
        <FieldLabel htmlFor={`${idPrefix}-end`}>Selesai tanggal</FieldLabel>
        <input
          id={`${idPrefix}-end`}
          type="date"
          className="pf-input"
          value={end}
          disabled={disabled}
          onChange={(e) => onChange({ end: e.target.value })}
        />
      </div>
      <p className="text-[11.5px] leading-relaxed sm:col-span-2" style={{ color: "#7A8794" }}>
        Kosongkan tanggal kalau promo tidak dibatasi waktu. Tanggal mulai dan selesai ikut dihitung (jam WIB).
      </p>
    </div>
  );
}

function PromoRow({
  title,
  description,
  active,
  fase,
  onToggle,
  locked,
  children,
}: {
  title: string;
  description: string;
  active: boolean;
  fase: Fase;
  onToggle: (next: boolean) => void;
  /** true = mode baca saja (setelah disimpan); saklar terkunci sampai admin menekan "Edit pengaturan". */
  locked: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl p-4" style={{ border: `1px solid ${PROMO_COLORS.cardBorder}`, background: "#FFFFFF" }}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[13px] font-semibold" style={{ color: TEXT }}>
              {title}
            </p>
            <span
              className="rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold"
              style={{ background: fase.bg, border: `1px solid ${fase.bd}`, color: fase.fg }}
            >
              {fase.text}
            </span>
          </div>
          <p className="mt-1 text-[12px] leading-relaxed" style={{ color: TEXT_MUTED }}>
            {description}
          </p>
        </div>
        <ToggleSwitch checked={active} onChange={onToggle} disabled={locked} label={title} />
      </div>
      <div className="mt-4">{children}</div>
    </div>
  );
}

export default function PromoBotCard() {
  const { loading, missingColumn, saving, dirty, notice, form, patch, save, reset } = usePromoBot();
  /** false = baca saja (setelah disimpan / saat dibuka); "Edit pengaturan" membukanya, Simpan/Batal menguncinya lagi. */
  const [editing, setEditing] = useState(false);
  const today = tanggalWib();

  if (loading) return null;

  const jaboFase = faseTeks(form.jaboActive, form.jaboStart, form.jaboEnd, today);
  const luarFase = faseTeks(form.luarActive, form.luarStart, form.luarEnd, today);
  const fchFase = faseTeks(form.fchBotActive, form.fchBotStart, form.fchBotEnd, today);

  return (
    <div className="pf-form mt-6 flex flex-col gap-4 pb-4">
      <style>{PROMO_FORM_CSS}</style>

      <Card
        title="Promo yang disebut bot"
        description="Promo yang boleh disebut bot WhatsApp dan berlaku di checkout website. Terpisah dari promo Free Cover Hanger website di atas: mengubah di sini tidak mengubah promo website."
        aside={
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg" style={{ background: PROMO_COLORS.chipBg, color: PROMO_COLORS.chipText }}>
            <Megaphone size={16} />
          </span>
        }
      >
        {missingColumn ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-[12.5px]"
            style={{ background: "#FEF6E7", border: "1px solid #F5DDA8", color: "#8a4b08" }}
          >
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
            <span>Pengaturan ini belum aktif di database. Minta developer menjalankan migrasi promo ongkir dulu.</span>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <PromoRow
              title="Free ongkir Jabodetabek"
              description="Ongkir customer di Jabodetabek dipotong sebesar tarif J&T (EZ dan ECO), maksimal sebesar batas di bawah per order. Kalau tarifnya di atas batas, sisanya dibayar customer. Reseller tidak ikut."
              active={form.jaboActive}
              fase={jaboFase}
              onToggle={(next) => patch({ jaboActive: next })}
              locked={!editing}
            >
              <PeriodeFields
                idPrefix="po-jabo"
                disabled={!editing}
                start={form.jaboStart}
                end={form.jaboEnd}
                onChange={(p) => patch({ ...(p.start !== undefined ? { jaboStart: p.start } : {}), ...(p.end !== undefined ? { jaboEnd: p.end } : {}) })}
              />
              <div className="mt-4 max-w-[260px]">
                <FieldLabel htmlFor="po-jabo-max">Potongan maksimal per order (Rp)</FieldLabel>
                <input
                  id="po-jabo-max"
                  type="number"
                  min={0}
                  step={1000}
                  className="pf-input"
                  value={form.jaboMax}
                  disabled={!editing}
                  onChange={(e) => patch({ jaboMax: e.target.value })}
                />
                <HelperText>Berlaku per order, berapa pun jumlah thobenya. Contoh isi 20000: tarif Rp9.000 gratis, tarif Rp72.000 dipotong Rp20.000.</HelperText>
              </div>
              <div className="mt-4">
                <FieldLabel htmlFor="po-cities">Wilayah yang dihitung Jabodetabek</FieldLabel>
                <textarea
                  id="po-cities"
                  className="pf-input"
                  rows={7}
                  value={form.citiesText}
                  disabled={!editing}
                  onChange={(e) => patch({ citiesText: e.target.value })}
                  style={{ fontVariantNumeric: "tabular-nums" }}
                />
                <HelperText>
                  Satu kota/kabupaten per baris, ditulis persis seperti nama di data J&T (contoh: KOTA ADM. JAKARTA SELATAN, KAB. BOGOR).{" "}
                  <button
                    type="button"
                    className="underline disabled:opacity-40 disabled:no-underline"
                    style={{ color: PROMO_COLORS.ink }}
                    disabled={!editing}
                    onClick={() => patch({ citiesText: DEFAULT_JABO_CITIES.join("\n") })}
                  >
                    Kembalikan daftar bawaan
                  </button>
                </HelperText>
              </div>
            </PromoRow>

            <PromoRow
              title="Potongan ongkir luar Jabodetabek"
              description="Ongkir customer di luar Jabodetabek dipotong sekian persen dari tarif J&T (EZ dan ECO), tanpa pembulatan, maksimal sebesar batas di bawah per order. Reseller tidak ikut."
              active={form.luarActive}
              fase={luarFase}
              onToggle={(next) => patch({ luarActive: next })}
              locked={!editing}
            >
              <div className="mb-4 max-w-[220px]">
                <FieldLabel htmlFor="po-luar-persen">Potongan (persen dari tarif J&T)</FieldLabel>
                <input
                  id="po-luar-persen"
                  type="number"
                  min={0}
                  max={100}
                  className="pf-input"
                  value={form.luarPercent}
                  disabled={!editing}
                  onChange={(e) => patch({ luarPercent: e.target.value })}
                />
              </div>
              <div className="mb-4 max-w-[260px]">
                <FieldLabel htmlFor="po-luar-max">Potongan maksimal per order (Rp)</FieldLabel>
                <input
                  id="po-luar-max"
                  type="number"
                  min={0}
                  step={1000}
                  className="pf-input"
                  value={form.luarMax}
                  disabled={!editing}
                  onChange={(e) => patch({ luarMax: e.target.value })}
                />
                <HelperText>Berlaku per order. Contoh isi 40000 dengan persen 40: tarif Rp11.000 dipotong Rp4.400, tarif Rp268.000 dipotong Rp40.000.</HelperText>
              </div>
              <PeriodeFields
                idPrefix="po-luar"
                disabled={!editing}
                start={form.luarStart}
                end={form.luarEnd}
                onChange={(p) => patch({ ...(p.start !== undefined ? { luarStart: p.start } : {}), ...(p.end !== undefined ? { luarEnd: p.end } : {}) })}
              />
              <div className="mt-4 max-w-[260px]">
                <FieldLabel htmlFor="po-jnt-persen">Diskon akun VIP J&T (persen)</FieldLabel>
                <input
                  id="po-jnt-persen"
                  type="number"
                  min={0}
                  max={100}
                  className="pf-input"
                  value={form.jntDiscountPercent}
                  disabled={!editing}
                  onChange={(e) => patch({ jntDiscountPercent: e.target.value })}
                />
                <HelperText>Hanya untuk laporan: dipakai memisahkan potongan yang ditanggung J&T dan yang ditanggung SAMAQU. Tidak mempengaruhi ongkir customer.</HelperText>
              </div>
            </PromoRow>

            <PromoRow
              title="Free Cover Hanger (khusus bot WhatsApp)"
              description="Bonus cover + hanger untuk pembelian pertama yang disebut bot. Tidak sama dengan promo Free Cover Hanger website. Nyalakan terus kalau bot harus tetap menawarkan bonus seperti biasa."
              active={form.fchBotActive}
              fase={fchFase}
              onToggle={(next) => patch({ fchBotActive: next })}
              locked={!editing}
            >
              <PeriodeFields
                idPrefix="po-fch"
                disabled={!editing}
                start={form.fchBotStart}
                end={form.fchBotEnd}
                onChange={(p) => patch({ ...(p.start !== undefined ? { fchBotStart: p.start } : {}), ...(p.end !== undefined ? { fchBotEnd: p.end } : {}) })}
              />
            </PromoRow>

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
                {notice.kind === "ok" ? <Check size={15} className="mt-0.5 shrink-0" /> : <AlertTriangle size={15} className="mt-0.5 shrink-0" />}
                <span>{notice.text}</span>
              </div>
            ) : null}

            <SaveBar
              dirty={dirty}
              saving={saving}
              locked={!editing}
              onEdit={() => setEditing(true)}
              onReset={() => {
                reset();
                setEditing(false);
              }}
              onSave={async () => {
                if (await save()) setEditing(false);
              }}
            />
          </div>
        )}
      </Card>
    </div>
  );
}
