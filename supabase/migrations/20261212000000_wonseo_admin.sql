-- Admin-managed settings for wonseo-reader (AI limits and translation model) and who may change them.
-- Only the Edge function (server key) reads or writes these; admins are checked there against Supabase Auth.
create table if not exists public.wonseo_settings (
  id integer primary key default 1 check (id = 1), -- a single row
  settings jsonb not null default '{}'::jsonb,     -- missing keys fall back to the defaults in ai-core.ts
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.wonseo_settings (id) values (1) on conflict do nothing;
alter table public.wonseo_settings enable row level security;
revoke all on public.wonseo_settings from anon, authenticated;
grant select, update on public.wonseo_settings to service_role;

create table if not exists public.wonseo_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table public.wonseo_admins enable row level security;
revoke all on public.wonseo_admins from anon, authenticated;
grant select on public.wonseo_admins to service_role;
