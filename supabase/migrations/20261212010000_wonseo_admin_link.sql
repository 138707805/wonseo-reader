-- Permanent admin links (only a SHA-256 hash of the secret is kept; a new link replaces the old one)
-- and the credit balance an admin entered from the Claude Console billing page ({usd, at}).
alter table public.wonseo_admins add column if not exists link_hash text unique;
grant update (link_hash) on public.wonseo_admins to service_role;
alter table public.wonseo_settings add column if not exists credit jsonb;
