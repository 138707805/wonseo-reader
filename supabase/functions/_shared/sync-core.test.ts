import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sync, memoryStore } from './sync-core.ts';
import { handle } from './ai-core.ts';

const owner = 'a'.repeat(64), key = `${'b'.repeat(32)}.p0`, data = 'QUJD';

test('sync: put needs the rev it read; a stale rev is a conflict, so two devices never overwrite each other', async () => {
  const s = memoryStore();
  assert.deepEqual(await sync({ op: 'put', owner, key, rev: 0, data }, s), [200, { rev: 1 }]);
  assert.equal((await sync({ op: 'put', owner, key, rev: 0, data }, s))[0], 409);
  assert.deepEqual(await sync({ op: 'put', owner, key, rev: 1, data: 'REVG' }, s), [200, { rev: 2 }]);
  assert.deepEqual(await sync({ op: 'list', owner }, s), [200, { closed: false, rows: [{ key, rev: 2, size: 4 }] }]);
  assert.deepEqual(await sync({ op: 'get', owner, key }, s), [200, { rev: 2, data: 'REVG' }]);
  assert.deepEqual((await sync({ op: 'list', owner: 'c'.repeat(64) }, s))[1], { closed: false, rows: [] }, 'another code sees nothing');
});

test('sync: drop empties a book (rev goes up), close removes all and marks the code', async () => {
  const s = memoryStore();
  await sync({ op: 'put', owner, key, rev: 0, data }, s);
  await sync({ op: 'drop', owner, book: 'b'.repeat(32) }, s);
  assert.deepEqual((await sync({ op: 'list', owner }, s))[1], { closed: false, rows: [{ key, rev: 2, size: 0 }] });
  assert.equal((await sync({ op: 'get', owner, key }, s))[0], 404);
  await sync({ op: 'close', owner }, s);
  assert.deepEqual((await sync({ op: 'list', owner }, s))[1], { closed: true, rows: [] });
  assert.equal((await sync({ op: 'put', owner, key, rev: 0, data }, s))[0], 410);
});

test('sync: bad shapes and sizes are refused before the store', async () => {
  const s = memoryStore(10);
  for (const b of [{ op: 'list', owner: 'x' }, { op: 'get', owner, key: '../x' }, { op: 'put', owner, key, rev: -1, data }, { op: 'drop', owner, book: "b' or 1=1" }, { op: 'nope', owner }]) {
    assert.equal((await sync(b, s))[0], 400, JSON.stringify(b));
  }
  assert.equal((await sync({ op: 'put', owner, key, rev: 0, data: 'not base64!' }, s))[0], 413);
  assert.equal((await sync({ op: 'put', owner, key, rev: 0, data: 'A'.repeat(2_000_004) }, s))[0], 413);
  assert.equal((await sync({ op: 'put', owner, key, rev: 0, data: 'A'.repeat(12) }, s))[0], 507, 'over the space limit');
});

test('sync goes through the Edge handler with CORS; a store error is a 503', async () => {
  const s = memoryStore();
  const deps = { env: () => undefined, store: { settings: async () => ({}) } as never, user: async () => null, syncStore: s };
  const r = await handle(new Request('http://x', { method: 'POST', body: JSON.stringify({ task: 'sync', op: 'put', owner, key, rev: 0, data }) }), deps);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { rev: 1 });
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  const broken = { ...deps, syncStore: { ...s, list: async () => { throw new Error('db down'); } } };
  const e = await handle(new Request('http://x', { method: 'POST', body: JSON.stringify({ task: 'sync', op: 'list', owner }) }), broken);
  assert.equal(e.status, 503);
});
