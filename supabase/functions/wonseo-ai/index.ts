// Supabase Edge entry for the wonseo-reader AI proxy. Logic lives in ../_shared/ai-core.ts (tested under Node).
import { handle, type Store } from '../_shared/ai-core.ts';
import type { SyncStore } from '../_shared/sync-core.ts';

const BASE = Deno.env.get('SUPABASE_URL') ?? '';
// Supabase injects SUPABASE_SECRET_KEYS ({"default":"sb_secret_..."}, apikey header only); the legacy JWT key is the fallback.
function headers(): Record<string, string> {
  try {
    const k = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}')?.default;
    if (typeof k === 'string' && k) return { apikey: k, 'content-type': 'application/json' };
  } catch { /* legacy below */ }
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  return { apikey: legacy, Authorization: `Bearer ${legacy}`, 'content-type': 'application/json' };
}

const list = (xs: string[]) => `in.(${xs.map((x) => `"${x}"`).join(',')})`;
const store: Store = {
  async read(periods, whos) {
    const r = await fetch(`${BASE}/rest/v1/wonseo_usage?select=period,who,engine,requests,cost_usd&period=${list(periods)}&who=${list(whos)}`, { headers: headers() });
    if (!r.ok) throw new Error(`usage read ${r.status}`);
    return r.json();
  },
  async add(keys, engine, cost) {
    const r = await fetch(`${BASE}/rest/v1/rpc/wonseo_add_usage`, {
      method: 'POST', headers: headers(), body: JSON.stringify({ p_keys: keys, p_engine: engine, p_cost: cost }),
    });
    if (!r.ok) throw new Error(`usage add ${r.status}`);
  },
  async all(periods) {
    const r = await fetch(`${BASE}/rest/v1/wonseo_usage?select=period,who,engine,requests,cost_usd&period=${list(periods)}`, { headers: headers() });
    if (!r.ok) throw new Error(`usage all ${r.status}`);
    return r.json();
  },
  async settings() {
    const r = await fetch(`${BASE}/rest/v1/wonseo_settings?id=eq.1&select=settings`, { headers: headers() });
    if (!r.ok) throw new Error(`settings read ${r.status}`);
    return (await r.json())[0]?.settings ?? {};
  },
  async saveSettings(settings, by) {
    const r = await fetch(`${BASE}/rest/v1/wonseo_settings?id=eq.1`, {
      method: 'PATCH', headers: headers(), body: JSON.stringify({ settings, updated_by: by, updated_at: new Date().toISOString() }),
    });
    if (!r.ok) throw new Error(`settings save ${r.status}`);
  },
  async isAdmin(userId) {
    if (!/^[0-9a-f-]{36}$/i.test(userId)) return false;
    const r = await fetch(`${BASE}/rest/v1/wonseo_admins?user_id=eq.${userId}&select=user_id`, { headers: headers() });
    if (!r.ok) throw new Error(`admins read ${r.status}`);
    return (await r.json()).length > 0;
  },
  async linkOwner(hash) {
    if (!/^[0-9a-f]{64}$/.test(hash)) return null;
    const r = await fetch(`${BASE}/rest/v1/wonseo_admins?link_hash=eq.${hash}&select=user_id`, { headers: headers() });
    if (!r.ok) throw new Error(`link read ${r.status}`);
    return (await r.json())[0]?.user_id ?? null;
  },
  async setLink(userId, hash) {
    if (!/^[0-9a-f-]{36}$/i.test(userId)) throw new Error('bad user id');
    const r = await fetch(`${BASE}/rest/v1/wonseo_admins?user_id=eq.${userId}`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ link_hash: hash }) });
    if (!r.ok) throw new Error(`link save ${r.status}`);
  },
  async credit() {
    const r = await fetch(`${BASE}/rest/v1/wonseo_settings?id=eq.1&select=credit`, { headers: headers() });
    if (!r.ok) throw new Error(`credit read ${r.status}`);
    return (await r.json())[0]?.credit ?? null;
  },
  async saveCredit(credit) {
    const r = await fetch(`${BASE}/rest/v1/wonseo_settings?id=eq.1`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ credit }) });
    if (!r.ok) throw new Error(`credit save ${r.status}`);
  },
};

// sync-core.ts has checked owner, key and book against hex patterns before any of these run.
const rpc = async (fn: string, args: object) => {
  const r = await fetch(`${BASE}/rest/v1/rpc/${fn}`, { method: 'POST', headers: headers(), body: JSON.stringify(args) });
  if (!r.ok) throw new Error(`${fn} ${r.status}`);
  const t = await r.text(); // a void function answers with no body
  return t ? JSON.parse(t) : null;
};
const syncStore: SyncStore = {
  list: (owner) => rpc('wonseo_sync_list', { p_owner: owner }),
  async get(owner, key) {
    const r = await fetch(`${BASE}/rest/v1/wonseo_sync?owner=eq.${owner}&key=eq.${key}&select=rev,data`, { headers: headers() });
    if (!r.ok) throw new Error(`sync get ${r.status}`);
    return (await r.json())[0] ?? null;
  },
  put: (owner, key, rev, data) => rpc('wonseo_sync_put', { p_owner: owner, p_key: key, p_rev: rev, p_data: data }),
  drop: (owner, book) => rpc('wonseo_sync_drop', { p_owner: owner, p_book: book }),
  close: (owner) => rpc('wonseo_sync_close', { p_owner: owner }),
};

/** Ask Supabase Auth who owns this access token (it checks the signature and expiry). */
async function user(token: string) {
  const r = await fetch(`${BASE}/auth/v1/user`, { headers: { apikey: headers().apikey, Authorization: `Bearer ${token}` } });
  if (!r.ok) return null;
  const u = await r.json();
  return typeof u?.id === 'string' ? { id: u.id as string, email: u.email as string | undefined } : null;
}

Deno.serve((req) => handle(req, { env: (k) => Deno.env.get(k), store, user, syncStore }));
