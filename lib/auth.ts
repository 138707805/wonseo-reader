// Admin login with Supabase Auth email links (no library). The session lives in this browser's localStorage.
// The free plan's default mailer only sends a sign-in link (no code), so the link returns here with the session in the URL hash.
const AUTH = 'https://scsbabdqfvwhdocibuup.supabase.co/auth/v1';
const KEY = 'sb_publishable_Ey3Czc-CwbrrI-cu4_F3kA_JaobEf6E'; // public by design: it only lets a browser talk to Supabase Auth
const STORE = 'adminSession';
const LINK_KEY = 'adminLinkKey'; // secret of a permanent admin link (/admin#key=…), kept in this browser

type Session = { access_token: string; refresh_token: string; expires_at: number };

const save = (s: Session | null) => (s ? localStorage.setItem(STORE, JSON.stringify(s)) : localStorage.removeItem(STORE));
const load = (): Session | null => {
  try { return JSON.parse(localStorage.getItem(STORE) ?? 'null'); } catch { return null; }
};

async function call(path: string, body: object, token?: string) {
  const res = await fetch(`${AUTH}${path}`, {
    method: 'POST',
    headers: { apikey: KEY, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

/** Email a sign-in link that opens /admin. */
export async function sendLink(email: string) {
  const { res, data } = await call(`/otp?redirect_to=${encodeURIComponent(`${location.origin}/admin`)}`, { email, create_user: true });
  if (res.status === 429) throw new Error('메일을 너무 자주 요청했습니다. 한 시간쯤 뒤에 다시 시도해 주세요.');
  if (!res.ok) throw new Error(data.msg || data.error_description || `로그인 메일을 보내지 못했습니다 (${res.status})`);
}

/** After the link: keep the session from the URL hash and clean the address bar. Returns an error message from Auth, if any. */
export function takeLinkSession(): string {
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('key')) {
    localStorage.setItem(LINK_KEY, h.get('key')!);
    history.replaceState(null, '', location.pathname + location.search);
    return '';
  }
  if (!h.has('access_token') && !h.has('error')) return '';
  history.replaceState(null, '', location.pathname + location.search);
  if (h.get('error')) return h.get('error_code') === 'otp_expired' ? '로그인 링크가 만료되었거나 이미 쓰였습니다. 새 링크를 받아 주세요.' : h.get('error_description') || '로그인하지 못했습니다.';
  save({ access_token: h.get('access_token')!, refresh_token: h.get('refresh_token') ?? '', expires_at: Number(h.get('expires_at')) || Date.now() / 1000 + Number(h.get('expires_in') || 3600) });
  return '';
}

/** A valid access token (refreshed when it is about to expire), or null when logged out. */
export async function getToken(): Promise<string | null> {
  const s = load();
  if (!s) return null;
  if (s.expires_at - 60 > Date.now() / 1000) return s.access_token;
  const { res, data } = await call('/token?grant_type=refresh_token', { refresh_token: s.refresh_token });
  if (!res.ok || !data.access_token) { save(null); return null; }
  save({ access_token: data.access_token, refresh_token: data.refresh_token, expires_at: data.expires_at ?? Date.now() / 1000 + data.expires_in });
  return data.access_token;
}

/** Authorization header for the admin API: the permanent link if this browser has one, else the login session. */
export async function adminAuth(): Promise<string | null> {
  const key = localStorage.getItem(LINK_KEY);
  if (key) return `AdminKey ${key}`;
  const token = await getToken();
  return token ? `Bearer ${token}` : null;
}

export const forgetLinkKey = () => localStorage.removeItem(LINK_KEY);

export async function logout() {
  forgetLinkKey();
  const s = load();
  save(null);
  if (s) await call('/logout', {}, s.access_token).catch(() => {});
}
