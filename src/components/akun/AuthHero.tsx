/** Kepala gelap halaman masuk/aktivasi di HP (padanan panel kiri di desktop). Tersembunyi di `lg` ke atas. */
export default function AuthHero({ title, text }: { title: string; text: string }) {
  const serif = "var(--font-cormorant), Georgia, serif";
  return (
    <div
      className="lg:hidden relative overflow-hidden px-7 pt-24 pb-16 text-white"
      style={{ background: "radial-gradient(120% 90% at 85% 0%, #3a3a3a 0%, #111 45%, #000 100%)" }}
    >
      <p className="text-[22px] tracking-[0.32em] font-medium" style={{ fontFamily: serif }}>SAMAQU</p>
      <span className="block w-10 h-px my-5 bg-white/40" />
      <p className="text-[34px] leading-[1.1] font-medium" style={{ fontFamily: serif }}>{title}</p>
      <p className="mt-3 text-sm leading-relaxed text-white/65 max-w-[30ch]">{text}</p>
    </div>
  );
}
