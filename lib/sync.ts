// Sync between one reader's devices with a sync code (no account, no email). Every book is cut into parts — its text and its
// translations 50 pages each, the reading position, and the rest (notes, words, glossary, citation data, summaries) — and
// each part is encrypted on this device with a key made from the code before it is sent. The server keeps the parts under a
// hash of the code (supabase/functions/_shared/sync-core.ts), so it never sees the code or the content. The PDF itself is
// never sent: add the same file on the other device to see the page images (app/page.tsx attaches it).
// A change is merged against what this device last synced (three-way), so a deleted note stays deleted and a translation
// redone on one device replaces the old one on the other; when both devices changed the same thing, this device's wins,
// except notes and words, which are combined.
import { AI_URL } from './ai.ts';
import { all, cacheEntries, del, deleteBook, get, put, touched, type Book, type Page } from './db.ts';
import { sameBook } from './backup.ts';

type Part = Record<string, unknown>;
type PartBase = { rev: number; h: Record<string, string>; at?: Record<string, number[]> };
/** What this device last synced for one book (cache key `sync:<book id>`). */
type Base = { key: string; parts: Record<string, PartBase> };
type Row = { key: string; rev: number; size: number };
export type SyncState = { busy: boolean; at?: number; sent: number; got: number; error?: string; closed?: boolean };

const CODE = 'syncCode';
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 letters without look-alikes (I O 0 1)
const LISTS = new Set(['notes', 'vocab', 'chat']); // lists of items stamped with `at`, merged item by item
const CHUNK = 50;

export const getCode = () => (typeof localStorage === 'undefined' ? null : localStorage.getItem(CODE));
/** A new code: 20 random letters (100 bits), shown in groups of 5. */
export function newCode(): string {
  return [...crypto.getRandomValues(new Uint8Array(20))].map((x) => ALPHA[x & 31]).join('').replace(/(.{5})(?!$)/g, '$1-');
}
/** A code typed or pasted (any case, spaces or dashes), or null if it cannot be one. */
export function cleanCode(s: string): string | null {
  const c = s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return c.length === 20 && [...c].every((x) => ALPHA.includes(x)) ? c.replace(/(.{5})(?!$)/g, '$1-') : null;
}

