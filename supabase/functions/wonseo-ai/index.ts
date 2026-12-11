// Supabase Edge entry for the wonseo-reader AI proxy. Logic lives in ../_shared/ai-core.ts (tested under Node).
import { handle, type Store } from '../_shared/ai-core.ts';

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
};

Deno.serve((req) => handle(req, { env: (k) => Deno.env.get(k), store }));
