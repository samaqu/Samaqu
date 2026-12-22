"use client";

import { ReactNode } from "react";
import { AkunProvider } from "@/components/akun/AkunContext";
import AkunShell from "@/components/akun/AkunShell";
import "@/app/(internal)/panel-admin/panel-transaksi.css";
import "@/app/(internal)/panel-admin/panel-mono.css";
import "@/app/(internal)/panel-admin/panel-customer.css";

export default function AkunLayout({ children }: { children: ReactNode }) {
  return (
    <AkunProvider>
      <AkunShell>{children}</AkunShell>
    </AkunProvider>
  );
}