/** A short fingerprint of a value, to tell whether it changed (not for security). */
export function fingerprint(v: unknown): string {
  if (v === undefined) return '';
  const s = JSON.stringify(v);
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}.${s.length}`;
}
const prints = (p: Part) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, fingerprint(v)]));
const samePrints = (a: Record<string, string>, b: Record<string, string>) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v);

/** Which part a key travels in: '~page:N' → pN/50, 'tr:N' → tN/50, '~last' → l, the rest → m. */
export const partOf = (k: string) => {
  const m = /^(~page|tr):(\d+)$/.exec(k);
  return m ? `${m[1] === 'tr' ? 't' : 'p'}${Math.floor((Number(m[2]) - 1) / CHUNK)}` : k === '~last' ? 'l' : 'm';
};

type Stamped = { at: number };
function mergeList(mine: Stamped[], theirs: Stamped[], base: number[]): Stamped[] {
  const b = new Set(base), inMine = new Set(mine.map((x) => x.at)), inTheirs = new Set(theirs.map((x) => x.at));
  // keep mine unless the other device deleted it; add theirs unless this device deleted it
  return [...mine.filter((x) => inTheirs.has(x.at) || !b.has(x.at)), ...theirs.filter((x) => !inMine.has(x.at) && !b.has(x.at))];
}

/** Three-way merge of one part: this device's, the server's, and what both had at the last sync (undefined: never synced). */
export function mergePart(mine: Part, theirs: Part, base?: PartBase): Part {
  const out: Part = {};
  for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const m = mine[k], t = theirs[k], b = base?.h[k];
    const hm = fingerprint(m), ht = fingerprint(t);
    out[k] = hm === ht ? m
      : b !== undefined && hm === b ? t ?? m // only the other device changed it (nothing here is ever removed, so ?? m)
      : b !== undefined && ht === b ? m ?? t // only this device changed it
      : LISTS.has(k) && Array.isArray(m) && Array.isArray(t) ? mergeList(m, t, base?.at?.[k] ?? [])
      : m ?? t;
  }
  return out;
}

/** A book as flat keys: '~book' (without id and pages), '~page:N', its cache keys, '~last'. */
async function flatten(b: Book): Promise<Part> {
  const { id, pages, ...meta } = b;
  const f: Part = { '~book': meta };
  pages.forEach((p, i) => { f[`~page:${i + 1}`] = p; });
  for (const [k, v] of await cacheEntries(id)) f[k.slice(id.length + 1)] = v;
  const last = Number(localStorage.getItem(`last:${id}`));
  if (last) f['~last'] = last;
  return f;
}
/** The book back from flat keys, or null if something is missing or malformed. */
export function toBook(f: Part, id: string): Book | null {
  const meta = f['~book'] as Omit<Book, 'id' | 'pages'> | undefined;
  if (typeof meta?.title !== 'string' || typeof meta.fileName !== 'string' || !Number.isInteger(meta.pageCount) || meta.pageCount < 1 || meta.pageCount > 100_000) return null;
  const pages = Array.from({ length: meta.pageCount }, (_, i) => f[`~page:${i + 1}`] as Page);
  return pages.every((p) => typeof p?.text === 'string' && Array.isArray(p.hidden)) ? { ...meta, id, pages } : null;
}
function split(f: Part): Map<string, Part> {
  const parts = new Map<string, Part>();
  for (const [k, v] of Object.entries(f)) { const p = partOf(k); if (!parts.has(p)) parts.set(p, {}); parts.get(p)![k] = v; }
  return parts;
}
const lists = (p: Part) => { const at: Record<string, number[]> = {}; for (const k of LISTS) if (Array.isArray(p[k])) at[k] = (p[k] as Stamped[]).map((x) => x.at); return at; };

// --- encryption: AES-GCM with a key from the code; gzip first (book text shrinks ~4×) ---
const enc = new TextEncoder();
const sha = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const hex = (u: Uint8Array) => [...u].map((x) => x.toString(16).padStart(2, '0')).join('');
const b64 = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const pipe = (data: BlobPart, t: CompressionStream | DecompressionStream) => new Response(new Blob([data]).stream().pipeThrough(t));

export async function secrets(code: string) {
  const c = code.replace(/-/g, '');
  return {
    owner: hex(await sha(`wonseo-sync:owner:${c}`)),
    aes: await crypto.subtle.importKey('raw', await sha(`wonseo-sync:key:${c}`), 'AES-GCM', false, ['encrypt', 'decrypt']),
    bookKey: async (b: Book) => hex(await sha(`wonseo-sync:book:${c}:${b.fileName}|${b.pageCount}|${b.size ?? ''}`)).slice(0, 32),
  };
}
export async function seal(aes: CryptoKey, value: unknown): Promise<string> {
  const gz = await pipe(JSON.stringify(value), new CompressionStream('gzip')).arrayBuffer();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, gz));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return b64(out);
}
export async function unseal(aes: CryptoKey, s: string): Promise<Part> {
  const u = unb64(s);
  const gz = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12) }, aes, u.subarray(12));
  return JSON.parse(await pipe(gz, new DecompressionStream('gzip')).text());
}

async function call(op: string, args: object) {
  const r = await fetch(AI_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ task: 'sync', op, ...args }) });
  const d = await r.json().catch(() => ({ error: `서버 오류 (${r.status})` }));
  if (!r.ok) throw Object.assign(new Error(d.error || `동기화 오류 (${r.status})`), { status: r.status });
  return d;
}

// --- state for the UI ---
let state: SyncState = { busy: false, sent: 0, got: 0 };
export const syncState = () => state;
const set = (s: Partial<SyncState>) => { state = { ...state, ...s }; dispatchEvent(new CustomEvent('sync-state')); };

/** Turn sync on with this code (a new one, or one from another device). */
export async function startSync(code: string) {
  await running?.catch(() => {}); // a run with the old code must not write its state after this
  await forget();
  localStorage.setItem(CODE, code);
  set({ closed: false, error: undefined, at: undefined, sent: 0, got: 0 });
  return syncNow();
}
/** Turn sync off on this device only: the books stay here, and nothing more is sent. */
export async function forget() {
  localStorage.removeItem(CODE);
  await del('cache', IDBKeyRange.bound('sync:', 'sync:￿'));
  scanned = false;
}
/** Turn sync off and delete everything of this code from the server; other devices turn off at their next sync. */
export async function closeCode() {
  const code = getCode();
  if (code) await call('close', { owner: (await secrets(code)).owner });
  await forget();
  set({ closed: false, at: undefined });
}

let running: Promise<void> | null = null, scanned = false;
/** Sync every book with the server; calls made while one runs share it. */
export function syncNow(): Promise<void> {
  if (!getCode()) return Promise.resolve();
  return (running ??= run().finally(() => { running = null; }));
}

async function run() {
  set({ busy: true, error: undefined, sent: 0, got: 0 });
  const changed = new Set<string>();
  try {
    for (let pass = 0; pass < 3; pass++) { // a part another device saved in the meantime: read the list again and merge again
      const r = await pass1(changed);
      if (r.closed) { await forget(); set({ closed: true }); break; }
      if (!r.conflict) { scanned = true; break; }
    }
    set({ at: Date.now() });
  } catch (e) {
    set({ error: (e as Error).name === 'QuotaExceededError' ? '기기 저장 공간이 부족합니다.' : (e as Error).message || '동기화하지 못했습니다.' });
  } finally {
    set({ busy: false });
    if (changed.size) dispatchEvent(new CustomEvent('sync-applied', { detail: [...changed] }));
  }
}

async function pass1(changed: Set<string>) {
  const { owner, aes, bookKey } = await secrets(getCode()!);
  const out = { conflict: false, closed: false };
  const list: { closed: boolean; rows: Row[] } = await call('list', { owner });
  if (list.closed) return { ...out, closed: true };
  const remote = new Map<string, Map<string, Row>>(); // book key → part → row
  for (const r of list.rows) {
    const [k, p] = r.key.split('.');
    if (!remote.has(k)) remote.set(k, new Map());
    remote.get(k)!.set(p, r);
  }
  const books = await all<Book>('books');
  const bases = new Map((await cacheEntries('sync')).map(([k, v]) => [k.slice(5), v as Base])); // the 'sync:<id>' keys
  const claimed = new Set<string>();
  const download = async (key: string, p: string) => { const g = await call('get', { owner, key: `${key}.${p}` }); set({ got: state.got + 1 }); return { rev: g.rev as number, part: await unseal(aes, g.data) }; };
  const upload = async (key: string, p: string, rev: number, part: Part) => { const r = await call('put', { owner, key: `${key}.${p}`, rev, data: await seal(aes, part) }); set({ sent: state.sent + 1 }); return r.rev as number; };

  // Books deleted on this device since the last sync: delete them on the server too.
  for (const [id, base] of bases) {
    claimed.add(base.key);
    if (books.some((b) => b.id === id)) continue;
    if (remote.get(base.key)?.get('m')?.size) await call('drop', { owner, book: base.key });
    await del('cache', `sync:${id}`);
  }

  for (const book of books) {
    const base = bases.get(book.id);
    const key = base?.key ?? await bookKey(book);
    claimed.add(key);
    const parts = remote.get(key) ?? new Map<string, Row>();
    const quiet = base && [...parts].every(([p, r]) => base.parts[p]?.rev === r.rev) && Object.keys(base.parts).every((p) => parts.has(p));
    if (scanned && quiet && !touched.has(book.id)) continue; // nothing new here or there
    touched.delete(book.id); // a write from now on marks it again
    const local = split(await flatten(book));
    const next: Base = { key, parts: {} };
    const m = parts.get('m');
    if (base && m && !m.size && m.rev !== base.parts.m?.rev) { // deleted on another device
      if ([...local].every(([p, part]) => p === 'l' || (base.parts[p] && samePrints(prints(part), base.parts[p].h)))) { // reading on doesn't keep it
        await deleteBook(book.id);
        await del('cache', `sync:${book.id}`);
        changed.add(book.id);
        continue;
      } // translated or noted here since: keep it, and send it again below
    }
    const merged: Part = {};
    try {
      for (const p of [...new Set([...local.keys(), ...parts.keys()])].sort((a, b) => Number(a === 'm') - Number(b === 'm'))) { // m last: it says the book is complete
        const mine = local.get(p) ?? {}, r = parts.get(p), b = base?.parts[p];
        let now = mine, rev = r?.rev ?? 0, server: Record<string, string> | null = null; // fingerprints of what the server holds
        if (r?.size && r.rev === b?.rev) server = b.h;
        else if (r?.size) { const d = await download(key, p); rev = d.rev; server = prints(d.part); now = mergePart(mine, d.part, b); }
        const h = prints(now);
        if (Object.keys(h).length && !(server && samePrints(h, server))) rev = await upload(key, p, rev, now);
        next.parts[p] = { rev, h, at: lists(now) };
        Object.assign(merged, now);
      }
    } catch (e) {
      if ((e as { status?: number }).status === 409) { out.conflict = true; continue; }
      throw e;
    }
    const flat: Part = Object.assign({}, ...local.values());
    const news = Object.entries(merged).filter(([k, v]) => fingerprint(v) !== fingerprint(flat[k]));
    if (news.length && touched.has(book.id)) continue; // changed here while this ran: the next run merges again
    await apply(book, flat, news, changed);
    await put('cache', `sync:${book.id}`, next);
  }

  // Books only on the server: bring them here.
  for (const [key, parts] of remote) {
    if (claimed.has(key) || !parts.get('m')?.size) continue;
    const flat: Part = {}, next: Base = { key, parts: {} };
    for (const [p, r] of parts) {
      if (!r.size) continue;
      const d = await download(key, p);
      Object.assign(flat, d.part);
      next.parts[p] = { rev: d.rev, h: prints(d.part), at: lists(d.part) };
    }
    const id = crypto.randomUUID(), book = toBook(flat, id);
    if (!book || books.some((b) => sameBook(b, book))) continue; // half sent, or the same book under an older key
    await put('books', id, book);
    books.push(book);
    for (const [k, v] of Object.entries(flat)) if (!k.startsWith('~')) await put('cache', `${id}:${k}`, v);
    if (flat['~last']) localStorage.setItem(`last:${id}`, String(flat['~last']));
    await put('cache', `sync:${id}`, next);
    changed.add(id);
  }
  return out;
}

/** Write here what the merge brought from the other devices for one book. */
async function apply(book: Book, local: Part, news: [string, unknown][], changed: Set<string>) {
  let bookChanged = false;
  for (const [k, v] of news) {
    changed.add(book.id);
    if (k === '~book' || k.startsWith('~page:')) bookChanged = true;
    else if (k === '~last') localStorage.setItem(`last:${book.id}`, String(v));
    else await put('cache', `${book.id}:${k}`, v);
  }
  const b = bookChanged && toBook({ ...local, ...Object.fromEntries(news) }, book.id);
  if (b) await put('books', book.id, b);
}

/** Read the code from a shared link (…/#sync=CODE) and take it out of the address bar. */
export function codeFromLink(): string | null {
  const m = /[#&]sync=([A-Za-z0-9-]+)/.exec(location.hash);
  if (!m) return null;
  history.replaceState(null, '', location.pathname + location.search);
  return cleanCode(m[1]);
}
export const shareLink = (code: string) => `${location.origin}/#sync=${code}`;
