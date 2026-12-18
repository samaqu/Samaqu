-- Antrean moderasi ulasan (/api/admin/testimonials) dan badge "Ulasan Pelanggan" selalu menyaring
-- source = 'customer' lalu status; tiga hitungan (pending/published/rejected) memakai kombinasi ini.
-- Indeks lama (status, created_at) tidak memuat source. Aman dijalankan berulang, tidak mengubah data.
create index if not exists idx_testimonials_source_status
  on public.testimonials (source, status, created_at desc);
