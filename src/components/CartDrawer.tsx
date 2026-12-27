"use client";

import { useState } from "react";
import { m as motion, AnimatePresence } from "framer-motion";
import { X, Minus, Plus, Trash2, Tag, ShoppingBag, ShoppingCart, ChevronDown } from "lucide-react";
import { useCart } from "@/lib/cart-context";
import { isPaketItem, showItemColor } from "@/lib/item-label";
import { PreorderBadge, PreorderCartNote } from "@/components/PreorderNotice";
import { cloudinaryUrl } from "@/lib/cloudinary";
import PublicPhoto from "@/components/PublicPhoto";
import CheckoutBar from "@/components/CheckoutBar";
import { useBodyScrollLock } from "@/lib/use-scroll-lock";
import { useSafeLocale } from "@/lib/safe-i18n";
import { useRouter } from "next/navigation";

export default function CartDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  // HP saja: tanpa ini halaman di belakang ikut bergeser, bar browser naik-turun, dan tombol checkout ikut goyang.
  useBodyScrollLock(open && window.matchMedia("(max-width: 767px)").matches);
  const router = useRouter();
  const locale = useSafeLocale();
  const { items, removeItem, updateQty, subtotal, voucher, applyVoucher, removeVoucher } = useCart();
  const [promoCode, setPromoCode] = useState("");
  const [promoError, setPromoError] = useState("");
  const [promoOpen, setPromoOpen] = useState(false);
  const promoApplied = voucher.discount > 0;

  const total = subtotal - voucher.discount;

  async function handleApplyPromo() {
    setPromoError("");
    const result = await applyVoucher(promoCode);
    if (result.ok) {
      setPromoCode("");
    } else {
      setPromoError(result.error || "Kode promo tidak valid");
    }
  }

  function handleRemovePromo() {
    removeVoucher();
    setPromoCode("");
    setPromoError("");
  }

  function handleCheckout() {
    onClose();
    // Checkout boleh tanpa login: pembeli tamu dikenali lewat nomor WhatsApp dan akunnya dibuat
    // otomatis oleh /api/orders (lihat resolveGuestCustomer).
    router.push(`/${locale}/checkout`);
  }

  return (
    <AnimatePresence>
      {open && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="fixed inset-0 z-[9998]"
            style={{ background: "rgba(0,0,0,.35)", backdropFilter: "blur(2px)" }}
            onClick={onClose}
          />

          {/* Panel */}
          <motion.div
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
            className="fixed top-0 right-0 bottom-0 z-[9999] w-full max-w-[400px] flex flex-col"
            style={{ background: "#f7f5f0", boxShadow: "-8px 0 40px -12px rgba(0,0,0,.18)" }}>

            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 shrink-0"
              style={{ borderBottom: "1px solid rgba(0,0,0,.15)" }}>
              <div className="flex items-center gap-2.5">
                <ShoppingCart size={18} style={{ color: "#000000" }} />
                <h2 className="text-[15px] font-ui font-semibold" style={{ fontFamily: "var(--font-cormorant), Georgia, serif", color: "var(--espresso)" }}>
                  Keranjang
                </h2>
                {items.length > 0 && (
                  <span className="text-[11px] font-ui px-2 py-0.5 rounded-full"
                    style={{ background: "rgba(0,0,0,.1)", color: "#000000" }}>
                    {items.reduce((s, i) => s + i.qty, 0)} item
                  </span>
                )}
              </div>
              <button onClick={onClose}
                className="w-8 h-8 rounded-full flex items-center justify-center transition-all hover:scale-110"
                style={{ border: "1px solid rgba(0,0,0,.25)" }}
                aria-label="Tutup keranjang">
                <X size={16} style={{ color: "var(--espresso)" }} />
              </button>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto max-md:overscroll-contain px-5 py-4">
              {items.length === 0 ? (
                /* Empty state */
                <div className="flex flex-col items-center justify-center h-full text-center py-12">
                  <div className="w-16 h-16 rounded-full mb-4 flex items-center justify-center" style={{ background: "rgba(0,0,0,.08)" }}>
                    <ShoppingBag size={28} style={{ color: "var(--clay)" }} />
                  </div>
                  <p className="text-[15px] font-ui font-medium mb-1.5" style={{ fontFamily: "var(--font-cormorant), Georgia, serif", color: "var(--espresso)" }}>
                    Keranjang kosong
                  </p>
                  <p className="text-[12px] font-ui mb-5" style={{ color: "var(--stone)" }}>
                    Tambahkan produk untuk mulai belanja.
                  </p>
                  <button onClick={() => { onClose(); router.push(`/${locale}/katalog`); }}
                    className="px-6 py-2.5 rounded-xl text-[12px] tracking-[0.06em] uppercase font-ui font-semibold transition-all duration-200 hover:scale-105"
                    style={{ background: "#000000", color: "white" }}>
                    Lihat Katalog
                  </button>
                </div>
              ) : (
                <>
                  {/* Daftar item: satu kartu putih, baris dipisah garis tipis */}
                  <div className="rounded-2xl bg-white px-4" style={{ border: "1px solid rgba(0,0,0,.08)" }}>
                    <AnimatePresence initial={false}>
                      {items.map((item, i) => {
                        // Model sudah ditulis di baris detail; buang akhiran "Lengan Pendek/Panjang" dari nama agar tidak dobel.
                        const shownName = item.model ? item.name.replace(/\s*[-—]?\s*lengan\s+(pendek|panjang)\s*$/i, "") : item.name;
                        const detail = [
                          item.model ? `Model ${item.model}` : null,
                          item.kain ? `Kain ${item.kain}` : null,
                          item.series || null,
                          showItemColor(item) ? item.color : null,
                          isPaketItem(item) ? null : `Ukuran ${item.size}`,
                        ].filter(Boolean).join(" · ");
                        return (
                          <motion.div
                            key={`${item.id}-${item.color}-${item.size}-${item.series ?? ""}`}
                            layout
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0, x: -32 }}
                            transition={{ duration: 0.2 }}
                            className="flex gap-3.5 py-4 first:pt-4 [&:not(:last-child)]:border-b"
                            style={{ borderColor: "rgba(0,0,0,.07)" }}>
                            <div className="relative w-[72px] h-[88px] rounded-xl overflow-hidden shrink-0" style={{ background: "#efede8" }}>
                              <PublicPhoto
                                src={cloudinaryUrl(item.image, { width: 200 })}
                                alt={item.name}
                                sizes="72px"
                                fallbackLabel={item.name}
                              />
                            </div>
                            <div className="flex-1 min-w-0 flex flex-col">
                              <div className="flex items-start justify-between gap-2">
                                <p className="text-[13.5px] font-ui font-semibold leading-snug line-clamp-2" style={{ color: "#000" }}>
                                  {shownName}
                                </p>
                                <button onClick={() => removeItem(i)}
                                  aria-label={`Hapus ${item.name} dari keranjang`}
                                  className="shrink-0 -mr-1.5 -mt-1 w-8 h-8 rounded-full flex items-center justify-center transition-colors hover:bg-black/5"
                                  style={{ color: "var(--stone)" }}>
                                  <Trash2 size={15} />
                                </button>
                              </div>
                              {detail && (
                                <p className="mt-1 text-[12px] font-ui leading-snug" style={{ color: "var(--stone)" }}>{detail}</p>
                              )}
                              {item.preorder ? <PreorderBadge className="mt-1.5 self-start" /> : null}
                              {/* Catatan per item (hanya keranjang lama) — ditampilkan aman kalau ada. */}
                              {item.notes && (
                                <p className="mt-0.5 text-[11px] font-ui" style={{ color: "var(--stone)" }}>Catatan: {item.notes}</p>
                              )}
                              <div className="mt-auto pt-3 flex items-end justify-between gap-3">
                                <div className="inline-flex items-center rounded-full" style={{ background: "#f3f1ec", padding: "2px" }}>
                                  <button onClick={() => updateQty(i, item.qty - 1)}
                                    aria-label="Kurangi jumlah"
                                    className="w-8 h-8 rounded-full flex items-center justify-center transition-all active:scale-90 hover:bg-white"
                                    style={{ color: "#000" }}>
                                    <Minus size={14} />
                                  </button>
                                  <span className="w-7 text-center text-[13px] font-ui font-semibold tabular-nums" style={{ color: "#000" }}>
                                    {item.qty}
                                  </span>
                                  <button onClick={() => updateQty(i, item.qty + 1)}
                                    aria-label="Tambah jumlah"
                                    className="w-8 h-8 rounded-full flex items-center justify-center transition-all active:scale-90 hover:bg-white"
                                    style={{ color: "#000" }}>
                                    <Plus size={14} />
                                  </button>
                                </div>
                                <div className="text-right">
                                  {item.create_your_price_enabled && (
                                    <p className="text-[10.5px] font-ui leading-none mb-1" style={{ color: "var(--stone)" }}>Harga pilihanmu</p>
                                  )}
                                  <p className="text-[14px] font-ui font-semibold tabular-nums" style={{ color: "#000" }}>
                                    Rp {((item.create_your_price_enabled && item.customer_price ? item.customer_price : item.price) * item.qty).toLocaleString("id-ID")}
                                  </p>
                                </div>
                              </div>
                            </div>
                          </motion.div>
                        );
                      })}
                    </AnimatePresence>
                  </div>

                  {items.some((i) => i.preorder) ? (
                    <PreorderCartNote className="mt-3" mixed={items.some((i) => !i.preorder)} />
                  ) : null}

                  {/* Kode promo: ringkas, terbuka kalau diketuk */}
                  <div className="mt-3 rounded-2xl bg-white px-4 py-3" style={{ border: "1px solid rgba(0,0,0,.08)" }}>
                    {promoApplied ? (
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Tag size={15} style={{ color: "#000" }} />
                          <span className="text-[13px] font-ui font-semibold" style={{ color: "#000" }}>{voucher.code}</span>
                          <span className="text-[12px] font-ui" style={{ color: "var(--stone)" }}>terpasang</span>
                        </div>
                        <button onClick={handleRemovePromo} className="text-[12px] font-ui underline underline-offset-2" style={{ color: "var(--stone)" }}>Hapus</button>
                      </div>
                    ) : (
                      <>
                        <button onClick={() => setPromoOpen((v) => !v)} aria-expanded={promoOpen}
                          className="w-full flex items-center justify-between text-[13px] font-ui font-medium" style={{ color: "#000" }}>
                          <span className="flex items-center gap-2"><Tag size={15} />Punya kode promo?</span>
                          <ChevronDown size={16} className={`transition-transform duration-200 ${promoOpen ? "rotate-180" : ""}`} style={{ color: "var(--stone)" }} />
                        </button>
                        {promoOpen && (
                          <div className="mt-3 flex items-center gap-2">
                            <input type="text" value={promoCode} onChange={(e) => { setPromoCode(e.target.value); setPromoError(""); }}
                              placeholder="Masukkan kode"
                              aria-label="Kode promo"
                              className="flex-1 min-w-0 text-[13px] font-ui bg-transparent outline-none px-3 h-10 rounded-xl"
                              style={{ border: `1px solid ${promoError ? "#e74c3c" : "rgba(0,0,0,.18)"}`, color: "#000" }} />
                            <button onClick={handleApplyPromo}
                              className="px-4 h-10 rounded-xl text-[12.5px] font-ui font-semibold transition-all active:scale-95 shrink-0"
                              style={{ background: "#000", color: "white" }}>
                              Pakai
                            </button>
                          </div>
                        )}
                      </>
                    )}
                    {promoError && <p className="text-[11px] font-ui mt-2" style={{ color: "#e74c3c" }}>{promoError}</p>}
                  </div>

                  {/* Ringkasan */}
                  <div className="mt-3 rounded-2xl bg-white px-4 py-4" style={{ border: "1px solid rgba(0,0,0,.08)" }}>
                    <div className="space-y-2">
                      <SummaryLine label="Subtotal" value={`Rp ${subtotal.toLocaleString("id-ID")}`} />
                      {promoApplied && <SummaryLine label={`Diskon (${voucher.code})`} value={`- Rp ${voucher.discount.toLocaleString("id-ID")}`} valueColor="#000000" />}
                      <SummaryLine label="Ongkir" value="Dihitung di checkout" />
                    </div>
                    <div className="h-px my-3" style={{ background: "rgba(0,0,0,.08)" }} />
                    <div className="flex justify-between items-baseline">
                      <span className="text-[13px] font-ui font-medium" style={{ color: "#000" }}>Total</span>
                      <span className="text-[20px] font-ui font-semibold tabular-nums" style={{ color: "#000" }}>
                        Rp {total.toLocaleString("id-ID")}
                      </span>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Footer checkout button */}
            {items.length > 0 && (
              <div className="md:hidden shrink-0">
                <CheckoutBar label={`Total ${items.reduce((s, i) => s + i.qty, 0)} barang`} total={total} onClick={handleCheckout}>Checkout</CheckoutBar>
              </div>
            )}
            {items.length > 0 && (
              <div className="max-md:hidden px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] shrink-0 bg-white" style={{ borderTop: "1px solid rgba(0,0,0,.08)" }}>
                <button onClick={handleCheckout}
                  className="w-full h-[52px] rounded-2xl text-[14px] font-ui font-semibold flex items-center justify-between px-5 transition-all duration-200 active:scale-[0.98]"
                  style={{ background: "#000000", color: "white" }}>
                  <span>Lanjut ke checkout</span>
                  <span className="tabular-nums">Rp {total.toLocaleString("id-ID")}</span>
                </button>
              </div>
            )}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

function SummaryLine({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-[13px] font-ui" style={{ color: "var(--stone)" }}>{label}</span>
      <span className="text-[13px] font-ui font-medium tabular-nums" style={{ color: valueColor || "var(--espresso)" }}>{value}</span>
    </div>
  );
}
