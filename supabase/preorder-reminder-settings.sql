-- Pengingat deadline pre-order: nomor WA tim produksi (hanya diakses server).
create table if not exists public.preorder_reminder_settings (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default false,
  numbers text not null default '',
  last_sent_date date
);
alter table public.preorder_reminder_settings enable row level security;
insert into public.preorder_reminder_settings (id) values (1) on conflict (id) do nothing;
