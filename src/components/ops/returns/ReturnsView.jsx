"use client";

/**
 * Menu Return — dipakai DUA dashboard:
 *   - /ops/retur       → variant="ops"   (aksen hitam/slate)
 *   - /panel-admin/retur → variant="panel" (aksen pink/rose)
 *
 * Dua tab: Tukar Size & Return. Logikanya satu; yang berbeda hanya warna aksen.
 */

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowRight,
  ArrowRightLeft,
  Clock,
  Plus,
  RotateCcw,
  Search,
  Truck,
  Wallet,
  X,
} from "lucide-react";
import { base44 } from "@/lib/ops-api";
import { resolveColorName } from "@/lib/sku";
import {
  formatTrackingTime,
  sortHistoryDesc,
  trackingRow,
  trackingSummary,
} from "@/lib/jnt/track-status";
import { formatRupiah, formatTanggalJamID, formatTanggalSingkatID } from "@/components/ops/transaksi/transaksi-format";
import { PanelDetailFooter, PanelDetailShell, PanelLacakModal } from "@/components/ops/transaksi/PanelDetailPesanan";
import { sizeRank } from "@/lib/preorder-restock";
import { useBodyScrollLock } from "@/lib/use-scroll-lock";
import { bandingkanBarang, perluDiproses, sisiTukar, statusRetur } from "@/lib/retur-tampilan";
import "./returns.css";

/**
 * Format nomor pesanan SAMAQU (SMQ-… website, CYO-… Open Order, OPS-… transaksi manual, FCH-… promo).
 * Nomor berformat ini PASTI ada di tabel `orders`, jadi tidak boleh diperlakukan sebagai
 * "pesanan manual/referensi bebas" — itu yang dulu membuat retur tersimpan tanpa order_id.
 */
const ORDER_NUMBER_FORMAT = /^(?:SMQ|CYO|OPS|FCH)-[A-Z0-9]+-[A-Z0-9]+$/i;

/** Warna ops: warna asli, atau turunan dari nama produk (tanpa teks "default"). */
const titleCaseColor = (value) =>
  String(value || "").toLowerCase().replace(/\b\w/g, (char) => char.toUpperCase());

function displayColor(color, group) {
  const raw = String(color || "").trim();
  if (raw && raw.toLowerCase() !== "default") return raw;
  const derived = resolveColorName({
    color: "",
    productName: group?.name,
    category: group?.category,
    series: group?.series,
  });
  return derived ? titleCaseColor(derived) : "-";
}

/**
 * Tanggal ringkas untuk kolom tabel. `created_at` berbentuk timestamp ISO (bukan tanggal
 * polos), jadi `formatTanggalSingkatID` mengembalikannya mentah — panjang dan tidak
 * sejajar. Di sini tanggalnya diambil dulu dalam WIB, baru diformat ("28 Okt 2026").
 */
function tanggalRingkas(value) {
  if (!value) return "-";
  const iso = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return formatTanggalSingkatID(iso);
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(d);
}

const TYPE_LABEL = { tukar_size: "Tukar Barang", return: "Return & Refund" };

/**
 * Nomor pesanan itu pendek dan tidak berspasi (SMQ-…, CYO-…, atau nomor marketplace).
 * Kolom ini memang juga bisa dipakai mencari NAMA / no. HP, jadi yang dianggap salah hanya
 * teks panjang atau teks yang memuat tanda baca alamat (":", koma, baris baru) — pola tipikal
 * blok identitas yang ditempel. Pencarian nama biasa tetap lolos tanpa peringatan.
 */
const looksLikeIdentityBlock = (value) => {
  const text = String(value || "").trim();
  if (!text) return false;
  if (/[:\n]/.test(text)) return true;
  return text.length > 40;
};

const angka = (value) => Number(String(value || "").replace(/\D/g, "")) || 0;
const urutUkuran = (stock) => Object.keys(stock || {}).sort((a, b) => sizeRank(a) - sizeRank(b) || a.localeCompare(b));
/** Isian pengganti yang dikosongkan saat admin berganti cara tukar atau memilih ulang. */
const TANPA_PENGGANTI = { replacement_variant_id: "", replacement_product_id: "", replacement_color: "", replacement_size: "", replacement_price: "" };
const ALASAN = ["Kekecilan", "Kebesaran", "Salah kirim", "Barang cacat", "Tidak cocok"];

/** Pilihan berdampingan (dua atau tiga tombol). */
function Segmen({ label, value, options, onChange }) {
  return (
    <div className="rf-segmen" role="group" aria-label={label}>
      {options.map(([key, teks]) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}>{teks}</button>
      ))}
    </div>
  );
}

/** Tombol ukuran + sisa stok. `butuh` = jumlah yang harus tersedia; 0 = stok habis tetap boleh dipilih (barang asal). */
function PilihUkuran({ stock, value, butuh = 0, kecuali = "", onChange }) {
  return (
    <div className="rf-ukuran">
      {urutUkuran(stock)
        .filter((size) => size.toUpperCase() !== String(kecuali).toUpperCase())
        .map((size) => {
          const sisa = Number(stock[size]) || 0;
          return (
            <button key={size} type="button" aria-pressed={value === size} disabled={butuh > 0 && sisa < butuh} onClick={() => onChange(size)}>
              <b>{size}</b>
              <small>{sisa <= 0 ? "habis" : butuh > sisa ? `cuma ${sisa}` : `sisa ${sisa}`}</small>
            </button>
          );
        })}
    </div>
  );
}

function Jumlah({ value, max, onChange }) {
  const qty = Number(value) || 1;
  return (
    <div className="rf-jumlah">
      <button type="button" aria-label="Kurangi jumlah" disabled={qty <= 1} onClick={() => onChange(qty - 1)}>−</button>
      <input type="text" inputMode="numeric" aria-label="Jumlah" value={value} onChange={(event) => onChange(Math.max(1, Math.min(max, angka(event.target.value) || 1)))} />
      <button type="button" aria-label="Tambah jumlah" disabled={qty >= max} onClick={() => onChange(qty + 1)}>+</button>
    </div>
  );
}

/** Kalimat selisih harga + isian harga khusus (jarang dipakai, jadi dilipat). */
function SelisihHarga({ asal, pengganti, qty, hargaAsal, hargaPengganti, onAsal, onPengganti }) {
  const dari = angka(hargaAsal) || asal;
  const jadi = angka(hargaPengganti) || pengganti;
  const selisih = (jadi - dari) * (Number(qty) || 1);
  return (
    <div className="rf-selisih">
      <p>
        {selisih === 0 ? "Harganya sama, tidak ada selisih." : selisih > 0 ? <>Lebih mahal, customer tambah <b>Rp {formatRupiah(selisih)}</b></> : <>Lebih murah, dikembalikan ke customer <b>Rp {formatRupiah(-selisih)}</b></>}
      </p>
      <small>Rp {formatRupiah(dari)} jadi Rp {formatRupiah(jadi)}{Number(qty) > 1 ? `, ${qty} barang` : ""}</small>
      <details>
        <summary>Harganya beda dari katalog?</summary>
        <div className="rf-dua">
          {onAsal ? (
            <label><span>Harga barang lama</span><input value={hargaAsal} inputMode="numeric" placeholder={formatRupiah(asal)} onChange={(event) => onAsal(event.target.value.replace(/\D/g, ""))} /></label>
          ) : null}
          <label><span>Harga pengganti</span><input value={hargaPengganti} inputMode="numeric" placeholder={formatRupiah(pengganti)} onChange={(event) => onPengganti(event.target.value.replace(/\D/g, ""))} /></label>
        </div>
      </details>
    </div>
  );
}

function Langkah({ nomor, judul, ket, children }) {
  return (
    <section className="rf-langkah">
      <header><i aria-hidden="true">{nomor}</i><div><h3>{judul}</h3>{ket ? <p>{ket}</p> : null}</div></header>
      {children}
    </section>
  );
}

/**
 * Stepper & kartu status retur untuk panel detail.
 *
 * Memakai token warna yang SAMA dengan `PanelDetailPesanan` (Detail Pesanan) supaya kedua
 * panel terlihat satu keluarga: biru #2774a8 (proses), hijau #1b7347 (selesai),
 * kuning #8a5600 (menunggu), merah #a3355f (batal/ditolak).
 */
const RETUR_LANGKAH = ["Diajukan", "Disetujui", "Diterima", "Selesai"];

const RETUR_RANK = { diajukan: 0, disetujui: 1, barang_diterima: 2, pengganti_dikirim: 2, selesai: 3 };

const RETUR_STATUS_UI = {
  diajukan: { judul: "Menunggu Persetujuan", catatan: "Retur baru diajukan, belum diproses.", nada: "kuning" },
  disetujui: { judul: "Disetujui", catatan: "Menunggu barang lama diterima di gudang.", nada: "kuning" },
  barang_diterima: { judul: "Barang Diterima", catatan: "Stok sudah diterapkan. Siap kirim pengganti.", nada: "biru" },
  pengganti_dikirim: { judul: "Pengganti Dikirim", catatan: "Paket pengganti sedang dalam perjalanan.", nada: "biru" },
  selesai: { judul: "Selesai", catatan: "Retur sudah diterima pembeli.", nada: "hijau" },
  ditolak: { judul: "Ditolak", catatan: "Pengajuan retur ditolak.", nada: "merah" },
  dibatalkan: { judul: "Dibatalkan", catatan: "Retur dibatalkan, stok dikembalikan.", nada: "merah" },
};

const RETUR_NADA_WARNA = {
  biru: { bg: "#e8f3fb", warna: "#2774a8" },
  hijau: { bg: "#e6f4ec", warna: "#1b7347" },
  kuning: { bg: "#fff3d6", warna: "#8a5600" },
  merah: { bg: "#fde8eb", warna: "#a3355f" },
};

/**
 * Picker pengganti untuk mode "Ganti series".
 *
 * Polanya SAMA dengan pemilih produk di form Transaksi (`TransaksiFormModal`):
 *   cari produk (+chip kategori) → klik PRODUK → chip SERIES → ukuran
 *
 * Grup produk = `kategori | kain | nama produk` (lihat `productGroups` di form Transaksi).
 * Ini WAJIB: di DB satu nama produk punya 7 baris produk berbeda (satu per series) —
 * `thobe-ash-grey-jiharkah`, `-imron`, `-bayati`, dst. Tanpa pengelompokan, daftarnya
 * menampilkan "Thobe Ash Grey" berulang 6–7 kali.
 *
 * `value` berisi: replacement_variant_id (`product_id||color`), replacement_product_id,
 * replacement_color, replacement_size.
 */
