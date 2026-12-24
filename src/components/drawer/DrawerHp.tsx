"use client";

/**
 * Menu garis tiga versi HP (< md): panel Vaul dari kanan, bisa digeser jari untuk menutup.
 * Kategori produk ada di tingkat pertama, sisanya lebih kecil di bawah. Tablet memakai MobileDrawer.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Drawer } from "vaul";
import { ArrowRight, ChevronRight, MessageCircle, User, X } from "lucide-react";
import type { Locale } from "@/i18n/config";
import { readPromoFchSettings, type PromoFchSettings } from "@/lib/promo/free-cover-hanger-settings";
import { getWhatsAppLink } from "@/lib/store-settings";
import { DRAWER_HELP, DRAWER_KATEGORI, DRAWER_NAV, EVENT_KATEGORI, FCH_PATH } from "./drawer-nav";
import s from "./drawer-hp.module.css";

export default function DrawerHp({ open, onOpenChange, locale, locales, homeHref, currentPath, switchLocale, t }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  locale: Locale;
  locales: readonly Locale[];
  homeHref: string;
  currentPath: string;
  switchLocale: (locale: Locale) => void;
  t: (key: string) => string;
}) {
  const [promo, setPromo] = useState<PromoFchSettings | null>(null);
  useEffect(() => {
    let aktif = true;
    readPromoFchSettings().then((p) => { if (aktif) setPromo(p); }).catch(() => { /* gagal baca: kartu promo tidak ditampilkan */ });
    return () => { aktif = false; };
  }, []);

  const mulaiX = useRef(0);
  const tutup = () => onOpenChange(false);
  const tautan = (href: string, isi: ReactNode, key: string) => (
    <Link key={key} href={href} onClick={tutup} aria-current={currentPath === href ? "page" : undefined}>{isi}</Link>
  );
  const kategori = (nama: string | null, slug: string) => (
    <Link
      key={slug || "semua"}
      href={`/${locale}/katalog${slug ? `?kategori=${slug}` : ""}`}
      onClick={() => {
        // Sudah di halaman katalog: halaman tidak dibuat ulang, jadi diberi tahu lewat event.
        window.dispatchEvent(new CustomEvent(EVENT_KATEGORI, { detail: nama }));
        tutup();
      }}
    >
      {nama ?? t("nav.semua_produk")}
      <ChevronRight size={18} strokeWidth={1.8} aria-hidden />
    </Link>
  );
  const kuota = promo && promo.quotaTotal > 0
    ? t("nav.fch_quota_left").replace("%s", String(promo.quotaLeft)).replace("%s", String(promo.quotaTotal))
    : t("nav.fch_note");

  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange} direction="right" repositionInputs={false}>
      <Drawer.Portal>
        <Drawer.Overlay className={s.tirai} />
        <Drawer.Content
          className={s.panel}
          aria-describedby={undefined}
          onPointerDownCapture={(e) => { mulaiX.current = e.clientX; }}
          onClickCapture={(e) => {
            // Geser untuk menutup jangan dihitung sebagai klik menu. detail 0 = keyboard.
            if (e.detail > 0 && Math.abs(e.clientX - mulaiX.current) > 10) { e.preventDefault(); e.stopPropagation(); }
          }}
        >
          <header className={s.atas}>
            <Drawer.Title className={s.judul}><img src="/logo.svg" alt="SAMAQU" /></Drawer.Title>
            <Drawer.Close className={s.tutup} aria-label="Tutup menu"><X size={20} strokeWidth={1.8} aria-hidden /></Drawer.Close>
          </header>

          <div className={s.isi}>
            <nav className={s.utama} aria-label={t("nav.belanja")}>
              {DRAWER_KATEGORI.map((k) => kategori(k.nama, k.slug))}
              {kategori(null, "")}
            </nav>

            {promo?.bonusAvailable && (
              <Link href={`/${locale}${FCH_PATH}`} onClick={tutup} className={s.promo}>
                <span>
                  <b>{t("nav.fch_title_pre")} {t("nav.fch_title_accent")}</b>
                  <small>{kuota}</small>
                </span>
                <ArrowRight size={18} strokeWidth={2} aria-hidden />
              </Link>
            )}

            <nav className={s.kecil} aria-label={t("nav.lainnya")}>
              {DRAWER_NAV.filter((n) => n.path !== "/katalog").map((n) => tautan(n.path ? `/${locale}${n.path}` : homeHref, t(n.labelKey), n.labelKey))}
              {tautan(`/${locale}/create-your-price`, "Create Your Price", "cyp")}
            </nav>

            <nav className={s.kecil} aria-label={t("nav.bantuan_label")}>
              <h3>{t("nav.bantuan_label")}</h3>
              {DRAWER_HELP.map((h) => h.external
                ? <a key={h.labelKey} href={h.path} target="_blank" rel="noopener" onClick={tutup}>{t(h.labelKey)}</a>
                : tautan(`/${locale}${h.path}`, t(h.labelKey), h.labelKey))}
            </nav>
          </div>

          <footer className={s.bawah}>
            <div className={s.bahasa} role="group" aria-label="Bahasa">
              {locales.map((l) => (
                <button key={l} type="button" aria-pressed={l === locale} onClick={() => { tutup(); switchLocale(l); }}>{l.toUpperCase()}</button>
              ))}
            </div>
            <Link href={`/${locale}/akun`} onClick={tutup} className={s.akun} aria-label={t("nav.account")}><User size={19} strokeWidth={1.8} aria-hidden /></Link>
            <a
              className={s.chat}
              href={getWhatsAppLink("Halo Admin SAMAQU, saya tertarik dengan koleksi Anda dan ingin bertanya soal pemesanan.")}
              target="_blank"
              rel="noopener"
              onClick={tutup}
            >
              <MessageCircle size={18} strokeWidth={1.8} aria-hidden />
              {t("nav.chat_admin_cta")}
            </a>
          </footer>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
