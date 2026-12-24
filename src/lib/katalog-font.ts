import localFont from "next/font/local";

/** Huruf katalog versi HP. `preload: false` supaya laptop dan halaman lain tidak ikut mengunduh. */
export const katalogFont = localFont({
  src: [
    { path: "../../public/fonts/plusjakartasans-regular.woff2", weight: "400", style: "normal" },
    { path: "../../public/fonts/plusjakartasans-medium.woff2", weight: "500", style: "normal" },
    { path: "../../public/fonts/plusjakartasans-semibold.woff2", weight: "600", style: "normal" },
  ],
  variable: "--font-katalog",
  display: "swap",
  preload: false,
});