function SeriesReplacementPicker({ value, groups, onChange, qty, originalProductId }) {
  const [search, setSearch] = useState("");
  const [catChip, setCatChip] = useState("all");
  const [openKey, setOpenKey] = useState("");

  const selected = String(value.replacement_variant_id || "");
  const [selectedProductId, selectedColor] = selected.split("||");

  /** Grup produk: semua series dari produk yang sama digabung dalam satu entri. */
  const productGroups = useMemo(() => {
    const map = new Map();
    for (const group of groups) {
      const key = `${group.category || ""}|${group.kain || ""}|${group.name || ""}`;
      let entry = map.get(key);
      if (!entry) {
        entry = { key, name: group.name, category: group.category, kain: group.kain, variants: [] };
        map.set(key, entry);
      }
      for (const variant of group.colors) {
        entry.variants.push({ ...variant, group });
      }
    }
    return [...map.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }, [groups]);

  const categories = useMemo(() => {
    const set = new Set(productGroups.map((group) => group.category).filter(Boolean));
    return [...set].sort();
  }, [productGroups]);

  const stockOf = (variant) => {
    const map = variant.stock_efektif || variant.stock || {};
    return Object.values(map).reduce((sum, n) => sum + (Number(n) || 0), 0);
  };

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return productGroups
      .filter((group) => catChip === "all" || group.category === catChip)
      .filter((group) => {
        if (!needle) return true;
        return [group.name, group.kain, group.category, ...group.variants.map((v) => v.series_name)]
          .filter(Boolean)
          .some((text) => String(text).toLowerCase().includes(needle));
      });
  }, [productGroups, search, catChip]);

  const activeVariant = selectedProductId
    ? groups
        .flatMap((group) => group.colors)
        .find(
          (variant) =>
            variant.product_id === selectedProductId &&
            (variant.color || "default") === (selectedColor || "default"),
        ) || null
    : null;
  const activeGroup = activeVariant
    ? groups.find((group) => group.product_id === activeVariant.product_id) || null
    : null;
  const stockMap = activeVariant?.stock_efektif || activeVariant?.stock || {};

  const chooseVariant = (variant) => {
    onChange({
      replacement_variant_id: `${variant.product_id}||${variant.color || "default"}`,
      replacement_product_id: variant.product_id,
      replacement_color: variant.color || "default",
      replacement_size: "",
      replacement_price: "",
    });
    setSearch("");
  };

  const reset = () => {
    onChange(TANPA_PENGGANTI);
    setOpenKey("");
  };

  if (activeVariant && activeGroup) {
    return (
      <>
        <div className="rf-terpilih">
          <div>
            <b>{activeGroup.name}</b>
            <small>{[activeGroup.series, activeGroup.kain ? `Kain ${activeGroup.kain}` : "", displayColor(activeVariant.color, activeGroup)].filter((teks) => teks && teks !== "-").join(", ")}</small>
          </div>
          <button type="button" className="rf-tautan" onClick={reset}>Ganti</button>
        </div>
        <p className="rf-label">Ukuran pengganti</p>
        <PilihUkuran stock={stockMap} value={value.replacement_size} butuh={Number(qty) || 1} onChange={(size) => onChange({ replacement_size: size, replacement_price: "" })} />
      </>
    );
  }

  return (
    <>
      <div className="rf-cari">
        <Search size={17} aria-hidden="true" />
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cari produk pengganti" aria-label="Cari produk pengganti" />
      </div>
      {categories.length > 1 ? (
        <div className="rf-chip">
          {["all", ...categories].map((key) => (
            <button key={key} type="button" aria-pressed={catChip === key} onClick={() => setCatChip(key)}>{key === "all" ? "Semua" : key}</button>
          ))}
        </div>
      ) : null}
      <div className="rf-daftar">
        {filtered.length === 0 ? <p className="rf-kosong">Produk tidak ditemukan.</p> : null}
        {filtered.map((group) => {
          const expanded = openKey === group.key;
          // Produk asal tidak ditawarkan (jalurnya "Ukuran lain"), tapi series lain tetap.
          const seriesList = group.variants.filter((variant) => variant.product_id !== originalProductId);
          const sisa = seriesList.reduce((sum, variant) => sum + stockOf(variant), 0);
          return (
            <div key={group.key}>
              <button type="button" className="rf-baris" aria-expanded={expanded} onClick={() => setOpenKey(expanded ? "" : group.key)}>
                <span><b>{group.name}</b><small>{[group.kain ? `Kain ${group.kain}` : "", `${seriesList.length} series`].filter(Boolean).join(", ")}</small></span>
                <em className={sisa > 0 ? "" : "habis"}>{sisa > 0 ? `sisa ${sisa}` : "habis"}</em>
              </button>
              {expanded ? (
                <div className="rf-series">
                  {seriesList.map((variant) => {
                    const stok = stockOf(variant);
                    const harga = Object.values(variant.prices || {}).find((p) => Number(p) > 0) || Number(variant.price) || 0;
                    return (
                      <button key={`${variant.product_id}-${variant.color}`} type="button" disabled={stok <= 0} onClick={() => chooseVariant(variant)}>
                        <b>{variant.series_name || "Tanpa series"}</b>
                        <small>Rp {formatRupiah(harga)}</small>
                        <small>{stok > 0 ? `sisa ${stok}` : "habis"}</small>
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </>
  );
}

const STATUS_NADA = { diajukan: "tunggu", disetujui: "tunggu", barang_diterima: "jalan", pengganti_dikirim: "jalan", selesai: "beres", ditolak: "batal", dibatalkan: "batal" };

/** Satu barang di daftar: nama, series, ukuran. `baru` = barang pengganti. */
function BarangSel({ barang, qty, baru = false }) {
  return (
    <div className="rt-barang">
      <strong>{barang.nama}</strong>
      {barang.rincian ? <small>{barang.rincian}</small> : null}
      <span className={`rt-uk${baru ? " baru" : ""}`}>
        {barang.ukuran}
        {qty > 1 ? ` × ${qty}` : ""}
      </span>
    </div>
  );
}

/** Kartu retur di HP: siapa, apa jadi apa, sampai mana. Nomor retur dan resi ada di detail. */
function KartuRetur({ row, barang, onBuka }) {
  const tukar = row.type === "tukar_size";
  const beda = tukar ? Number(row.price_difference_total || 0) : 0;
  const lunas = row.price_difference_status === "settled";
  return (
    <li>
      <button type="button" onClick={onBuka}>
        <span className="rt-siapa">
          <span><b>{row.customer_name || "Tanpa nama"}</b><small>{tanggalRingkas(row.created_at)}</small></span>
          <span className={`rt-status ${STATUS_NADA[row.status] || "tunggu"}`}>{statusRetur(row)}</span>
        </span>
        {barang.map((b, i) => {
          const qty = Number(b.item.qty) || 1;
          if (!tukar) {
            return <span key={i} className="rt-apa">{b.dari.nama}<small>{[b.dari.rincian, `${b.dari.rincian ? "ukuran" : "Ukuran"} ${b.dari.ukuran}`, qty > 1 ? `${qty} barang` : ""].filter(Boolean).join(", ")}</small></span>;
          }
          const sisi = sisiTukar(b);
          return (
            <span key={i} className="rt-tukar">
              {sisi.judul || qty > 1 ? <span className="rt-apa">{[sisi.judul, qty > 1 ? `${qty} barang` : ""].filter(Boolean).join(", ")}</span> : null}
              <span className="rt-sisi"><b>{sisi.dari.besar}</b>{sisi.dari.kecil ? <small>{sisi.dari.kecil}</small> : null}</span>
              <ArrowRight size={20} role="img" aria-label="ditukar jadi" />
              <span className="rt-sisi baru"><b>{sisi.jadi.besar}</b>{sisi.jadi.kecil ? <small>{sisi.jadi.kecil}</small> : null}</span>
            </span>
          );
        })}
        {beda !== 0 ? (
          <span className={`rt-uang${lunas ? "" : " belum"}`}>{beda > 0 ? "Customer bayar" : "Dikembalikan ke customer"} <b>Rp {formatRupiah(Math.abs(beda))}</b>{lunas ? ", sudah lunas" : ", belum diselesaikan"}</span>
        ) : null}
        {!tukar ? (
          <span className={`rt-uang${!row.refund_settled_at && perluDiproses(row) ? " belum" : ""}`}>
            {row.refund_settled_at || perluDiproses(row) ? <><b>Rp {formatRupiah(row.refund_amount || 0)}</b> {row.refund_settled_at ? "sudah dikembalikan" : "belum dikembalikan"}</> : "Tidak ada uang yang dikembalikan"}
          </span>
        ) : null}
      </button>
    </li>
  );
}

export default function ReturnsView({ variant = "ops" }) {
  const isPanel = variant === "panel";
  const queryClient = useQueryClient();
  const [tab, setTab] = useState("tukar_size");
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [detail, setDetail] = useState(null);

  const { data: returns = [], isLoading } = useQuery({
    queryKey: ["returns"],
    queryFn: () => base44.entities.Return.list({ limit: 500 }),
  });

  const { data: variants = [] } = useQuery({
    queryKey: ["productVariants"],
    queryFn: () => base44.entities.ProductVariant.list(),
  });

  const counts = useMemo(
    () => ({
      tukar_size: returns.filter((row) => row.type === "tukar_size").length,
      return: returns.filter((row) => row.type === "return").length,
    }),
    [returns],
  );

  // Retur yang belum tuntas atau selisih harganya belum diselesaikan.
  const selisihBelum = (row) => Number(row.price_difference_total || 0) !== 0 && row.price_difference_status !== "settled";
  const perlu = useMemo(() => returns.filter(perluDiproses), [returns]);
  const selisih = useMemo(() => returns.filter((row) => !perluDiproses(row) && row.status === "selesai" && selisihBelum(row)), [returns]);
  const totalRefund = useMemo(
    () => returns.reduce((sum, row) => sum + (row.type === "return" && row.refund_settled_at ? Number(row.refund_amount) || 0 : 0), 0),
    [returns],
  );
  const seriesById = useMemo(() => new Map(variants.map((variant) => [String(variant.product_id), variant.series_name || ""])), [variants]);
  const seriesOf = (id) => seriesById.get(id) || "";
  const statusTab = useMemo(() => [...new Set(returns.filter((row) => row.type === tab).map(statusRetur))], [returns, tab]);

  const rows = useMemo(() => {
    const query = q.trim().toLowerCase();
    return returns
      .filter((row) => row.type === tab)
      .filter((row) => statusFilter === "all" || (statusFilter === "perlu" ? perluDiproses(row) || selisihBelum(row) : statusRetur(row) === statusFilter))
      .filter((row) =>
        query
          ? [row.return_number, row.order_number, row.customer_name, row.customer_whatsapp]
              .filter(Boolean)
              .some((value) => String(value).toLowerCase().includes(query))
          : true,
      )
      // Yang masih perlu dikerjakan di atas; urutan tanggal dari server tetap (sort stabil).
      .sort((a, b) => Number(perluDiproses(b)) - Number(perluDiproses(a)));
  }, [returns, tab, statusFilter, q]);

  const pilihTab = (kunci) => {
    setTab(kunci);
    setStatusFilter("all");
  };
  const lihatPerlu = () => {
    const antrean = perlu.length > 0 ? perlu : selisih;
    if (!antrean.some((row) => row.type === tab)) setTab(antrean[0].type);
    setQ("");
    setStatusFilter("perlu");
  };

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["returns"] });

  useEffect(() => {
    const locked = createOpen || Boolean(detail);
    if (!locked) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [createOpen, detail]);

  return (
    <>
    <div className="rt">
      <header className="rt-kepala">
        <div>
          <h1>Return</h1>
          <p>Tukar barang dan pengembalian uang customer. Stok menyesuaikan otomatis.</p>
        </div>
        <button type="button" className="rt-btn" onClick={() => setCreateOpen(true)}>
          <Plus size={17} aria-hidden="true" /> Ajukan {TYPE_LABEL[tab]}
        </button>
      </header>

      {/* Hanya muncul kalau memang ada yang harus dikerjakan. */}
      {perlu.length + selisih.length > 0 ? (
        <section className="rt-perlu" aria-label="Perlu diproses">
          <div>
            <b>{perlu.length > 0 ? `${perlu.length} retur perlu diproses` : `${selisih.length} selisih harga belum diselesaikan`}</b>
            <span>
              {perlu.length > 0
                ? [...new Set(perlu.map(statusRetur))].map((label) => `${label}: ${perlu.filter((row) => statusRetur(row) === label).length}`).join(", ")
                : "Barangnya sudah selesai ditukar, tinggal uang selisihnya."}
            </span>
          </div>
          {statusFilter !== "perlu" ? <button type="button" onClick={lihatPerlu}>Lihat</button> : null}
        </section>
      ) : null}

      <section className="rt-kartu">
        <div className="rt-bar">
          <div className="rt-tab" role="group" aria-label="Jenis retur">
            {[
              ["tukar_size", ArrowRightLeft],
              ["return", RotateCcw],
            ].map(([kunci, Ikon]) => (
              <button key={kunci} type="button" aria-pressed={tab === kunci} onClick={() => pilihTab(kunci)}>
                <Ikon size={15} aria-hidden="true" /> {TYPE_LABEL[kunci]} <em>{counts[kunci]}</em>
              </button>
            ))}
          </div>
          <div className="rt-saring">
            <div className="rt-cari">
              <Search size={15} aria-hidden="true" />
              <input value={q} onChange={(event) => setQ(event.target.value)} placeholder="Cari nama/nomor" aria-label="Cari nama customer, nomor HP, nomor retur, atau nomor pesanan" />
            </div>
            {statusTab.length > 1 || statusFilter !== "all" ? (
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="Filter status">
                <option value="all">Semua status</option>
                <option value="perlu">Perlu diproses</option>
                {statusTab.map((label) => (
                  <option key={label} value={label}>{label}</option>
                ))}
              </select>
            ) : null}
          </div>
        </div>

        {tab === "return" && totalRefund > 0 ? (
          <p className="rt-total">
            Total uang yang sudah dikembalikan: <b>Rp {formatRupiah(totalRefund)}</b>
          </p>
        ) : null}

        {isLoading ? (
          <p className="rt-kosong">Memuat retur…</p>
        ) : rows.length === 0 ? (
          <p className="rt-kosong">{q || statusFilter !== "all" ? "Tidak ada retur yang cocok. Ubah pencarian atau filternya." : `Belum ada ${TYPE_LABEL[tab].toLowerCase()}.`}</p>
        ) : (
          <>
          <ul className="rt-hp">
            {rows.map((row) => (
              <KartuRetur key={row.id} row={row} barang={(row.items || []).map((item) => ({ item, ...bandingkanBarang(item, seriesOf) }))} onBuka={() => setDetail(row)} />
            ))}
          </ul>
          <table>
            <colgroup>
              {(tab === "tukar_size" ? [17, 18, 18, 18, 13, 16] : [19, 19, 20, 24, 18]).map((lebar, i) => (
                <col key={i} style={{ width: `${lebar}%` }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th>Customer</th>
                <th>No. Retur</th>
                {tab === "tukar_size" ? (
                  <>
                    <th>Barang lama</th>
                    <th>Barang pengganti</th>
                    <th>Selisih harga</th>
                  </>
                ) : (
                  <>
                    <th>Barang</th>
                    <th>Uang dikembalikan</th>
                  </>
                )}
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const barang = (row.items || []).map((item) => ({ item, ...bandingkanBarang(item, seriesOf) }));
                const beda = Number(row.price_difference_total || 0);
                return (
                  <tr key={row.id} onClick={() => setDetail(row)}>
                    <td>
                      <strong>{row.customer_name || "Tanpa nama"}</strong>
                      <small>{row.customer_whatsapp || "-"}</small>
                    </td>
                    <td>
                      <button type="button" className="rt-buka">{row.return_number}</button>
                      <small>{tanggalRingkas(row.created_at)}</small>
                      {row.type === "tukar_size" && barang.length > 0 ? <small><b>{[...new Set(barang.map((b) => b.ganti))].join(", ")}</b></small> : null}
                    </td>
                    <td>
                      {barang.length === 0 ? "-" : barang.map((b, i) => <BarangSel key={i} barang={b.dari} qty={Number(b.item.qty) || 1} />)}
                    </td>
                    {row.type === "tukar_size" ? (
                      <>
                        <td>
                          {barang.length === 0 ? "-" : barang.map((b, i) => <BarangSel key={i} barang={b.jadi} qty={Number(b.item.qty) || 1} baru />)}
                        </td>
                        <td>
                          {beda === 0 ? (
                            <small>Tidak ada</small>
                          ) : (
                            <>
                              <strong>Rp {formatRupiah(Math.abs(beda))}</strong>
                              <small>{beda > 0 ? "Dibayar customer" : "Dikembalikan ke customer"}</small>
                              <small className={row.price_difference_status === "settled" ? undefined : "belum"}>{row.price_difference_status === "settled" ? "Sudah lunas" : "Belum diselesaikan"}</small>
                            </>
                          )}
                        </td>
                      </>
                    ) : (
                      <td>
                        <strong>Rp {formatRupiah(row.refund_amount || 0)}</strong>
                        <small className={!row.refund_settled_at && perluDiproses(row) ? "belum" : undefined}>
                          {row.refund_settled_at ? "Sudah dikembalikan" : perluDiproses(row) ? "Belum dikembalikan" : "Tidak ada pengembalian"}
                        </small>
                        {row.reason ? <small>{row.reason}</small> : null}
                      </td>
                    )}
                    <td>
                      <span className={`rt-status ${STATUS_NADA[row.status] || "tunggu"}`}>{statusRetur(row)}</span>
                      {row.shipping_out_awb ? <small className="utuh">Resi {row.shipping_out_awb}</small> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </>
        )}
      </section>
    </div>

      {createOpen ? (
        <CreateReturnDrawer
          type={tab}
          variants={variants}
          onClose={() => setCreateOpen(false)}
          onCreated={(created) => {
            setCreateOpen(false);
            refresh();
            setDetail(created);
          }}
        />
      ) : null}

      {detail ? (
        <ReturnDetailDrawer
          record={detail}
          isPanel={isPanel}
          onClose={() => setDetail(null)}
          onChanged={(updated) => {
            setDetail(updated);
            refresh();
          }}
          onDeleted={() => {
            setDetail(null);
            refresh();
          }}
        />
      ) : null}
    </>
  );
}

/* ───────────────────────── Create drawer ───────────────────────── */

function CreateReturnDrawer({ type, variants, onClose, onCreated }) {
  const isExchange = type === "tukar_size";
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState(null);
  const [orderBusy, setOrderBusy] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState({});
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [shippingIn, setShippingIn] = useState("");
  const [shippingOut, setShippingOut] = useState("");
  const [shippingPaid, setShippingPaid] = useState("unpaid");
  const [refundAmount, setRefundAmount] = useState("");
  const [refundMethod, setRefundMethod] = useState("");
  const [saving, setSaving] = useState(false);
  const [orders, setOrders] = useState([]);
  const [ordersBusy, setOrdersBusy] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(true);
  const [notFound, setNotFound] = useState("");
  const [manual, setManual] = useState(false);
  const [manualCustomer, setManualCustomer] = useState("");
  const [manualWhatsapp, setManualWhatsapp] = useState("");
  const [manualAddress, setManualAddress] = useState("");
  const [manualCity, setManualCity] = useState("");
  const [manualKecamatan, setManualKecamatan] = useState("");
  const [manualPostal, setManualPostal] = useState("");
  const [manualItems, setManualItems] = useState([]);

  const stockMapOf = (productId, color) => {
    const entry = (variants || []).find(
      (variant) => variant.product_id === productId && (variant.color || "default") === (color || "default"),
    );
    return entry?.stock_efektif || entry?.stock || {};
  };

  const priceOf = (productId, color, size) => {
    const entry = (variants || []).find(
      (variant) => variant.product_id === productId && (variant.color || "default") === (color || "default"),
    );
    return Number(entry?.prices?.[size]) || Number(entry?.price) || 0;
  };

  const variantOf = (variantId) => (variants || []).find((variant) => variant.id === variantId) || null;

  /**
   * Picker produk pengganti (tukar series). Memakai sumber data yang SAMA dengan picker
   * produk asal (`variants` dari /api/ops/product-variants), jadi tidak ada query kedua.
   * `replacement_variant_id` disimpan sebagai `product_id||color` agar konsisten dengan
   * cara picker manual menyimpan `variant_id`.
   */
  const replacementVariantOf = (replacementKey) => {
    const [productId, color] = String(replacementKey || "").split("||");
    if (!productId) return null;
    return (
      (variants || []).find(
        (variant) => variant.product_id === productId && (variant.color || "default") === (color || "default"),
      ) || null
    );
  };

  /** Apakah hasil tukar ini mengganti produk (bukan hanya ukuran pada produk yang sama). */
  const isSeriesSwap = (value) => Boolean(value?.replacement_product_id);

  /**
   * Ongkir J&T untuk pengganti. `status` menjelaskan kondisi hitungan supaya admin tidak
   * menerima angka 0 tanpa keterangan ketika alamat/kecamatan belum lengkap.
   */
  const [ongkirState, setOngkirState] = useState({ status: "idle", message: "", grams: 0 });

  /** Stok efektif untuk satu baris variant (produk + warna tertentu). */
  const replacementStockMap = (replacementKey) => {
    const entry = replacementVariantOf(replacementKey);
    return entry?.stock_efektif || entry?.stock || {};
  };

  /** Harga katalog ukuran tertentu dari baris variant pengganti. */
  const replacementPriceOf = (replacementKey, size) => {
    const entry = replacementVariantOf(replacementKey);
    return Number(entry?.prices?.[size]) || Number(entry?.price) || 0;
  };

  const productGroups = useMemo(() => {
    const groups = new Map();
    for (const variant of variants || []) {
      const productId = String(variant.product_id || "");
      if (!productId) continue;
      if (!groups.has(productId)) {
        groups.set(productId, {
          product_id: productId,
          name: variant.product_name || productId,
          category: variant.category || "",
          kain: variant.jenis_kain_name || "",
          series: variant.series_name || "",
          colors: [],
          stockTotal: 0,
        });
      }
      const group = groups.get(productId);
      group.colors.push(variant);
      const stockMap = variant.stock_efektif || variant.stock || {};
      group.stockTotal += Object.values(stockMap).reduce((sum, value) => sum + (Number(value) || 0), 0);
    }
    for (const group of groups.values()) {
      group.colors.sort((a, b) => String(a.color || "").localeCompare(String(b.color || "")));
    }
    return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [variants]);

  const chooseProduct = (itemKey, group) => {
    const only = group.colors.length === 1 ? group.colors[0] : null;
    updateManualItem(itemKey, {
      product_id: group.product_id,
      product_search: "",
      variant_id: only?.id || "",
      size: "",
      replacement_size: "",
      price: "",
      replacement_price: "",
    });
  };

  const chooseColor = (itemKey, variantId) => {
    updateManualItem(itemKey, {
      variant_id: variantId,
      size: "",
      replacement_size: "",
      price: "",
      replacement_price: "",
    });
  };

  const blankManualItem = () => ({
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    product_id: "",
    product_search: "",
    variant_id: "",
    size: "",
    qty: 1,
    condition: "sellable",
    replacement_size: "",
    replacement_price: "",
    replacement_variant_id: "",
    replacement_product_id: "",
    replacement_color: "",
    price: "",
    // Cara tukar per barang: "size" (ukuran lain) atau "series" (produk/series lain).
    cara: "size",
  });

  const updateManualItem = (key, patch) => {
    setManualItems((items) => items.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  };

  const removeManualItem = (key) => {
    setManualItems((items) => items.filter((item) => item.key !== key));
  };

  const addManualItem = () => {
    setManualItems((items) => [...items, blankManualItem()]);
  };

  useEffect(() => {
    let cancelled = false;
    setOrdersBusy(true);
    base44.entities.Transaction.recentOrders(60)
      .then((rows) => {
        if (!cancelled) setOrders(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {
        if (!cancelled) setOrders([]);
      })
      .finally(() => {
        if (!cancelled) setOrdersBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredOrders = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = orders.filter((row) => row.status !== "dibatalkan");
    const matched = needle
      ? list.filter((row) =>
          [row.order_number, row.customer_name, row.customer_whatsapp]
            .filter(Boolean)
            .some((value) => String(value).toLowerCase().includes(needle)),
        )
      : list;
    return matched.slice(0, 8);
  }, [orders, query]);

  /** Ketikan sekarang berformat nomor pesanan SAMAQU → wajib dicari ke DB, bukan input manual. */
  const canLookupTyped = ORDER_NUMBER_FORMAT.test(query.trim());

  const startManual = (orderNo = "") => {
    // Nomor pesanan resmi (SMQ-/CYO-/OPS-) harus dicari ke database, bukan dicatat sebagai
    // retur "tanpa pesanan asal". Tanpa penjagaan ini admin mudah menekan "Input manual" saat
    // daftar 60 pesanan terakhir belum memuat pesanannya — padahal nomornya valid.
    const candidate = String(orderNo || "").trim();
    if (ORDER_NUMBER_FORMAT.test(candidate)) {
      setOrder(null);
      setSelected({});
      setPickerOpen(false);
      setError("");
      setQuery(candidate.toUpperCase());
      setNotFound("");
      lookupOrder(candidate.toUpperCase());
      return;
    }
    setManual(true);
    setOrder(null);
    setSelected({});
    setPickerOpen(false);
    setNotFound("");
    setError("");
    if (orderNo) setQuery(orderNo);
    setManualItems((items) => (items.length > 0 ? items : [blankManualItem()]));
  };

  const selectOrder = (found) => {
    setManual(false);
    setOrder(found);
    setQuery(found.order_number || "");
    setPickerOpen(false);
    setNotFound("");
    setError("");
    const items = found.order_items || [];
    const autoSelect = items.length === 1;
    const next = {};
    for (const item of items) {
      next[item.id] = {
        checked: autoSelect,
        qty: Number(item.quantity) || 1,
        replacement_size: "",
        replacement_price: "",
        replacement_variant_id: "",
        replacement_product_id: "",
        replacement_color: "",
        condition: "sellable",
        cara: "size",
      };
    }
    setSelected(next);
  };

  /**
   * Cari satu pesanan ke database. Nomor resmi (SMQ-/CYO-/OPS-) dinormalisasi ke huruf besar
   * dan dicari LANGSUNG lewat `getOrder` (bukan dari daftar 60 pesanan terakhir), supaya
   * pesanan lama tetap ditemukan dan retur tidak tercatat "tanpa pesanan asal".
   */
  const lookupOrder = async (rawValue) => {
    const raw = String(rawValue ?? query).trim();
    const value = ORDER_NUMBER_FORMAT.test(raw) ? raw.toUpperCase() : raw;
    if (!value) return;

    const local = orders.find(
      (row) => String(row.order_number || "").toLowerCase() === value.toLowerCase() && row.status !== "dibatalkan",
    );
    if (local) {
      selectOrder(local);
      return;
    }

    setOrderBusy(true);
    setError("");
    setNotFound("");
    try {
      const found = await base44.entities.Transaction.getOrder(value);
      if (found) {
        if (found.status === "dibatalkan") {
          setOrder(null);
          setPickerOpen(false);
          setError("Pesanan yang dibatalkan tidak bisa diretur.");
          return;
        }
        selectOrder(found);
      } else {
        setOrder(null);
        setPickerOpen(false);
        setNotFound(value);
      }
    } catch {
      setOrder(null);
      setPickerOpen(false);
      setNotFound(value);
    } finally {
      setOrderBusy(false);
    }
  };

  const loadOrder = () => lookupOrder(query);

  const updateItem = (id, patch) => {
    setSelected((current) => ({ ...current, [id]: { ...current[id], ...patch } }));
  };

  const selectedItems = (order?.order_items || []).filter((item) => selected[item.id]?.checked);

  /** Stok pengganti untuk satu baris: dari produk pengganti kalau tukar series, kalau tidak produk asal. */
  const replacementStockFor = (value, productId, color) =>
    isSeriesSwap(value) ? replacementStockMap(value.replacement_variant_id) : stockMapOf(productId, color);

  const manualReady =
    manual &&
    Boolean(manualCustomer.trim()) &&
    manualItems.length > 0 &&
    manualItems.every((item) => {
      const variant = variantOf(item.variant_id);
      if (!variant || !item.size) return false;
      if (!isExchange) return true;
      const stock = Number((isSeriesSwap(item) ? replacementStockMap(item.replacement_variant_id) : variant.stock_efektif || {})[item.replacement_size]) || 0;
      const different = isSeriesSwap(item) ? Boolean(item.replacement_variant_id) : item.replacement_size !== item.size;
      return Boolean(item.replacement_size) && different && stock >= Number(item.qty);
    });

  const canSubmit = manual
    ? manualReady
    : Boolean(order) &&
      selectedItems.length > 0 &&
      selectedItems.every((item) => {
        const value = selected[item.id];
        if (!value) return false;
        if (isExchange) {
          const stock = Number(replacementStockFor(value, item.product_id, item.color)[value.replacement_size]) || 0;
          const different = isSeriesSwap(value)
            ? Boolean(value.replacement_variant_id)
            : value.replacement_size !== item.size;
          return Boolean(value.replacement_size) && different && stock >= Number(value.qty);
        }
        return true;
      });

  /** Harga katalog pengganti: dari produk pengganti kalau tukar series, kalau tidak produk asal. */
  const catalogReplacementFor = (value, productId, color, size) =>
    isSeriesSwap(value)
      ? replacementPriceOf(value.replacement_variant_id, size)
      : priceOf(productId, color, size);

  const orderDifference = selectedItems.reduce((sum, item) => {
    const value = selected[item.id];
    if (!value?.replacement_size) return sum;
    const original = Number(item.price) || 0;
    const catalogReplacement = catalogReplacementFor(value, item.product_id, item.color, value.replacement_size);
    const manualReplacement = Number(String(value.replacement_price || "").replace(/\D/g, "")) || 0;
    const replacement = manualReplacement > 0 ? manualReplacement : catalogReplacement;
    return sum + (replacement - original) * (Number(value.qty) || 1);
  }, 0);

  const manualDifference = manualItems.reduce((sum, item) => {
    const variant = variantOf(item.variant_id);
    if (!variant || !item.size || !item.replacement_size) return sum;
    const manualOriginal = Number(String(item.price || "").replace(/\D/g, "")) || 0;
    const manualReplacement = Number(String(item.replacement_price || "").replace(/\D/g, "")) || 0;
    const catalogOriginal = Number(variant.prices?.[item.size]) || Number(variant.price) || 0;
    const catalogReplacement = isSeriesSwap(item)
      ? replacementPriceOf(item.replacement_variant_id, item.replacement_size)
      : Number(variant.prices?.[item.replacement_size]) || Number(variant.price) || 0;
    const original = manualOriginal > 0 ? manualOriginal : catalogOriginal;
    const replacement = manualReplacement > 0 ? manualReplacement : catalogReplacement;
    return sum + (replacement - original) * (Number(item.qty) || 1);
  }, 0);

  const differenceTotal = manual ? manualDifference : orderDifference;

  /** Ongkir pengganti yang diketik admin (dipakai juga untuk total tagihan di ringkasan). */
  const shippingOutValue = Number(String(shippingOut || "").replace(/\D/g, "")) || 0;
  const totalTagihan = differenceTotal + shippingOutValue;

  /**
   * Hitung ongkir pengganti ke J&T (endpoint yang sama dengan drawer Transaksi).
   * Berat dihitung server dari VARIAN PENGGANTI. Alamat diambil dari pesanan asal.
   * Hasilnya hanya MENGISI kolom ongkir; admin tetap bisa mengubah manual.
   */
  const hitungOngkir = async () => {
    const destination = order
      ? { city: order.shipping_city, kecamatan: order.shipping_kecamatan }
      : { city: manualCity, kecamatan: manualKecamatan };
    if (!destination.city || !destination.kecamatan) {
      setOngkirState({ status: "error", message: "Kota dan kecamatannya belum lengkap.", grams: 0 });
      return;
    }

    const itemsForWeight = manual
      ? manualItems
          .map((item) => {
            const [replacementProductId, replacementColor] = String(item.replacement_variant_id || "").split("||");
            const productId = replacementProductId || String(item.variant_id || "").split("||")[0];
            return {
              product_id: productId,
              color: replacementProductId ? replacementColor || "default" : String(item.variant_id || "").split("||")[1] || "default",
              size: item.replacement_size,
              quantity: Number(item.qty) || 1,
            };
          })
          .filter((item) => item.product_id && item.size)
      : selectedItems
          .filter((item) => selected[item.id]?.replacement_size)
          .map((item) => {
            const value = selected[item.id];
            return {
              product_id: isSeriesSwap(value) ? value.replacement_product_id : item.product_id,
              color: isSeriesSwap(value) ? value.replacement_color || "default" : item.color || "default",
              size: value.replacement_size,
              quantity: Number(value.qty) || 1,
            };
          });

    if (itemsForWeight.length === 0) {
      setOngkirState({ status: "error", message: "Pilih ukuran pengganti dulu.", grams: 0 });
      return;
    }

    setOngkirState({ status: "loading", message: "", grams: 0 });
    try {
      /**
       * Lewat shim `base44` (`Ongkir.check`) supaya header Authorization ikut. Memakai
       * `fetch()` polos membuat endpoint ber-guard membalas 401 dan pesannya
       * ("Tidak diizinkan") terbaca seolah penolakan dari J&T.
       */
      const json = await base44.entities.Ongkir.check({
        city: destination.city,
        kecamatan: destination.kecamatan,
        items: itemsForWeight,
      });
      if (!json) {
        setOngkirState({ status: "error", message: "Gagal cek ongkir.", grams: 0 });
        return;
      }
      const options = Array.isArray(json?.data) ? json.data : [];
      if (options.length === 0) {
        setOngkirState({ status: "error", message: "Tarif J&T tidak tersedia untuk tujuan ini.", grams: json?.weight_grams || 0 });
        return;
      }
      // Pilih termurah — sama dengan kebiasaan admin saat memilih layanan.
      const cheapest = options.reduce((best, option) =>
        Number(option.cost) < Number(best.cost) ? option : best,
      );
      setShippingOut(String(Math.round(Number(cheapest.cost) || 0)));
      setOngkirState({
        status: "ok",
        message: `Tarif J&T ${cheapest.service || cheapest.description || ""}`.trim() + (json?.weight_grams ? `, berat ${json.weight_grams} gram` : ""),
        grams: Number(json?.weight_grams) || 0,
      });
    } catch (err) {
      // `call()` melempar Error berisi pesan server — tampilkan apa adanya, jangan disamarkan.
      setOngkirState({
        status: "error",
        message: err instanceof Error && err.message ? err.message : "Gagal cek ongkir. Coba lagi.",
        grams: 0,
      });
    }
  };

  const submit = async () => {
    if (!canSubmit || saving) return;
    setSaving(true);
    setError("");
    try {
      const created = await base44.entities.Return.create(
        manual
          ? {
              type,
              manual: true,
              order_number: query.trim(),
              customer_name: manualCustomer.trim(),
              customer_whatsapp: manualWhatsapp.trim(),
              shipping_address: manualAddress.trim(),
              shipping_city: manualCity.trim(),
              shipping_kecamatan: manualKecamatan.trim(),
              shipping_postal_code: manualPostal.trim(),
              reason: reason.trim(),
              notes: notes.trim(),
              shipping_in_cost: Number(String(shippingIn).replace(/\D/g, "")) || 0,
              shipping_out_cost: Number(String(shippingOut).replace(/\D/g, "")) || 0,
              shipping_payment_status: shippingPaid,
              refund_amount: type === "return" ? Number(String(refundAmount).replace(/\D/g, "")) || 0 : 0,
              refund_method: type === "return" ? refundMethod.trim() : null,
              items: manualItems.map((item) => {
                const [productId, color] = String(item.variant_id).split("||");
                const [replacementProductId, replacementColor] = String(item.replacement_variant_id || "").split("||");
                return {
                  product_id: productId,
                  color: color || "default",
                  size: item.size,
                  qty: Number(item.qty) || 1,
                  condition: item.condition === "damaged" ? "damaged" : "sellable",
                  replacement_size: isExchange ? item.replacement_size : null,
                  replacement_product_id: isExchange && replacementProductId ? replacementProductId : null,
                  replacement_color: isExchange && replacementProductId ? replacementColor || "default" : null,
                  price: Number(String(item.price || "").replace(/\D/g, "")) || 0,
                  replacement_price: Number(String(item.replacement_price || "").replace(/\D/g, "")) || 0,
                };
              }),
            }
          : {
              type,
              order_number: order.order_number,
              reason: reason.trim(),
              notes: notes.trim(),
              shipping_in_cost: Number(String(shippingIn).replace(/\D/g, "")) || 0,
              shipping_out_cost: Number(String(shippingOut).replace(/\D/g, "")) || 0,
              shipping_payment_status: shippingPaid,
              refund_amount: type === "return" ? Number(String(refundAmount).replace(/\D/g, "")) || 0 : 0,
              refund_method: type === "return" ? refundMethod.trim() : null,
              items: selectedItems.map((item) => {
                const value = selected[item.id] || {};
                return {
                  order_item_id: item.id,
                  qty: Number(value.qty) || 1,
                  condition: value.condition === "damaged" ? "damaged" : "sellable",
                  replacement_size: isExchange ? value.replacement_size : null,
                  replacement_product_id:
                    isExchange && isSeriesSwap(value) ? value.replacement_product_id : null,
                  replacement_color:
                    isExchange && isSeriesSwap(value) ? value.replacement_color || "default" : null,
                  replacement_price: isExchange
                    ? Number(String(value.replacement_price || "").replace(/\D/g, "")) || 0
                    : 0,
                };
              }),
            },
      );
      onCreated(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membuat retur");
    } finally {
      setSaving(false);
    }
  };

  const kembaliCari = () => {
    setManual(false);
    setOrder(null);
    setSelected({});
    setQuery("");
    setNotFound("");
    setError("");
    setPickerOpen(true);
  };

  /** Hal pertama yang masih kurang, supaya tombol simpan yang mati selalu ada penjelasannya. */
  const kurang = (() => {
    if (canSubmit) return "";
    if (!manual && !order) return "Pilih pesanannya dulu";
    if (manual && !manualCustomer.trim()) return "Isi nama customer";
    if (!manual && selectedItems.length === 0) return isExchange ? "Pilih barang yang mau ditukar" : "Pilih barang yang dikembalikan";
    const daftar = manual ? manualItems : selectedItems.map((item) => selected[item.id]);
    if (manual && daftar.some((item) => !item.variant_id || !item.size)) return "Pilih barang dan ukurannya";
    if (daftar.some((item) => item.cara === "series" && !item.replacement_variant_id)) return "Pilih produk penggantinya";
    if (daftar.some((item) => !item.replacement_size)) return "Pilih ukuran pengganti";
    return "Stok pengganti tidak cukup";
  })();

  /** Pilihan pengganti untuk satu barang: ukuran lain dari produk yang sama, atau produk/series lain. */
  const pilihPengganti = ({ value, productId, stock, size, qty, ubah }) => (
    <div className="rf-blok">
      <p className="rf-label">Ditukar dengan</p>
      <Segmen
        label="Cara tukar"
        value={value.cara}
        options={[["size", "Ukuran lain"], ["series", "Series/produk lain"]]}
        onChange={(cara) => cara !== value.cara && ubah({ ...TANPA_PENGGANTI, cara })}
      />
      {value.cara === "series" ? (
        <SeriesReplacementPicker value={value} groups={productGroups} qty={qty} originalProductId={productId} onChange={ubah} />
      ) : (
        <PilihUkuran stock={stock} kecuali={size} value={value.replacement_size} butuh={Number(qty) || 1} onChange={(baru) => ubah({ replacement_size: baru, replacement_price: "" })} />
      )}
    </div>
  );

  const pilihKondisi = (value, ubah) => (
    <div className="rf-blok">
      <p className="rf-label">Kondisi barang lama</p>
      <Segmen label="Kondisi barang lama" value={value} options={[["sellable", "Masih layak jual"], ["damaged", "Rusak"]]} onChange={ubah} />
    </div>
  );

  const alamat = order ? [order.shipping_address, order.shipping_kecamatan, order.shipping_city].filter(Boolean).join(", ") : "";
  const refund = angka(refundAmount);

  return (
    <DrawerShell
      title={isExchange ? "Ajukan tukar barang" : "Ajukan return dan refund"}
      onClose={onClose}
      footer={
        <>
          {order || manual ? (
            <div className="rf-total">
              {isExchange ? (
                <>
                  <span>
                    {totalTagihan > 0 ? "Ditagih ke customer" : totalTagihan < 0 ? "Dikembalikan ke customer" : "Tagihan customer"}
                    {totalTagihan !== 0 ? (
                      <small>
                        {[
                          differenceTotal ? `selisih harga ${differenceTotal < 0 ? "-" : ""}Rp ${formatRupiah(Math.abs(differenceTotal))}` : "",
                          shippingOutValue ? `ongkir Rp ${formatRupiah(shippingOutValue)}` : "",
                        ].filter(Boolean).join(", ")}
                      </small>
                    ) : null}
                  </span>
                  <b>{totalTagihan === 0 ? "Tidak ada" : `Rp ${formatRupiah(Math.abs(totalTagihan))}`}</b>
                </>
              ) : (
                <>
                  <span>Uang dikembalikan</span>
                  <b>{refund ? `Rp ${formatRupiah(refund)}` : "Belum diisi"}</b>
                </>
              )}
            </div>
          ) : null}
          {error && (order || manual) ? <p className="rf-galat" role="alert">{error}</p> : null}
          <button type="button" className="rf-simpan" onClick={submit} disabled={!canSubmit || saving}>
            {saving ? "Menyimpan…" : kurang || (isExchange ? "Ajukan tukar barang" : "Ajukan return")}
          </button>
        </>
      }
    >
      <Langkah nomor={1} judul="Pesanan" ket={order || manual ? "" : "Cari pesanan customer yang mau retur."}>
        {order ? (
          <div className="rf-terpilih">
            <div>
              <b>{order.customer_name}</b>
              <small>{[order.order_number, order.customer_whatsapp].filter(Boolean).join(", ")}</small>
              {alamat ? <small>{alamat}</small> : null}
            </div>
            <button type="button" className="rf-tautan" onClick={kembaliCari}>Ganti</button>
          </div>
        ) : manual ? (
          <div className="rf-isian">
            <div className="rf-info">
              <span>Penjualan di luar sistem, datanya diisi sendiri.</span>
              <button type="button" className="rf-tautan" onClick={kembaliCari}>Cari pesanan saja</button>
            </div>
            <label><span>Nama customer</span><input value={manualCustomer} onChange={(event) => setManualCustomer(event.target.value)} /></label>
            <label><span>Nomor WhatsApp</span><input value={manualWhatsapp} inputMode="tel" onChange={(event) => setManualWhatsapp(event.target.value)} /></label>
            <label>
              <span>Nomor pesanan <em>boleh kosong</em></span>
              <input value={query} maxLength={40} placeholder="Misal nomor dari Shopee" onChange={(event) => setQuery(event.target.value)} />
              {looksLikeIdentityBlock(query) ? <small className="ingat">Isi nomor pesanannya saja. Nama dan alamat ada kolomnya sendiri.</small> : null}
            </label>
            <label><span>Alamat <em>dibutuhkan untuk membuat resi pengganti</em></span><input value={manualAddress} onChange={(event) => setManualAddress(event.target.value)} /></label>
            <div className="rf-tiga">
              <label><span>Kecamatan</span><input value={manualKecamatan} onChange={(event) => setManualKecamatan(event.target.value)} /></label>
              <label><span>Kota</span><input value={manualCity} onChange={(event) => setManualCity(event.target.value)} /></label>
              <label><span>Kode pos</span><input value={manualPostal} inputMode="numeric" onChange={(event) => setManualPostal(event.target.value.replace(/\D/g, "").slice(0, 5))} /></label>
            </div>
          </div>
        ) : (
          <>
            <div className="rf-cari">
              <Search size={17} aria-hidden="true" />
              <input
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPickerOpen(true);
                  setNotFound("");
                }}
                onPaste={(event) => {
                  // Tempel blok identitas (nama + alamat + WA) sangat mudah terjadi; ambil nomor pesanannya saja.
                  const found = (event.clipboardData?.getData("text") || "").match(/\b(?:SMQ|CYO|OPS|FCH)-\d{8}-\d+\b/i);
                  if (found) {
                    event.preventDefault();
                    setQuery(found[0].toUpperCase());
                    setPickerOpen(true);
                    setNotFound("");
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    loadOrder();
                  }
                }}
                placeholder="Nama, nomor HP, atau nomor pesanan"
                aria-label="Cari pesanan"
              />
            </div>
            {looksLikeIdentityBlock(query) ? <p className="rf-galat">Tulis nama, nomor HP, atau nomor pesanannya saja.</p> : null}
            {error ? <p className="rf-galat" role="alert">{error}</p> : null}
            {notFound ? <p className="rf-galat" role="alert">Pesanan {notFound} tidak ditemukan. Cek lagi nomornya.</p> : null}

            {pickerOpen || notFound ? (
              <div className="rf-daftar">
                <p className="rf-judul">{query.trim() ? "Hasil pencarian" : "Pesanan terbaru"}</p>
                {ordersBusy || orderBusy ? <p className="rf-kosong">Memuat pesanan…</p> : null}
                {!ordersBusy && !orderBusy && filteredOrders.length === 0 ? (
                  <div className="rf-kosong">
                    Tidak ada di 60 pesanan terakhir.
                    {canLookupTyped ? <button type="button" className="rf-kedua" onClick={() => lookupOrder(query)}>Cari di semua pesanan</button> : " Untuk pesanan lama, ketik nomor pesanannya lengkap."}
                  </div>
                ) : null}
                {filteredOrders.map((row) => {
                  const barang = row.order_items || [];
                  return (
                    <button key={row.order_number} type="button" className="rf-baris" onClick={() => selectOrder(row)}>
                      <span>
                        <b>{row.customer_name}</b>
                        <small>{[row.order_number, row.customer_whatsapp].filter(Boolean).join(", ")}</small>
                        {barang[0] ? <small>{barang[0].product_name}{barang[0].size ? ` ukuran ${barang[0].size}` : ""}{barang.length > 1 ? `, +${barang.length - 1} lainnya` : ""}</small> : null}
                      </span>
                      <em className="habis">{tanggalRingkas(row.created_at)}</em>
                    </button>
                  );
                })}
              </div>
            ) : null}
            {!canLookupTyped ? (
              <button type="button" className="rf-tautan rf-manual" onClick={() => startManual(query.trim())}>Belinya di luar sistem? Isi data sendiri</button>
            ) : null}
          </>
        )}
      </Langkah>

      {order ? (
        <Langkah nomor={2} judul={isExchange ? "Barang yang ditukar" : "Barang yang dikembalikan"} ket={(order.order_items || []).length > 1 ? "Pilih satu atau lebih." : ""}>
          {(order.order_items || []).map((item) => {
            const value = selected[item.id];
            if (!value) return null;
            const ubah = (patch) => updateItem(item.id, patch);
            return (
              <div key={item.id} className={`rf-barang${value.checked ? " on" : ""}`}>
                <label className="rf-centang">
                  <input type="checkbox" checked={value.checked} onChange={(event) => ubah({ checked: event.target.checked })} />
                  <span>
                    <b>{item.product_name}</b>
                    <small>{[item.series, item.color && item.color !== "default" ? item.color : "", item.size ? `ukuran ${item.size}` : ""].filter(Boolean).join(", ")}</small>
                  </span>
                  <em>Rp {formatRupiah(item.price)}</em>
                </label>
                {value.checked ? (
                  <>
                    {item.quantity > 1 ? (
                      <div className="rf-blok sebaris">
                        <p className="rf-label">Jumlah <small>dari {item.quantity}</small></p>
                        <Jumlah value={value.qty} max={item.quantity} onChange={(qty) => ubah({ qty })} />
                      </div>
                    ) : null}
                    {isExchange ? pilihPengganti({ value, productId: item.product_id, stock: stockMapOf(item.product_id, item.color), size: item.size, qty: value.qty, ubah }) : null}
                    {isExchange && value.replacement_size ? (
                      <SelisihHarga
                        asal={Number(item.price) || 0}
                        pengganti={catalogReplacementFor(value, item.product_id, item.color, value.replacement_size)}
                        qty={value.qty}
                        hargaPengganti={value.replacement_price}
                        onPengganti={(replacement_price) => ubah({ replacement_price })}
                      />
                    ) : null}
                    {pilihKondisi(value.condition, (condition) => ubah({ condition }))}
                  </>
                ) : null}
              </div>
            );
          })}
        </Langkah>
      ) : null}

      {manual ? (
        <Langkah nomor={2} judul={isExchange ? "Barang yang ditukar" : "Barang yang dikembalikan"}>
          {manualItems.map((item) => {
            const group = item.product_id ? productGroups.find((option) => option.product_id === item.product_id) : null;
            const variant = variantOf(item.variant_id);
            const stock = variant?.stock_efektif || variant?.stock || {};
            const ubah = (patch) => updateManualItem(item.key, patch);
            const needle = String(item.product_search || "").trim().toLowerCase();
            const visibleGroups = productGroups
              .filter((option) => !needle || [option.name, option.kain, option.category, option.series, ...option.colors.map((color) => color.color)].filter(Boolean).some((value) => String(value).toLowerCase().includes(needle)))
              .slice(0, 6);
            return (
              <div key={item.key} className="rf-barang on">
                {group ? (
                  <div className="rf-terpilih">
                    <div><b>{group.name}</b><small>{[group.series, group.kain ? `Kain ${group.kain}` : ""].filter(Boolean).join(", ")}</small></div>
                    <button type="button" className="rf-tautan" onClick={() => ubah({ ...TANPA_PENGGANTI, product_id: "", product_search: "", variant_id: "", size: "" })}>Ganti</button>
                  </div>
                ) : (
                  <>
                    <div className="rf-cari">
                      <Search size={17} aria-hidden="true" />
                      <input value={item.product_search || ""} onChange={(event) => ubah({ product_search: event.target.value })} placeholder="Cari barang yang dibeli customer" aria-label="Cari barang" />
                    </div>
                    <div className="rf-daftar">
                      {visibleGroups.length === 0 ? <p className="rf-kosong">{productGroups.length === 0 ? "Memuat daftar produk…" : "Produk tidak ditemukan. Coba kata lain."}</p> : null}
                      {visibleGroups.map((option) => (
                        <button key={option.product_id} type="button" className="rf-baris" onClick={() => chooseProduct(item.key, option)}>
                          <span><b>{option.name}</b><small>{[option.series, option.kain ? `Kain ${option.kain}` : ""].filter(Boolean).join(", ")}</small></span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {group && group.colors.length > 1 ? (
                  <div className="rf-blok">
                    <p className="rf-label">Warna</p>
                    <div className="rf-chip">
                      {group.colors.map((pilihan) => (
                        <button key={pilihan.id} type="button" aria-pressed={item.variant_id === pilihan.id} onClick={() => chooseColor(item.key, pilihan.id)}>{displayColor(pilihan.color, group)}</button>
                      ))}
                    </div>
                  </div>
                ) : null}
                {variant ? (
                  <>
                    <div className="rf-blok">
                      <p className="rf-label">Ukuran yang dibeli</p>
                      {/* Stok habis tetap bisa dipilih: barangnya memang sudah terjual. */}
                      <PilihUkuran stock={stock} value={item.size} onChange={(size) => ubah({ size, price: "", replacement_size: "", replacement_price: "" })} />
                    </div>
                    <div className="rf-blok sebaris">
                      <p className="rf-label">Jumlah</p>
                      <Jumlah value={item.qty} max={999} onChange={(qty) => ubah({ qty })} />
                    </div>
                  </>
                ) : null}
                {isExchange && variant && item.size ? pilihPengganti({ value: item, productId: item.product_id, stock, size: item.size, qty: item.qty, ubah }) : null}
                {isExchange && variant && item.size && item.replacement_size ? (
                  <SelisihHarga
                    asal={Number(variant.prices?.[item.size]) || Number(variant.price) || 0}
                    pengganti={isSeriesSwap(item) ? replacementPriceOf(item.replacement_variant_id, item.replacement_size) : Number(variant.prices?.[item.replacement_size]) || Number(variant.price) || 0}
                    qty={item.qty}
                    hargaAsal={item.price}
                    hargaPengganti={item.replacement_price}
                    onAsal={(price) => ubah({ price })}
                    onPengganti={(replacement_price) => ubah({ replacement_price })}
                  />
                ) : null}
                {variant ? pilihKondisi(item.condition, (condition) => ubah({ condition })) : null}
                {manualItems.length > 1 ? <button type="button" className="rf-tautan bahaya" onClick={() => removeManualItem(item.key)}>Hapus barang ini</button> : null}
              </div>
            );
          })}
          <button type="button" className="rf-kedua" onClick={addManualItem}><Plus size={16} aria-hidden="true" /> Tambah barang lain</button>
        </Langkah>
      ) : null}

      {order || manual ? (
        <Langkah nomor={3} judul={isExchange ? "Ongkir dan alasan" : "Refund dan alasan"}>
          <div className="rf-isian">
            {isExchange ? (
              <label>
                <span>Ongkir kirim pengganti <em>ditagih ke customer</em></span>
                <span className="rf-sejajar">
                  <input value={shippingOut} inputMode="numeric" placeholder="0" onChange={(event) => setShippingOut(event.target.value)} />
                  <button type="button" className="rf-kedua" disabled={ongkirState.status === "loading"} onClick={hitungOngkir}>{ongkirState.status === "loading" ? "Menghitung…" : "Hitung otomatis"}</button>
                </span>
                {ongkirState.message ? <small className={ongkirState.status === "error" ? "salah" : ""}>{ongkirState.message}</small> : null}
              </label>
            ) : (
              <div className="rf-dua">
                <label><span>Uang dikembalikan</span><input value={refundAmount} inputMode="numeric" placeholder="0" onChange={(event) => setRefundAmount(event.target.value)} /></label>
                <label><span>Lewat</span><input value={refundMethod} placeholder="Misal transfer BCA" onChange={(event) => setRefundMethod(event.target.value)} /></label>
              </div>
            )}
            <div>
              <span className="rf-label">Ongkir sudah dibayar customer?</span>
              <Segmen label="Ongkir sudah dibayar customer?" value={shippingPaid} options={[["unpaid", "Belum"], ["paid", "Sudah"]]} onChange={setShippingPaid} />
            </div>
            <div>
              <span className="rf-label">Alasan</span>
              <div className="rf-chip">
                {ALASAN.map((teks) => <button key={teks} type="button" aria-pressed={reason === teks} onClick={() => setReason(reason === teks ? "" : teks)}>{teks}</button>)}
              </div>
              <input value={ALASAN.includes(reason) ? "" : reason} placeholder="Atau tulis alasan lain" aria-label="Alasan" onChange={(event) => setReason(event.target.value)} />
            </div>
            <details className="rf-lain">
              <summary>Tambah catatan atau ongkir kirim balik</summary>
              <label><span>Ongkir customer kirim balik <em>tidak ikut ditagih</em></span><input value={shippingIn} inputMode="numeric" placeholder="0" onChange={(event) => setShippingIn(event.target.value)} /></label>
              {!isExchange ? <label><span>Ongkir kirim ke customer</span><input value={shippingOut} inputMode="numeric" placeholder="0" onChange={(event) => setShippingOut(event.target.value)} /></label> : null}
              <label><span>Catatan</span><textarea rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
            </details>
          </div>
          <p className="rf-info">Stok baru berubah setelah barang lama diterima di gudang.</p>
        </Langkah>
      ) : null}
    </DrawerShell>
  );
}

/* ───────────────────────── Detail drawer ───────────────────────── */

function ReturnDetailDrawer({ record, isPanel, onClose, onChanged, onDeleted }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [editing, setEditing] = useState(false);
  const [shippingIn, setShippingIn] = useState(String(record.shipping_in_cost || ""));
  const [shippingOut, setShippingOut] = useState(String(record.shipping_out_cost || ""));
  const [shippingPaid, setShippingPaid] = useState(record.shipping_payment_status || "unpaid");
  const [inAwb, setInAwb] = useState(record.shipping_in_awb || "");
  const [refundAmount, setRefundAmount] = useState(String(record.refund_amount || ""));
  const [refundMethod, setRefundMethod] = useState(record.refund_method || "");
  const [refundStatus, setRefundStatus] = useState(record.refund_status || "");
  const [addr, setAddr] = useState(record.shipping_address || "");
  const [city, setCity] = useState(record.shipping_city || "");
  const [kec, setKec] = useState(record.shipping_kecamatan || "");
  const [postal, setPostal] = useState(record.shipping_postal_code || "");
  /** Hasil lacak J&T; null = masih dimuat. */
  const [trackInfo, setTrackInfo] = useState(null);
  const [trackOpened, setTrackOpened] = useState(false);
  /** Pop-up "Lacak Pengiriman" — komponen bersama `PanelLacakModal`, sama dengan transaksi. */
  const [trackModal, setTrackModal] = useState(false);

  /**
   * Baris riwayat memakai helper BERSAMA `src/lib/jnt/track-status.ts` — bukan format sendiri.
   * Urutan terbaru di atas, dan label situs (DPK_GATEWAY → "Gateway Depok (DPK_GATEWAY)")
   * sama persis dengan yang tampil di detail transaksi.
   */
  const trackRows = trackOpened ? sortHistoryDesc(trackInfo?.history || []).map(trackingRow) : [];
  const trackSummary = trackOpened ? trackingSummary(trackInfo?.history || []) : null;

  const isExchange = record.type === "tukar_size";
  const final = ["selesai", "ditolak", "dibatalkan"].includes(record.status);

  /** Judul/nada/ikon kartu status — satu sumber, dipakai stepper & header. */
  const returStatus = RETUR_STATUS_UI[record.status] || RETUR_STATUS_UI.diajukan;
  const returNada = returStatus.nada;
  const returIkon = RETUR_NADA_WARNA[returNada] || RETUR_NADA_WARNA.biru;
  const returIkonBg = returIkon.bg;
  const returIkonWarna = returIkon.warna;
  const returLevel = RETUR_RANK[record.status] ?? 0;
  const itemsQty = (record.items || []).reduce((sum, item) => sum + (Number(item.qty) || 0), 0);

  const run = async (action, label) => {
    setBusy(action);
    setError("");
    try {
      const updated = await base44.entities.Return.update(record.return_number, action);
      onChanged(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Gagal ${label}`);
    } finally {
      setBusy("");
    }
  };

  /** Pembatalan menyebut bahwa stok dibalik & resi pengganti di-void lebih dulu (perilaku server). */
  const cancelReturn = async () => {
    const ok = window.confirm(
      "Batalkan retur ini?\n\nStok yang sudah diterapkan akan dibalik, dan resi J&T pengganti (kalau ada) akan di-void lebih dulu.",
    );
    if (!ok) return;
    await run("cancel", "membatalkan");
  };

  const settleDifference = async () => {
    setBusy("settle");
    setError("");
    try {
      const updated = await base44.entities.Return.update(record.return_number, "settle_difference", {
        method: "manual",
      });
      onChanged(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan selisih harga");
    } finally {
      setBusy("");
    }
  };

  /** Tandai tagihan (selisih + ongkir pengganti) lunas. */
  const settleBilling = async () => {
    setBusy("settle_billing");
    setError("");
    try {
      const updated = await base44.entities.Return.update(record.return_number, "settle_billing");
      onChanged(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan status tagihan");
    } finally {
      setBusy("");
    }
  };

  /** Buka lagi tagihan yang sudah ditandai lunas (salah tekan). */
  const reopenBilling = async () => {
    setBusy("reopen_billing");
    setError("");
    try {
      const updated = await base44.entities.Return.update(record.return_number, "reopen_billing");
      onChanged(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membuka status tagihan");
    } finally {
      setBusy("");
    }
  };

  /**
   * Lacak resi pengganti langsung ke J&T (baca-saja). Sama seperti tombol Lacak di drawer
   * transaksi: tidak menulis apa pun ke database.
   */
  const muatLacak = async () => {
    setTrackOpened(true);
    try {
      // Lewat shim `base44` supaya header Authorization ikut terkirim (kalau tidak: 401).
      const result = await base44.entities.Return.action(record.return_number, "track");
      if (result?.error) {
        setTrackInfo({ error: result.error });
      } else {
        setTrackInfo({ detail: result?.detail || null, history: result?.history || [] });
      }
    } catch (err) {
      setTrackInfo({ error: err instanceof Error ? err.message : "Gagal melacak resi." });
    }
  };

  const trackReturn = async () => {
    setBusy("track");
    setTrackModal(true);
    await muatLacak();
    setBusy("");
  };

  // Status terbaru langsung dimuat saat detail dibuka, tanpa menunggu tombol Lacak.
  useEffect(() => {
    if (record.shipping_out_awb) void muatLacak();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record.return_number, record.shipping_out_awb]);

  /**
   * Aksi retur yang tidak mengubah record lewat PATCH biasa (kirim WA tagihan).
   * Lewat shim `base44` supaya header Authorization ikut — kalau tidak, endpoint ber-guard
   * membalas 401 dan pesannya terbaca seolah kesalahan dari layanan lain.
   */
  const sendBilling = async () => {
    setBusy("send_billing");
    setError("");
    try {
      await base44.entities.Return.action(record.return_number, "send_billing");
      const fresh = await base44.entities.Return.get(record.return_number).catch(() => null);
      if (fresh) onChanged(fresh);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengirim tagihan");
    } finally {
      setBusy("");
    }
  };

  const deleteReturn = async () => {
    const ok = window.confirm(
      "Hapus permanen retur ini?\n\nStok yang sudah diterapkan akan dibalik dulu. Tindakan ini tidak bisa dibatalkan.",
    );
    if (!ok) return;
    setBusy("delete");
    setError("");
    try {
      await base44.entities.Return.remove(record.return_number);
      onDeleted?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menghapus retur");
    } finally {
      setBusy("");
    }
  };

  const settleRefund = async () => {
    setBusy("refund");
    setError("");
    try {
      const updated = await base44.entities.Return.update(record.return_number, "settle_refund");
      onChanged(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menandai refund");
    } finally {
      setBusy("");
    }
  };

  const saveSettings = async () => {
    setBusy("update");
    setError("");
    try {
      const updated = await base44.entities.Return.update(record.return_number, "update", {
        shipping_in_cost: Number(String(shippingIn).replace(/\D/g, "")) || 0,
        shipping_out_cost: Number(String(shippingOut).replace(/\D/g, "")) || 0,
        shipping_payment_status: shippingPaid,
        shipping_in_awb: inAwb,
        refund_amount: Number(String(refundAmount).replace(/\D/g, "")) || 0,
        refund_method: refundMethod,
        refund_status: refundStatus,
        ...(!record.order_id && (addr || city || kec || postal)
          ? {
              shipping_address: addr,
              shipping_city: city,
              shipping_kecamatan: kec,
              shipping_postal_code: postal,
            }
          : {}),
      });
      onChanged(updated);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan");
    } finally {
      setBusy("");
    }
  };

  const createResi = async () => {
    setBusy("resi");
    setError("");
    try {
      const result = await base44.entities.Return.createResi(record.return_number);
      onChanged(result.item);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membuat resi");
    } finally {
      setBusy("");
    }
  };

  const copy = async (value, key) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setTimeout(() => setCopied(""), 1400);
    } catch {
      /* abaikan */
    }
  };

  const openLabel = () => {
    if (!record.shipping_out_awb) return;
    const labelBase = window.location.pathname.startsWith("/panel-admin") ? "/panel-admin/label" : "/admin/label";
    window.open(`${labelBase}/${encodeURIComponent(record.return_number)}`, "_blank", "noopener,noreferrer");
  };

  return (
    <PanelDetailShell open onClose={onClose} tema={isPanel ? "warna" : "mono"}>
      <div className="dp-wrap">
        {/* 1. Header gradasi — sama dengan Detail Pesanan. */}
        <div className="dp-header">
          <div className="dp-header-txt">
            <span className="dp-sumber">{TYPE_LABEL[record.type]}</span>
            <h1 className="dp-judul">Detail Retur</h1>
          </div>
          <button type="button" className="dp-tutup" onClick={onClose} aria-label="Tutup">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div className="dp-isi">
          {/* 2. Kartu status + stepper 4 langkah (diilhami stepper Detail Pesanan). */}
          <section className={`dp-kartu dp-status-kartu nada-${returNada}`}>
            <div className="dp-status">
              <div className="dp-status-kiri">
                <div className="dp-status-ikon" style={{ background: returIkonBg, color: returIkonWarna }}>
                  <ArrowRightLeft size={16} strokeWidth={2.2} />
                </div>
                <div className="dp-status-teks">
                  <span className="dp-status-judul">{returStatus.judul}</span>
                  <span className="dp-status-catatan">{returStatus.catatan}</span>
                </div>
              </div>
              {Number(record.total_tagihan) ? (
                <span className="dp-hitung">
                  {Number(record.total_tagihan) > 0 ? "+" : "-"}
                  {formatRupiah(Math.abs(Number(record.total_tagihan)))}
                </span>
              ) : null}
            </div>

            {record.status !== "dibatalkan" && record.status !== "ditolak" ? (
              <div className="dp-langkah">
                <span className="dp-langkah-garis" aria-hidden="true">
                  <span
                    className="dp-langkah-garis-isi"
                    style={{ width: `${Math.min(100, (returLevel / (RETUR_LANGKAH.length - 1)) * 100)}%` }}
                  />
                </span>
                {RETUR_LANGKAH.map((label, index) => (
                  <div
                    key={label}
                    className={`dp-langkah-item${index < returLevel || record.status === "selesai" ? " lewat" : ""}${index === returLevel && record.status !== "selesai" ? " aktif" : ""}`}
                  >
                    <span className="dp-langkah-dot">
                      {index < returLevel || record.status === "selesai" ? (
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M4 12.5l5 5L20 6.5" />
                        </svg>
                      ) : null}
                    </span>
                    <span className="dp-langkah-label">{label}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </section>

          {/* 3. Informasi Pengiriman Pengganti + Lacak (modal bersama Detail Pesanan). */}
          <section className="dp-kartu">
            <div className="dp-kepala">
              <div className="dp-kepala-kiri">
                <span className="dp-kepala-ikon">
                  <Truck size={14} strokeWidth={2} />
                </span>
                <span className="dp-kepala-judul">Informasi Pengiriman</span>
              </div>
              <div className="dp-lencana-grup">
                <span className="dp-lencana kurir">J&amp;T Express</span>
                {record.shipping_out_service ? (
                  <span className="dp-lencana layanan">{record.shipping_out_service}</span>
                ) : null}
              </div>
            </div>

            <div className="dp-baris">
              <span className="dp-baris-ikon">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M4 7v10M8 7v10M12 7v10M16 7v10M20 7v10" />
                </svg>
              </span>
              <span className="dp-baris-label">Nomor Resi</span>
              <span className={`dp-baris-nilai${record.shipping_out_awb ? "" : " kosong"}`}>
                {record.shipping_out_awb || "Belum dibuat"}
              </span>
              <span className="dp-baris-aksi">
                <button
                  type="button"
                  className="dp-mini"
                  onClick={trackReturn}
                  disabled={!record.shipping_out_awb || busy === "track"}
                >
                  Lacak
                </button>
              </span>
            </div>

            <div className="dp-baris">
              <span className="dp-baris-ikon">
                <Truck size={13} strokeWidth={2} />
              </span>
              <span className="dp-baris-label">Status Terbaru</span>
              <span className={`dp-baris-nilai${trackSummary?.status ? "" : " kosong"}`}>
                {trackSummary?.status ||
                  (!record.shipping_out_awb ? "Menunggu resi dibuat" : !trackInfo ? "Mengecek ke J&T…" : trackInfo.error ? "Gagal dicek, tekan Lacak untuk coba lagi" : "Belum ada riwayat")}
                {trackSummary?.updatedAt ? (
                  <span className="dp-baris-sub">{formatTrackingTime(trackSummary.updatedAt)}</span>
                ) : null}
              </span>
            </div>

            <div className="dp-baris">
              <span className="dp-baris-ikon">
                <Wallet size={13} strokeWidth={2} />
              </span>
              <span className="dp-baris-label">Ongkir Pengganti</span>
              <span className="dp-baris-nilai">Rp {formatRupiah(Number(record.shipping_out_cost) || 0)}</span>
            </div>
          </section>

          {/* 4. Alamat Pengiriman — sama bentuknya dengan kartu Alamat pada Detail Pesanan. */}
          <section className="dp-kartu">
            <div className="dp-kepala">
              <div className="dp-kepala-kiri">
                <span className="dp-kepala-ikon pink">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z" />
                    <circle cx="12" cy="10" r="2.6" />
                  </svg>
                </span>
                <span className="dp-kepala-judul">Alamat Pengiriman</span>
              </div>
              {record.customer_whatsapp ? (
                <button
                  type="button"
                  className="dp-mini"
                  onClick={() => {
                    const nomor = String(record.customer_whatsapp).replace(/\D/g, "").replace(/^0/, "62");
                    window.open(`https://wa.me/${nomor}`, "_blank", "noopener,noreferrer");
                  }}
                >
                  WhatsApp
                </button>
              ) : null}
            </div>
            <p className="dp-catatan" style={{ color: "#24324a", fontWeight: 900 }}>
              {record.customer_name || "-"}
              {record.customer_whatsapp ? ` · ${record.customer_whatsapp}` : ""}
            </p>
            <p className="dp-catatan">
              {(() => {
                const own = [record.shipping_address, record.shipping_kecamatan, record.shipping_city, record.shipping_postal_code]
                  .filter(Boolean)
                  .join(", ");
                if (own) return own;
                // Retur dari pesanan memakai alamat pesanan asal (server menyertakannya sebagai `order_address`).
                const oa = record.order_address;
                const fromOrder = oa
                  ? [oa.shipping_address, oa.shipping_kecamatan, oa.shipping_city, oa.shipping_postal_code].filter(Boolean).join(", ")
                  : "";
                return fromOrder ? `${fromOrder} (alamat dari pesanan ${record.order_number})` : "Alamat belum diisi.";
              })()}
            </p>
            {record.reason ? <p className="dp-catatan">Alasan: {record.reason}</p> : null}
          </section>

          {/* 5. Informasi Produk — baris per item, pola sama dengan Detail Pesanan. */}
          <section className="dp-kartu">
            <div className="dp-kepala">
              <div className="dp-kepala-kiri">
                <span className="dp-kepala-ikon">
                  <RotateCcw size={13} strokeWidth={2} />
                </span>
                <span className="dp-kepala-judul">Informasi Produk</span>
              </div>
            </div>
            {(record.items || []).map((item) => (
              <div key={item.id} className="dp-baris" style={{ alignItems: "flex-start" }}>
                <span className="dp-baris-label" style={{ flexBasis: 0, width: "100%" }}>
                  <span style={{ display: "block", color: "#24324a", fontWeight: 900 }}>
                    {item.product_name}
                    {item.replacement_product_name && item.replacement_product_id && item.replacement_product_id !== item.product_id
                      ? ` → ${item.replacement_product_name}`
                      : ""}
                  </span>
                  <span
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: 5,
                      marginTop: 4,
                    }}
                  >
                    {item.replacement_series || item.replacement_kain ? (
                      <span className="dp-lencana layanan">
                        {[item.replacement_kain, item.replacement_series].filter(Boolean).join(" · ")}
                      </span>
                    ) : null}
                    <span className="dp-lencana layanan">
                      {item.size} → {item.replacement_size} · ×{item.qty}
                    </span>
                  </span>
                  <span className="dp-baris-sub">
                    {[
                      item.condition === "damaged" ? "tidak layak jual" : "layak jual",
                      Number(item.price_difference)
                        ? `selisih ${Number(item.price_difference) > 0 ? "+" : "-"}Rp ${formatRupiah(Math.abs(Number(item.price_difference)))}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <span className="dp-baris-nilai" style={{ flex: "0 0 auto", justifyContent: "flex-end" }}>
                  Rp {formatRupiah(Number(item.price) || 0)}
                </span>
              </div>
            ))}
          </section>

          {/* 6. Tagihan ke customer (hanya kalau ada). */}
          {Number(record.total_tagihan) ? (
            <section className="dp-kartu">
              <div className="dp-kepala">
                <div className="dp-kepala-kiri">
                  <span className="dp-kepala-ikon">
                    <Wallet size={13} strokeWidth={2} />
                  </span>
                  <span className="dp-kepala-judul">Tagihan ke Customer</span>
                </div>
                <span className="dp-lencana layanan">
                  {record.billing_status === "lunas" ? "Lunas" : "Belum lunas"}
                </span>
              </div>
              <div className="dp-baris">
                <span className="dp-baris-label">Selisih Produk</span>
                <span className="dp-baris-nilai">Rp {formatRupiah(Math.abs(Number(record.price_difference_total) || 0))}</span>
              </div>
              <div className="dp-baris">
                <span className="dp-baris-label">Ongkir</span>
                <span className="dp-baris-nilai">Rp {formatRupiah(Number(record.shipping_out_cost) || 0)}</span>
              </div>
              <div className="dp-baris">
                <span className="dp-baris-label">
                  {Number(record.total_tagihan) > 0 ? "Total Kekurangan" : "Perlu Refund"}
                </span>
                <span className="dp-baris-nilai">
                  Rp {formatRupiah(Math.abs(Number(record.total_tagihan)))}
                </span>
              </div>
              {record.billing_status !== "lunas" ? (
                <div className="dp-footer-baris">
                  <button
                    type="button"
                    className="dp-mini"
                    style={{ flex: 1, height: 30, justifyContent: "center" }}
                    onClick={sendBilling}
                    disabled={Boolean(busy)}
                  >
                    {busy === "send_billing" ? "Mengirim…" : "Kirim Tagihan WA"}
                  </button>
                  <button
                    type="button"
                    className="dp-mini aktif"
                    style={{ flex: 1, height: 30, justifyContent: "center" }}
                    onClick={settleBilling}
                    disabled={Boolean(busy)}
                  >
                    {busy === "settle_billing"
                      ? "Menyimpan…"
                      : Number(record.total_tagihan) > 0
                        ? "Sudah Dibayar"
                        : "Sudah Direfund"}
                  </button>
                </div>
              ) : (
                <p className="dp-catatan">
                  Dilunasi {record.billing_settled_at ? formatTanggalJamID(record.billing_settled_at) : "-"}
                </p>
              )}
            </section>
          ) : null}

          {/* 7. Selisih harga lama (tetap dipertahankan supaya data lama tidak hilang). */}
          {isExchange && Number(record.price_difference_total) !== 0 ? (
            <section className="dp-kartu">
              <div className="dp-kepala">
                <div className="dp-kepala-kiri">
                  <span className="dp-kepala-ikon">
                    <AlertCircle size={13} strokeWidth={2} />
                  </span>
                  <span className="dp-kepala-judul">Selisih Harga</span>
                </div>
                <span className="dp-lencana layanan">
                  {record.price_difference_status === "settled" ? "Selesai" : "Belum selesai"}
                </span>
              </div>
              {(record.items || [])
                .filter((item) => Number(item.price_difference) !== 0)
                .map((item) => (
                  <div key={item.id} className="dp-baris">
                    <span className="dp-baris-label">
                      {item.size} → {item.replacement_size}
                    </span>
                    <span className="dp-baris-nilai">
                      Rp {formatRupiah(Number(item.price))} → Rp {formatRupiah(Number(item.replacement_price))}
                    </span>
                  </div>
                ))}
              {record.price_difference_status !== "settled" &&
              record.status !== "dibatalkan" &&
              record.status !== "ditolak" ? (
                <button
                  type="button"
                  className="dp-mini"
                  style={{ height: 30, justifyContent: "center" }}
                  onClick={settleDifference}
                  disabled={Boolean(busy)}
                >
                  {busy === "settle" ? "Menyimpan…" : "Tandai Sudah Dibayar"}
                </button>
              ) : record.price_difference_settled_at ? (
                <p className="dp-catatan">
                  Diselesaikan {formatTanggalJamID(record.price_difference_settled_at)}
                </p>
              ) : null}
            </section>
          ) : null}

          {/* 8. Riwayat status retur. */}
          <section className="dp-kartu">
            <div className="dp-kepala">
              <div className="dp-kepala-kiri">
                <span className="dp-kepala-ikon">
                  <Clock size={13} strokeWidth={2} />
                </span>
                <span className="dp-kepala-judul">Riwayat Retur</span>
              </div>
            </div>
            <div className="dp-baris">
              <span className="dp-baris-label">Diajukan</span>
              <span className="dp-baris-nilai">{formatTanggalJamID(record.created_at)}</span>
            </div>
            {record.approved_at ? (
              <div className="dp-baris">
                <span className="dp-baris-label">Disetujui</span>
                <span className="dp-baris-nilai">{formatTanggalJamID(record.approved_at)}</span>
              </div>
            ) : null}
            {record.received_at ? (
              <div className="dp-baris">
                <span className="dp-baris-label">Barang Diterima</span>
                <span className="dp-baris-nilai">{formatTanggalJamID(record.received_at)}</span>
              </div>
            ) : null}
            {record.replacement_delivered_at ? (
              <div className="dp-baris">
                <span className="dp-baris-label">Pengganti Tiba</span>
                <span className="dp-baris-nilai">{formatTanggalJamID(record.replacement_delivered_at)}</span>
              </div>
            ) : null}
            {record.completed_at ? (
              <div className="dp-baris">
                <span className="dp-baris-label">Selesai</span>
                <span className="dp-baris-nilai">{formatTanggalJamID(record.completed_at)}</span>
              </div>
            ) : null}
            {record.cancelled_at ? (
              <div className="dp-baris">
                <span className="dp-baris-label">Dibatalkan</span>
                <span className="dp-baris-nilai">{formatTanggalJamID(record.cancelled_at)}</span>
              </div>
            ) : null}
            <div className="dp-baris">
              <span className="dp-baris-label">Stok</span>
              <span className="dp-baris-nilai">
                {record.stock_applied_at ? "Sudah diterapkan" : "Belum diterapkan"}
                <span className="dp-baris-sub">
                  Asal +{itemsQty} · Pengganti -{itemsQty}
                </span>
              </span>
            </div>
          </section>

          {error ? <p className="dp-catatan" style={{ color: "#a3355f" }}>{error}</p> : null}
        </div>

        {/*
          Footer memakai `PanelDetailFooter` (komponen yang sama dengan Detail Pesanan):
          aksi sekunder dalam satu baris, aksi utama full-width di bawahnya. Sebelumnya
          lima tombol dijejalkan dalam satu baris sehingga label terpotong.
        */}
        <PanelDetailFooter
          aksi={(() => {
            const aksi = [];
            if (record.status === "diajukan") {
              aksi.push({
                key: "approve",
                label: "Setujui",
                jenis: "utama",
                onClick: () => run("approve", "menyetujui"),
                disabled: Boolean(busy),
              });
              aksi.push({
                key: "reject",
                label: "Tolak",
                jenis: "sekunder",
                onClick: () => run("reject", "menolak"),
                disabled: Boolean(busy),
              });
            }
            if (record.status === "disetujui") {
              aksi.push({
                key: "receive",
                label: "Barang Diterima",
                jenis: "utama",
                onClick: () => run("receive", "menerapkan stok"),
                disabled: Boolean(busy),
              });
            }
            if (record.status === "barang_diterima" && isExchange && !record.shipping_out_awb) {
              aksi.push({
                key: "resi",
                label: "Buat Resi Pengganti",
                jenis: "utama",
                onClick: createResi,
                disabled: Boolean(busy),
              });
            }
            if (["barang_diterima", "pengganti_dikirim"].includes(record.status)) {
              aksi.push({
                key: "complete",
                label: "Selesaikan",
                jenis: "utama",
                onClick: () => run("complete", "menyelesaikan"),
                disabled: Boolean(busy) || (isExchange && !record.shipping_out_awb),
                hint: isExchange && !record.shipping_out_awb ? "Buat resi pengganti dulu" : undefined,
              });
            }
            if (isExchange && record.shipping_out_awb) {
              aksi.push({
                key: "cetak",
                label: "Cetak Resi",
                jenis: "sekunder",
                onClick: () =>
                  window.open(
                    `${isPanel ? "/panel-admin" : "/admin"}/label/${encodeURIComponent(record.return_number)}?size=100x150`,
                    "_blank",
                    "noopener,noreferrer",
                  ),
                disabled: Boolean(busy),
              });
            }
            if (!final) {
              aksi.push({
                key: "cancel",
                label: "Batalkan",
                jenis: "sekunder",
                onClick: cancelReturn,
                disabled: Boolean(busy),
              });
            }
            if (!record.delete_locked) {
              aksi.push({
                key: "hapus",
                label: "Hapus",
                jenis: "bahaya",
                onClick: deleteReturn,
                disabled: Boolean(busy),
              });
            }
            return aksi.map((a) =>
              busy === a.key ? { ...a, label: `${a.label}…` } : a,
            );
          })()}
        />
        {/* Pop-up Lacak — komponen bersama `PanelLacakModal`, sama persis dengan Transaksi. */}
        <PanelLacakModal
          open={trackModal}
          onClose={() => setTrackModal(false)}
          resi={record.shipping_out_awb || ""}
          loading={busy === "track"}
          error={trackInfo?.error || ""}
          riwayat={trackRows.map((row, index) => ({
            key: `${row.dateTime}-${index}`,
            status: row.status,
            meta: [row.location, formatTrackingTime(row.dateTime)].filter(Boolean).join(" · "),
            note: row.note,
            receiver: row.receiver,
            receivedByThirdParty: row.receivedByThirdParty,
            handoverNote: row.handoverNote,
            terbaru: index === 0,
          }))}
        />
      </div>
    </PanelDetailShell>
  );
}

function DrawerShell({ title, onClose, footer, children }) {
  useBodyScrollLock(true);
  useEffect(() => {
    const tutup = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", tutup);
    return () => window.removeEventListener("keydown", tutup);
  }, [onClose]);
  return (
    <div className="rf" role="dialog" aria-modal="true" aria-label={title}>
      <div className="rf-tirai" onClick={onClose} />
      <aside>
        <header className="rf-kepala">
          <h2>{title}</h2>
          <button type="button" onClick={onClose} aria-label="Tutup"><X size={19} /></button>
        </header>
        <div className="rf-isi">{children}</div>
        <footer className="rf-kaki">{footer}</footer>
      </aside>
    </div>
  );
}
