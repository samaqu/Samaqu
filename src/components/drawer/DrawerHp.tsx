"use client";

/**
 * Menu garis tiga versi HP (< md). Isinya sama persis dengan menu lama (`DrawerMenu`); yang beda hanya
 * wadahnya: panel Vaul satu layar penuh dari kanan yang bisa digeser jari untuk menutup.
 */

import { useRef } from "react";
import { useRouter } from "next/navigation";
import { Drawer } from "vaul";
import type { Locale } from "@/i18n/config";
import TombolChatHp from "@/components/chat/TombolChatHp";
import { RobotIcon } from "@/components/chat/shared";
import DrawerMenu from "./DrawerMenu";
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
  const router = useRouter();
  const mulaiX = useRef(0);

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
            if (e.detail > 0 && Math.abs(e.clientX - mulaiX.current) > 10) { e.preventDefault(); e.stopPropagation(); return; }
            // Tautan di dalam web pindah tanpa memuat ulang halaman, supaya panel sempat menutup dengan mulus.
            const a = (e.target as Element).closest("a");
            if (a && a.target !== "_blank" && a.origin === window.location.origin && !e.metaKey && !e.ctrlKey) {
              e.preventDefault();
              router.push(a.pathname + a.search + a.hash);
            }
          }}
        >
          <header className={s.atas}>
            <Drawer.Title className={s.judul}><img src="/logo.svg" alt="SAMAQU" /></Drawer.Title>
            <Drawer.Close className={s.tutup} aria-label="Tutup menu">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </Drawer.Close>
          </header>
          <TombolChatHp className={s.ai} onBuka={() => onOpenChange(false)}>
            <span><RobotIcon size={20} /></span>
            <b>{t("katalog.askAi")}<small>{t("katalog.askAiHint")}</small></b>
          </TombolChatHp>
          <div className={s.isi}>
            {/* open=false: animasi berulang di kartu promo dimatikan, supaya geseran panel tetap ringan. */}
            <DrawerMenu
              locale={locale}
              homeHref={homeHref}
              currentPath={currentPath}
              open={false}
              locales={locales}
              switchLocale={switchLocale}
              onNavigate={() => onOpenChange(false)}
              t={t}
            />
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
