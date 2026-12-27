"use client";

import { realEmail } from "@/lib/customer-id";
import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { User, LogOut } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { getWhatsAppLink } from "@/lib/store-settings";
import { useSafeLocale } from "@/lib/safe-i18n";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export default function ProfileDropdown() {
  const locale = useSafeLocale();
  const router = useRouter();
  const pathname = usePathname();
  const isDashboard = pathname.startsWith("/akun");
  const [customer, setCustomer] = useState<{ name: string; email: string; whatsapp: string } | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || !session) {
        setCustomer(null);
        setReady(true);
        return;
      }
      if (session?.user) {
        // maybeSingle: akun auth yang tidak punya baris `customers` (mis. admin)
        // harus mengembalikan null, bukan 406 dari `.single()`.
        supabase.from("customers").select("name, whatsapp").eq("id", session.user.id).maybeSingle().then(({ data: c }) => {
          setCustomer(c ? { ...c, email: realEmail(session.user.email) } : null);
          setReady(true);
        });
      } else {
        setReady(true);
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          className="w-9 h-9 rounded-full flex items-center justify-center transition-all duration-200 hover:scale-105"
          style={{ background: "rgba(0,0,0,.08)", color: "var(--espresso)" }}
          aria-label="Akun saya">
          <User size={18} strokeWidth={2} />
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-56 p-2" style={{ borderRadius: "1rem", border: "1px solid rgba(0,0,0,.1)", background: "white", boxShadow: "0 16px 40px -12px rgba(0,0,0,.2)" }}>
        {customer ? (
          !isDashboard ? (
            <>
              <div className="px-3 py-2.5 mb-1">
                <p className="text-sm font-semibold" style={{ color: "var(--espresso)" }}>{customer.name}</p>
                <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>{customer.email}</p>
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link prefetch={false} href={`/${locale}/akun`} className="gap-2.5">
                  <User size={16} style={{ color: "var(--text-muted)" }} />
                  <span style={{ color: "var(--espresso)" }}>Dashboard Saya</span>
                </Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={async () => { setCustomer(null); await supabase.auth.signOut(); router.push(`/${locale}`); }} className="gap-2.5 text-red-500 focus:text-red-600 focus:bg-red-50">
                <LogOut size={16} />
                <span>Keluar</span>
              </DropdownMenuItem>
            </>
          ) : (
            <>
              <div className="px-3 py-2.5 mb-1">
                <p className="text-[11px] font-medium" style={{ color: "var(--text-muted)" }}>{customer.email}</p>
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={async () => { setCustomer(null); await supabase.auth.signOut(); router.push(`/${locale}`); }} className="gap-2.5 text-red-500 focus:text-red-600 focus:bg-red-50">
                <LogOut size={16} />
                <span>Keluar</span>
              </DropdownMenuItem>
            </>
          )
        ) : (
          <>
            <DropdownMenuItem asChild>
              <Link prefetch={false} href={`/${locale}/akun/login`} className="gap-2.5">
                <User size={16} style={{ color: "var(--text-muted)" }} />
                <span style={{ color: "var(--espresso)" }}>Masuk</span>
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link prefetch={false} href={`/${locale}/akun/register`} className="gap-2.5">
                <User size={16} style={{ color: "var(--text-muted)" }} />
                <span style={{ color: "var(--espresso)" }}>Daftar</span>
              </Link>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
