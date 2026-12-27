"use client";

/** Panel "Tanya" versi HP (< md): muncul dari bawah, pilih Tanya AI atau WhatsApp Admin. */

import { Drawer } from "vaul";
import { ChevronRight } from "lucide-react";
import { getWhatsAppLink } from "@/lib/store-settings";
import { trackWhatsAppClick } from "@/lib/meta-pixel";
import { useSafeTranslations } from "@/lib/safe-i18n";
import TombolChatHp from "./TombolChatHp";
import RobotHp from "./RobotHp";
import s from "./panel-tanya.module.css";

export default function PanelTanya({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useSafeTranslations();
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.Portal>
        <Drawer.Overlay className={s.tirai} />
        <Drawer.Content className={s.panel} aria-describedby={undefined}>
          <span className={s.pegangan} aria-hidden />
          <Drawer.Title className={s.judul}>{t("chat.tanyaJudul")}</Drawer.Title>
          {/* Tersembunyi sendiri kalau chat AI sedang tidak aktif (lihat .tombol-chat-hp). */}
          <TombolChatHp className={`${s.pilihan} ${s.ai}`} onBuka={() => onOpenChange(false)}>
            <span className={s.ikon}><RobotHp size={26} /></span>
            <b>{t("katalog.askAi")}<small>{t("katalog.askAiHint")}</small></b>
            <ChevronRight size={18} aria-hidden />
          </TombolChatHp>
          <a
            className={`${s.pilihan} ${s.wa}`}
            href={getWhatsAppLink(t("autoCTA.whatsappMsg"))}
            target="_blank"
            rel="noopener"
            onClick={() => { trackWhatsAppClick("tanya_hp"); onOpenChange(false); }}
          >
            <span className={s.ikon}>
              <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 21l1.65-3.8a9 9 0 1 1 3.4 2.9L3 21" />
                <path d="M9 10a.5.5 0 0 0 1 0V9a.5.5 0 0 0-1 0v1zm0 0a5 5 0 0 0 5 5m0 0a.5.5 0 0 0 0-1h-1a.5.5 0 0 0 0 1h1z" />
              </svg>
            </span>
            <b>{t("chat.waAdmin")}<small>{t("chat.waAdminHint")}</small></b>
            <ChevronRight size={18} aria-hidden />
          </a>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
