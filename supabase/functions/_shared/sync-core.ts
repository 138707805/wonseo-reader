// Sync store for lib/sync.ts: one encrypted blob per book part, under a hash of the sync code. The server never sees the
// code or the content, so it only checks shapes and sizes. Used by the Edge function (Deno) and the Node tests.
export type SyncRow = { key: string; rev: number; size: number };
export interface SyncStore {
  list(owner: string): Promise<SyncRow[]>;
  get(owner: string, key: string): Promise<{ rev: number; data: string | null } | null>;
  /** New rev, or -1 saved by someone else first, -2 over the space limits, -3 the code was turned off. */
  put(owner: string, key: string, rev: number, data: string): Promise<number>;
  drop(owner: string, book: string): Promise<void>;
  close(owner: string): Promise<void>;
}

export const MAX_PART = 2_000_000; // characters of base64; a part is at most 50 pages, far below this
const OWNER = /^[0-9a-f]{64}$/, BOOK = /^[0-9a-f]{32}$/, KEY = /^[0-9a-f]{32}\.[a-z][0-9]{0,4}$/, B64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** POST {task:'sync', op, owner, …} → [status, body]. */
export async function sync(body: Record<string, unknown>, store: SyncStore): Promise<[number, object]> {
  const { op, owner, key, book, rev, data } = body;
  if (typeof owner !== 'string' || !OWNER.test(owner)) return [400, { error: '동기화 코드가 올바르지 않습니다.' }];
  if (op === 'list') {
    const rows = await store.list(owner);
    return [200, { closed: rows.some((r) => r.key === '~closed'), rows: rows.filter((r) => r.key !== '~closed') }];
  }
  if (op === 'get') {
    if (typeof key !== 'string' || !KEY.test(key)) return [400, { error: '알 수 없는 요청입니다.' }];
    const r = await store.get(owner, key);
    return r?.data ? [200, { rev: r.rev, data: r.data }] : [404, { error: '서버에 없는 자료입니다.' }];
  }
  if (op === 'put') {
    if (typeof key !== 'string' || !KEY.test(key) || !Number.isInteger(rev) || (rev as number) < 0) return [400, { error: '알 수 없는 요청입니다.' }];
    if (typeof data !== 'string' || !data || data.length > MAX_PART || !B64.test(data)) return [413, { error: '한 번에 올릴 수 있는 크기를 넘었습니다.' }];
    const r = await store.put(owner, key, rev as number, data);
    if (r === -1) return [409, { error: '다른 기기가 먼저 바꿨습니다.', conflict: true }];
    if (r === -2) return [507, { error: '동기화 저장 공간이 다 찼습니다. 안 쓰는 책을 지워 주세요.' }];
    if (r === -3) return [410, { error: '이 동기화 코드는 꺼졌습니다.', closed: true }];
    return [200, { rev: r }];
  }
  if (op === 'drop') {
    if (typeof book !== 'string' || !BOOK.test(book)) return [400, { error: '알 수 없는 요청입니다.' }];
    await store.drop(owner, book);
    return [200, { ok: true }];
  }
  if (op === 'close') {
    await store.close(owner);
    return [200, { ok: true }];
  }
  return [400, { error: '알 수 없는 요청입니다.' }];
}

/** The same rules in memory, for tests (Node unit tests and the browser E2E). */
export function memoryStore(limit = 50_000_000): SyncStore & { rows: Map<string, { rev: number; data: string | null }> } {
  const rows = new Map<string, { rev: number; data: string | null }>();
  const mine = (owner: string) => [...rows].filter(([k]) => k.startsWith(`${owner}/`));
  return {
    rows,
    async list(owner) { return mine(owner).map(([k, r]) => ({ key: k.slice(owner.length + 1), rev: r.rev, size: r.data?.length ?? 0 })); },
    async get(owner, key) { return rows.get(`${owner}/${key}`) ?? null; },
    async put(owner, key, rev, data) {
      if (rows.has(`${owner}/~closed`)) return -3;
      const cur = rows.get(`${owner}/${key}`);
      if ((cur?.rev ?? 0) !== rev) return -1;
      if (mine(owner).reduce((n, [k, r]) => n + (k === `${owner}/${key}` ? 0 : r.data?.length ?? 0), 0) + data.length > limit) return -2;
      rows.set(`${owner}/${key}`, { rev: rev + 1, data });
      return rev + 1;
    },
    async drop(owner, book) { for (const [k, r] of mine(owner)) if (k.startsWith(`${owner}/${book}.`) && r.data) rows.set(k, { rev: r.rev + 1, data: null }); },
    async close(owner) { for (const [k] of mine(owner)) rows.delete(k); rows.set(`${owner}/~closed`, { rev: 1, data: null }); },
  };
}
