-- Per-IP (hashed) and app-wide AI usage for wonseo-reader. Only the Edge function (server key) reads or writes it.
create table if not exists public.wonseo_usage (
  period text not null,          -- 'YYYY-MM' or 'YYYY-MM-DD' (UTC)
  who text not null,             -- hashed IP, or '*' for the whole app
  engine text not null check (engine in ('claude', 'groq')),
  requests integer not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  updated_at timestamptz not null default now(),
  primary key (period, who, engine)
);
alter table public.wonseo_usage enable row level security;
revoke all on public.wonseo_usage from anon, authenticated;
grant select, insert, update on public.wonseo_usage to service_role;

create or replace function public.wonseo_add_usage(p_keys jsonb, p_engine text, p_cost numeric)
returns void language sql security definer set search_path = public as $$
  insert into public.wonseo_usage as u (period, who, engine, requests, cost_usd)
  select k->>'period', k->>'who', p_engine, 1, p_cost from jsonb_array_elements(p_keys) k
  on conflict (period, who, engine) do update
    set requests = u.requests + 1, cost_usd = u.cost_usd + excluded.cost_usd, updated_at = now();
$$;
revoke all on function public.wonseo_add_usage(jsonb, text, numeric) from public, anon, authenticated;
grant execute on function public.wonseo_add_usage(jsonb, text, numeric) to service_role;
