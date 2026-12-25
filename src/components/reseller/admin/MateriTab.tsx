"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BookOpen, FileText, Images, Play, Plus } from "lucide-react";
import { AdminApiError, opsResellerApi } from "./api";
import { ConfirmActionModal } from "./Modal";
import MateriFormModal from "./MateriFormModal";
import {
  MATERI_KATEGORI,
  MATERI_TIPE,
  parseYoutubeId,
  youtubeThumb,
  type MateriRow,
} from "@/lib/reseller/materi";

const TIPE_ICON = { video: Play, artikel: BookOpen, teks: FileText, galeri: Images } as const;
const kategoriLabel = (key: string) => MATERI_KATEGORI.find((item) => item.key === key)?.label ?? key;
const tipeLabel = (key: string) => MATERI_TIPE.find((item) => item.key === key)?.label ?? key;

/** Tab "Materi" panel admin reseller: daftar materi, tambah/ubah, terbit/draft cepat, hapus. */
export default function MateriTab() {
  const [rows, setRows] = useState<MateriRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [belumSiap, setBelumSiap] = useState(false);
  const [error, setError] = useState("");
  const [kategori, setKategori] = useState("semua");
  const [status, setStatus] = useState("semua");
  const [form, setForm] = useState<{ open: boolean; row: MateriRow | null }>({ open: false, row: null });
  const [hapus, setHapus] = useState<MateriRow | null>(null);
  const [busyId, setBusyId] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await opsResellerApi.materi();
      setRows(res.data);
      setBelumSiap(Boolean(res.belum_siap));
      setError("");
    } catch {
      setError("Gagal memuat materi. Coba lagi.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const shown = useMemo(
    () => rows.filter((row) => (kategori === "semua" || row.category === kategori) && (status === "semua" || row.status === status)),
    [rows, kategori, status]
  );
  const terbit = rows.filter((row) => row.status === "terbit").length;

  const ubahStatus = async (row: MateriRow) => {
    setBusyId(row.id);
    setError("");
    try {
      await opsResellerApi.updateMateri(row.id, {
        category: row.category,
        type: row.type,
        title: row.title,
        summary: row.summary ?? "",
        body: row.body ?? "",
        video_url: row.video_url ?? "",
        images: row.images,
        sort_order: row.sort_order,
        status: row.status === "terbit" ? "draft" : "terbit",
      });
      await load();
    } catch (e) {
      setError(e instanceof AdminApiError ? e.message : "Gagal mengubah status.");
    } finally {
      setBusyId("");
    }
  };

  const hapusMateri = async (row: MateriRow) => {
    setBusyId(row.id);
    setError("");
    try {
      await opsResellerApi.deleteMateri(row.id);
      setHapus(null);
      await load();
    } catch (e) {
      setError(e instanceof AdminApiError ? e.message : "Gagal menghapus materi.");
    } finally {
      setBusyId("");
    }
  };

  return (
    <div className="rsa-isi">
      <div className="rsa-alat">
        <select
          className="rsa-isian"
          value={kategori}
          onChange={(e) => setKategori(e.target.value)}
          aria-label="Filter kategori"
        >
          <option value="semua">Semua kategori</option>
          {MATERI_KATEGORI.map((item) => (
            <option key={item.key} value={item.key}>
              {item.label}
            </option>
          ))}
        </select>
        <select
          className="rsa-isian"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          aria-label="Filter status"
        >
          <option value="semua">Semua status</option>
          <option value="terbit">Terbit</option>
          <option value="draft">Draft</option>
        </select>
        <span className="text-[13px] text-slate-500">
          {rows.length} materi · {terbit} terbit
        </span>
        <button
          type="button"
          onClick={() => setForm({ open: true, row: null })}
          disabled={belumSiap}
          className="rsa-tombol utama rsa-ujung"
        >
          <Plus size={15} /> Tambah materi
        </button>
      </div>

      {belumSiap ? (
        <div className="rsa-pesan ingat">
          Tabel materi belum dibuat di database (migrasi 20261114_reseller_materials.sql belum dijalankan).
        </div>
      ) : null}
      {error ? <div className="rsa-pesan salah">{error}</div> : null}

      <div className="space-y-2.5">
        {loading ? (
          <div className="rsa-kosong">Memuat materi…</div>
        ) : shown.length === 0 && !belumSiap ? (
          <div className="rsa-kosong">
            <p className="font-bold text-slate-700">{rows.length === 0 ? "Belum ada materi." : "Tidak ada materi yang cocok."}</p>
            <p className="text-sm text-slate-500 mt-1">
              {rows.length === 0 ? 'Klik "Tambah materi" untuk membuat materi pertama.' : "Ubah filter kategori atau status."}
            </p>
          </div>
        ) : (
          shown.map((row) => {
            const Icon = TIPE_ICON[row.type];
            const ytId = row.type === "video" ? parseYoutubeId(row.video_url) : null;
            const thumb = ytId ? youtubeThumb(ytId) : row.type === "galeri" ? row.images[0] : null;
            return (
              <div key={row.id} className="rsa-kartu rapat flex flex-wrap sm:flex-nowrap items-center gap-3">
                <div className="flex-none w-14 h-[76px] rounded-xl overflow-hidden bg-slate-100 grid place-items-center text-slate-400">
                  {thumb ? <img src={thumb} alt="" className="w-full h-full object-cover" /> : <Icon size={22} />}
                </div>
                <div className="flex-1 min-w-[180px]">
                  <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                    <span
                      className={`pd-cip ${row.status === "terbit" ? "aman" : "biasa"}`}
                    >
                      {row.status === "terbit" ? "Terbit" : "Draft"}
                    </span>
                    <span className="text-[13px] text-slate-500">
                      {tipeLabel(row.type)} · {kategoriLabel(row.category)} · urutan {row.sort_order}
                    </span>
                  </div>
                  <p className="font-extrabold text-slate-900 text-[14px] leading-snug">{row.title}</p>
                  {row.summary ? <p className="text-[13px] text-slate-500 line-clamp-1">{row.summary}</p> : null}
                </div>
                <div className="flex flex-wrap justify-end gap-1.5 ml-auto">
                  <button
                    type="button"
                    disabled={busyId === row.id}
                    onClick={() => ubahStatus(row)}
                    className={`rsa-tombol ${row.status === "terbit" ? "" : "utama"}`}
                  >
                    {row.status === "terbit" ? "Jadikan draft" : "Terbitkan"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm({ open: true, row })}
                    className="rsa-tombol"
                  >
                    Ubah
                  </button>
                  <button
                    type="button"
                    onClick={() => setHapus(row)}
                    className="rsa-tombol bahaya"
                  >
                    Hapus
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {form.open ? <MateriFormModal row={form.row} onClose={() => setForm({ open: false, row: null })} onSaved={load} /> : null}

      {hapus ? (
        <ConfirmActionModal
          title="Hapus materi"
          description={`Hapus "${hapus.title}"? Materi hilang dari portal reseller dan tidak bisa dikembalikan. Video di YouTube tidak ikut terhapus.`}
          confirmLabel="Hapus"
          tone="danger"
          busy={busyId === hapus.id}
          onClose={() => setHapus(null)}
          onConfirm={() => hapusMateri(hapus)}
        />
      ) : null}
    </div>
  );
}
