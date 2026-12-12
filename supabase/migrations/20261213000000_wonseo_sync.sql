-- Sync between a reader's devices (lib/sync.ts). Each row is one part of one book, encrypted on the device with a key made
-- from the sync code; owner is a hash of the code, so the server never sees the code or the content. Only the Edge function
-- (server key) reads or writes here. data null = the book was deleted (kept so other devices delete it too).
-- key '~closed': the code was turned off and its data deleted; devices still using it turn sync off.
create table if not exists public.wonseo_sync (
  owner text not null check (owner ~ '^[0-9a-f]{64}$'),
  key text not null check (key ~ '^([0-9a-f]{32}\.[a-z][0-9]{0,4}|~closed)$'),
  rev integer not null default 1,
  data text,
  size integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (owner, key)
);
alter table public.wonseo_sync enable row level security;
revoke all on public.wonseo_sync from anon, authenticated;
grant select, insert, update, delete on public.wonseo_sync to service_role;

create or replace function public.wonseo_sync_list(p_owner text) returns json language sql stable set search_path = '' as $$
  select coalesce(json_agg(json_build_object('key', key, 'rev', rev, 'size', size)), '[]'::json) from public.wonseo_sync where owner = p_owner;
$$;

-- Save one part if nobody saved it since the device read it (p_rev = the rev it read, 0 for a new part).
-- Returns the new rev, or -1 someone saved it first, -2 over the space limits, -3 the code was turned off.
-- shortcut: the 150 MB total keeps this free-plan database (shared with another app) safe, but one code could fill it; add per-IP limits if abused.
create or replace function public.wonseo_sync_put(p_owner text, p_key text, p_rev integer, p_data text) returns integer language plpgsql set search_path = '' as $$
declare cur integer; mine bigint; total bigint; n integer := coalesce(octet_length(p_data), 0);
begin
  perform pg_advisory_xact_lock(hashtext('wonseo_sync')); -- one save at a time, so the space checks hold
  if exists (select 1 from public.wonseo_sync where owner = p_owner and key = '~closed') then return -3; end if;
  select rev into cur from public.wonseo_sync where owner = p_owner and key = p_key;
  if coalesce(cur, 0) <> p_rev then return -1; end if;
  select coalesce(sum(size) filter (where owner = p_owner and key <> p_key), 0), coalesce(sum(size) filter (where owner <> p_owner or key <> p_key), 0)
    into mine, total from public.wonseo_sync;
  if mine + n > 50000000 or total + n > 150000000 then return -2; end if;
  insert into public.wonseo_sync (owner, key, rev, data, size) values (p_owner, p_key, 1, p_data, n)
    on conflict (owner, key) do update set rev = wonseo_sync.rev + 1, data = excluded.data, size = excluded.size, updated_at = now();
  return coalesce(cur, 0) + 1;
end $$;

-- A book deleted on one device: every part of it becomes empty (other devices see the new rev and delete it too).
create or replace function public.wonseo_sync_drop(p_owner text, p_book text) returns void language sql set search_path = '' as $$
  update public.wonseo_sync set data = null, size = 0, rev = rev + 1, updated_at = now()
  where owner = p_owner and key like p_book || '.%' and size > 0;
$$;

-- Sync turned off with "delete from the server": everything of this code goes, and a marker tells the other devices.
create or replace function public.wonseo_sync_close(p_owner text) returns void language sql set search_path = '' as $$
  delete from public.wonseo_sync where owner = p_owner;
  insert into public.wonseo_sync (owner, key, rev, data, size) values (p_owner, '~closed', 1, null, 0);
$$;

revoke all on function public.wonseo_sync_list(text), public.wonseo_sync_put(text, text, integer, text),
  public.wonseo_sync_drop(text, text), public.wonseo_sync_close(text) from public, anon, authenticated;
grant execute on function public.wonseo_sync_list(text), public.wonseo_sync_put(text, text, integer, text),
  public.wonseo_sync_drop(text, text), public.wonseo_sync_close(text) to service_role;
