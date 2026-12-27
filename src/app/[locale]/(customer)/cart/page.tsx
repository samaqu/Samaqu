"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useSafeLocale } from "@/lib/safe-i18n";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowLeft, ChevronDown, Minus, Plus, Trash2, Tag, ShoppingBag } from "lucide-react";
import { useCart } from "@/lib/cart-context";
import PublicPhoto from "@/components/PublicPhoto";
import CheckoutBar from "@/components/CheckoutBar";
import { isPaketItem, showItemColor } from "@/lib/item-label";
import { PreorderBadge, PreorderCartNote } from "@/components/PreorderNotice";

export default function CartPage() {
  const locale = useSafeLocale();
  const router = useRouter();
  const { items, removeItem, updateQty, updatePrice, subtotal } = useCart();
  const [promoCode, setPromoCode] = useState("");
  const [promoApplied, setPromoApplied] = useState(false);
  const [promoError, setPromoError] = useState("");
  const [promoOpen, setPromoOpen] = useState(false);

  const discount = promoApplied ? Math.round(subtotal * 0.1) : 0;
  const total = subtotal - discount;

  function applyPromo() {
    const code = promoCode.trim().toUpperCase();
    if (code === "SAMAQU10" || code === "DISC10") {
      setPromoApplied(true);
      setPromoError("");
    } else {
      setPromoApplied(false);
      setPromoError("Kode promo tidak valid");
    }
  }

  function removePromo() {
    setPromoCode("");
    setPromoApplied(false);
    setPromoError("");
  }

  function checkoutAll() {
    if (items.length === 0) return;
    router.push(`/${locale}/checkout`);
  }

  return (
    <section className="min-h-screen" style={{ background: "var(--cream)" }}>
      {/* HP: jarak setinggi navbar supaya judul tidak tertutup */}
      <div className="md:hidden h-20" />
      {/* Header */}
      <div className="sticky top-0 z-40" style={{ background: "rgba(248,245,241,.92)", backdropFilter: "blur(12px)", borderBottom: "1px solid rgba(0,0,0,.15)" }}>
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center gap-3">
          <button onClick={() => router.back()}
            className="w-9 h-9 rounded-full flex items-center justify-center transition-all duration-200 hover:scale-105 shrink-0"
            style={{ border: "1px solid rgba(0,0,0,.25)" }}
            aria-label="Kembali">
            <ArrowLeft size={16} style={{ color: "var(--espresso)" }} />
          </button>
          <div className="flex-1 min-w-0">
            <h1 className="text-[15px] font-ui font-semibold truncate" style={{ fontFamily: "var(--font-cormorant), Georgia, serif", color: "var(--espresso)" }}>
              Keranjang
            </h1>
            <p className="text-[11px] font-ui" style={{ color: "var(--stone)" }}>{items.length} item</p>
          </div>
        </div>
      </div>

      <div className="max-w-2xl mx-auto px-4 pt-5 pb-28">
        {items.length === 0 ? (
          /* Empty state */
          <div className="text-center py-20">
            <div className="w-16 h-16 rounded-full mx-auto mb-4 flex items-center justify-center" style={{ background: "rgba(0,0,0,.08)" }}>
              <ShoppingBag size={28} style={{ color: "var(--clay)" }} />
            </div>
            <p className="text-[15px] font-ui font-medium mb-2" style={{ fontFamily: "var(--font-cormorant), Georgia, serif", color: "var(--espresso)" }}>
              Keranjang kosong
            </p>
            <p className="text-[12px] font-ui mb-5" style={{ color: "var(--stone)" }}>
              Mulai belanja dan tambahkan produk ke keranjang.
            </p>
            <button onClick={() => router.push(`/${locale}/katalog`)}
              className="px-6 py-3 rounded-xl text-[12px] tracking-[0.06em] uppercase font-ui font-semibold transition-all duration-200 hover:scale-105"
              style={{ background: "var(--gold)", color: "white" }}>
              Lihat Katalog
            </button>
          </div>
        ) : (
          <>
            {/* Cart Items List */}
            <div className="space-y-3 mb-5">
              <AnimatePresence>
                {items.map((item, i) => (
                  <motion.div
                    key={`${item.id}-${item.color}-${item.size}-${item.series ?? ""}`}
                    layout
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, x: -60 }}
                    transition={{ duration: 0.25 }}
                    className="p-4 rounded-2xl bg-white"
                    style={{ border: "1px solid rgba(0,0,0,.08)" }}>
                    <div className="flex gap-3.5">
                      {/* Image */}
                      <div className="relative w-[80px] h-[100px] rounded-xl overflow-hidden shrink-0" style={{ background: "#efede8" }}>
                        <PublicPhoto src={item.image} alt={item.name} sizes="80px" fallbackLabel={item.name} />
                      </div>
                      {/* Details */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-[14px] font-ui font-semibold leading-snug line-clamp-2" style={{ color: "#000" }}>
                            {item.name}
                          </p>
                          <button onClick={() => removeItem(i)} aria-label={`Hapus ${item.name} dari keranjang`}
                            className="shrink-0 -mr-2 -mt-1.5 w-9 h-9 rounded-full flex items-center justify-center transition-colors hover:bg-black/5" style={{ color: "var(--stone)" }}>
                            <Trash2 size={16} />
                          </button>
                        </div>
                        {item.preorder ? <PreorderBadge className="mt-1.5" /> : null}
                        {item.model && <p className="text-[12px] font-ui mt-1" style={{ color: "var(--stone)" }}>Model: {item.model}</p>}
                        <div className="flex items-center gap-1.5 mt-0.5">
                          {item.kain && (
                            <span className="text-[12px] font-ui" style={{ color: "var(--stone)" }}>
                              Kain {item.kain}
                            </span>
                          )}
                          {item.kain && item.series && <span className="text-[10px]" style={{ color: "var(--clay)" }}>·</span>}
                          {item.series && (
                            <span className="text-[11px] font-ui" style={{ color: "var(--coffee)" }}>
                              {item.series}
                            </span>
                          )}
                          {((item.kain || item.series) && showItemColor(item)) && <span className="text-[10px]" style={{ color: "var(--clay)" }}>·</span>}
                          {showItemColor(item) && (
                            <span className="flex items-center gap-1 text-[11px] font-ui" style={{ color: "var(--coffee)" }}>
                              {item.color}
                            </span>
                          )}
                          {/* Ukuran tidak berlaku untuk paket (Cover & Hanger) */}
                          {!isPaketItem(item) && (
                            <>
                              {(item.kain || item.series || showItemColor(item)) && <span className="text-[10px]" style={{ color: "var(--clay)" }}>·</span>}
                              <span className="text-[12px] font-ui" style={{ color: "var(--stone)" }}>Ukuran {item.size}</span>
                            </>
                          )}
                        </div>
                        {/* Catatan per item: hanya dari keranjang lama (field di detail produk sudah
dihapus); ditampilkan aman kalau ada, tidak dipakai lagi di alur beli. */}
                        {item.notes && (
                          <p className="text-[11px] font-ui mt-0.5" style={{ color: "var(--stone)" }}>Catatan: {item.notes}</p>
                        )}
                        {/* CYP price or fixed price */}
                        {item.create_your_price_enabled ? (
                          <CartCYPPrice item={item} index={i} updatePrice={updatePrice} />
                        ) : (
                          <p className="text-[11px] font-ui mt-0.5" style={{ color: "var(--stone)" }}>
                            Rp {item.price.toLocaleString("id-ID")} / pcs
                          </p>
                        )}
                        {/* Qty + subtotal */}
                        <div className="flex items-center justify-between mt-2">
                          <div className="inline-flex items-center gap-0 rounded-full"
                            style={{ background: "#f3f1ec", padding: "2px" }}>
                            <button onClick={() => updateQty(i, item.qty - 1)}
                              aria-label="Kurangi jumlah"
                              className="w-9 h-9 rounded-full flex items-center justify-center transition-all active:scale-90 hover:bg-white"
                              style={{ color: "#000" }}>
                              <Minus size={15} />
                            </button>
                            <span className="w-7 text-center text-[13px] font-ui font-semibold" style={{ color: "var(--espresso)" }}>
                              {item.qty}
                            </span>
                            <button onClick={() => updateQty(i, item.qty + 1)}
                              aria-label="Tambah jumlah"
                              className="w-9 h-9 rounded-full flex items-center justify-center transition-all active:scale-90 hover:bg-white"
                              style={{ color: "#000" }}>
                              <Plus size={15} />
                            </button>
                          </div>
                          <p className="text-[15px] font-ui font-semibold tabular-nums" style={{ color: "#000" }}>
                            Rp {((item.create_your_price_enabled && item.customer_price ? item.customer_price : item.price) * item.qty).toLocaleString("id-ID")}
                          </p>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>

            {items.some((i) => i.preorder) ? (
              <PreorderCartNote className="mb-5" mixed={items.some((i) => !i.preorder)} />
            ) : null}

            {/* Kode promo: ringkas ("Punya kode promo?"), sama dengan drawer keranjang di desktop */}
            <div className="mb-5 rounded-2xl bg-white px-4 py-3" style={{ border: "1px solid rgba(0,0,0,.08)" }}>
              {promoApplied ? (
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Tag size={15} style={{ color: "#000" }} />
                    <span className="text-[13px] font-ui font-semibold" style={{ color: "#000" }}>{promoCode.toUpperCase()}</span>
                    <span className="text-[12px] font-ui" style={{ color: "var(--stone)" }}>terpasang</span>
                  </div>
                  <button onClick={removePromo} className="text-[12px] font-ui underline underline-offset-2" style={{ color: "var(--stone)" }}>Hapus</button>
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
                        placeholder="Masukkan kode" aria-label="Kode promo"
                        className="flex-1 min-w-0 text-[13px] font-ui bg-transparent outline-none px-3 h-10 rounded-xl"
                        style={{ border: `1px solid ${promoError ? "#e74c3c" : "rgba(0,0,0,.18)"}`, color: "#000" }} />
                      <button onClick={applyPromo}
                        className="px-4 h-10 rounded-xl text-[12.5px] font-ui font-semibold transition-all active:scale-95 shrink-0"
                        style={{ background: "#000", color: "white" }}>
                        Pakai
                      </button>
                    </div>
                  )}
                </>
              )}
              {promoError && (
                <p className="text-[11px] font-ui mt-2" style={{ color: "#e74c3c" }}>{promoError}</p>
              )}
            </div>

            {/* Order Summary */}
            <div className="rounded-2xl bg-white p-4 sm:p-5"
              style={{ border: "1px solid rgba(0,0,0,.08)" }}>
              <div className="space-y-2.5">
                <SummaryLine label="Subtotal" value={`Rp ${subtotal.toLocaleString("id-ID")}`} />
                {promoApplied && (
                  <SummaryLine label={`Diskon (${promoCode.toUpperCase()})`} value={`- Rp ${discount.toLocaleString("id-ID")}`} valueColor="var(--gold)" />
                )}
                <SummaryLine label="Pengiriman" value="Dihitung saat checkout" />
              </div>
              <div className="h-px my-3.5" style={{ background: "rgba(0,0,0,.2)" }} />
              <div className="flex justify-between items-end">
                <span className="text-[11px] font-ui" style={{ color: "var(--stone)" }}>Total Pembayaran</span>
                <span className="text-[18px] sm:text-[20px] font-ui font-semibold" style={{ color: "var(--gold)" }}>
                  Rp {total.toLocaleString("id-ID")}
                </span>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Fixed Bottom Checkout Button */}
      {items.length > 0 && (
        <div className="md:hidden fixed bottom-[var(--mobile-nav-h)] inset-x-0 z-40">
          <CheckoutBar label={`Total ${items.reduce((s, i) => s + i.qty, 0)} barang`} total={total} onClick={checkoutAll}>Checkout</CheckoutBar>
        </div>
      )}
      {items.length > 0 && (
        <div className="max-md:hidden fixed bottom-[var(--mobile-nav-h)] inset-x-0 z-40 px-4 pb-4 pt-3" style={{ background: "linear-gradient(to top, var(--cream) 70%, transparent)" }}>
          <button onClick={checkoutAll}
            className="w-full py-3.5 rounded-xl text-[12px] tracking-[0.08em] uppercase font-ui font-semibold transition-all duration-300 active:scale-[0.98]"
            style={{ background: "var(--gold)", color: "white", boxShadow: "0 6px 20px -6px rgba(0,0,0,.4)" }}>
            Checkout — Rp {total.toLocaleString("id-ID")}
          </button>
        </div>
      )}
    </section>
  );
}

function CartCYPPrice({ item, index, updatePrice }: { item: { price: number; customer_price?: number; minimum_price?: number }; index: number; updatePrice: (index: number, price: number) => void }) {
  const currentPrice = item.customer_price || item.minimum_price || item.price;
  const minPrice = item.minimum_price || item.price;
  const [editing, setEditing] = useState(false);
  const [inputVal, setInputVal] = useState("");
  const [error, setError] = useState("");

  function handleEdit() {
    setEditing(true);
    setInputVal(String(currentPrice));
    setError("");
  }

  function handleSave() {
    const num = parseInt(inputVal.replace(/[^0-9]/g, ""), 10);
    if (isNaN(num) || num < minPrice) {
      setError(`Min. Rp ${minPrice.toLocaleString("id-ID")}`);
      return;
    }
    updatePrice(index, num);
    setEditing(false);
    setError("");
  }

  if (editing) {
    return (
      <div className="mt-0.5">
        <div className="flex items-center gap-2">
          <input type="text" value={inputVal} onChange={(e) => { setInputVal(e.target.value); setError(""); }}
            className="flex-1 px-2 py-1 text-[12px] font-ui rounded outline-none"
            style={{ background: "white", border: `1px solid ${error ? "#e74c3c" : "var(--gold)"}`, color: "var(--espresso)" }}
            autoFocus onKeyDown={(e) => e.key === "Enter" && handleSave()} />
          <button onClick={handleSave} className="text-[10px] font-ui font-semibold px-2 py-1 rounded" style={{ background: "var(--gold)", color: "white" }}>OK</button>
          <button onClick={() => setEditing(false)} className="text-[10px] font-ui px-2 py-1 rounded" style={{ border: "1px solid rgba(0,0,0,.3)" }}>Batal</button>
        </div>
        {error && <p className="text-[10px] font-ui mt-0.5" style={{ color: "#e74c3c" }}>{error}</p>}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 mt-0.5">
      <p className="text-[11px] font-ui" style={{ color: "var(--gold)" }}>
        Harga pilihanmu: Rp {currentPrice.toLocaleString("id-ID")}
      </p>
      <button onClick={handleEdit} className="text-[10px] font-ui underline" style={{ color: "var(--stone)" }}>Ubah</button>
    </div>
  );
}

function SummaryLine({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-[12px] font-ui" style={{ color: "var(--coffee)" }}>{label}</span>
      <span className="text-[12px] font-ui font-medium" style={{ color: valueColor || "var(--espresso)" }}>{value}</span>
    </div>
  );
}
