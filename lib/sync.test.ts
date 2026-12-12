import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanCode, fingerprint, mergePart, newCode, partOf, seal, secrets, toBook, unseal } from './sync.ts';

const base = (p: Record<string, unknown>, at?: Record<string, number[]>) => ({ rev: 1, h: Object.fromEntries(Object.entries(p).map(([k, v]) => [k, fingerprint(v)])), at });

test('codes: 20 letters in groups of 5, typed codes are cleaned, wrong ones refused', () => {
  const c = newCode();
  assert.match(c, /^[A-Z2-9]{5}(-[A-Z2-9]{5}){3}$/);
  assert.notEqual(newCode(), c);
  assert.equal(cleanCode(c.toLowerCase().replace(/-/g, ' ')), c);
  assert.equal(cleanCode('ABCDE-FGHJK-LMNPQ'), null, 'too short');
  assert.equal(cleanCode('ABCDE-FGHJK-LMNPQ-RSTU0'), null, '0 is not used');
});

test('parts: 50 pages of text or translation each, position apart, the rest together', () => {
  assert.deepEqual(['~page:1', '~page:50', '~page:51', 'tr:1', 'tr:101', '~last', 'notes', 'sum:1-10', '~book'].map(partOf),
    ['p0', 'p0', 'p1', 't0', 't2', 'l', 'm', 'm', 'm']);
});

test('merge: what only one side changed wins; both changed: this device; new keys from either side', () => {
  const was = { 'tr:1': 'old', 'tr:2': 'same', glossary: 'g' };
  const mine = { 'tr:1': 'old', 'tr:2': 'same', glossary: 'g mine', 'tr:3': 'new here' };
  const theirs = { 'tr:1': 'redone there', 'tr:2': 'same', glossary: 'g theirs', 'tr:4': 'new there' };
  assert.deepEqual(mergePart(mine, theirs, base(was)), { 'tr:1': 'redone there', 'tr:2': 'same', glossary: 'g mine', 'tr:3': 'new here', 'tr:4': 'new there' });
  assert.deepEqual(mergePart({ 'tr:1': 'a' }, { 'tr:1': 'b' }), { 'tr:1': 'a' }, 'never synced: this device');
});

test('merge: notes deleted on either side stay deleted, new ones from both sides are kept', () => {
  const n = (at: number, text = '') => ({ at, page: 1, text });
  const was = { notes: [n(1), n(2), n(3)] };
  const mine = { notes: [n(1), n(3, 'edited here'), n(4)] }; // deleted 2, added 4
  const theirs = { notes: [n(1), n(2), n(5)] }; // deleted 3, added 5
  assert.deepEqual(mergePart(mine, theirs, base(was, { notes: [1, 2, 3] })).notes, [n(1), n(4), n(5)]);
  assert.deepEqual(mergePart({ notes: [n(1)] }, { notes: [n(2)] }).notes, [n(1), n(2)], 'first sync: both kept');
  assert.deepEqual(mergePart({ notes: [n(1)] }, { notes: [n(1), n(2)] }, base({ notes: [n(1), n(2)] }, { notes: [1, 2] })).notes, [n(1)], 'deleted here, untouched there');
});

test('a book comes back from flat keys only when complete', () => {
  const f = { '~book': { title: 'T', fileName: 't.pdf', addedAt: 1, pageCount: 2 }, '~page:1': { text: 'a', hidden: [] }, '~page:2': { text: 'b', hidden: [] } };
  assert.deepEqual(toBook(f, 'id1'), { title: 'T', fileName: 't.pdf', addedAt: 1, pageCount: 2, id: 'id1', pages: [{ text: 'a', hidden: [] }, { text: 'b', hidden: [] }] });
  assert.equal(toBook({ ...f, '~page:2': undefined }, 'x'), null, 'a page missing (half sent)');
  assert.equal(toBook({ ...f, '~book': { ...f['~book'], pageCount: 1e9 } }, 'x'), null);
});

test('encryption: only the same code opens a part; the server sees neither the code nor the text', async () => {
  const code = newCode(), s = await secrets(code), other = await secrets(newCode());
  const part = { 'tr:1': '세포는 생명의 기본 단위입니다. '.repeat(200) };
  const sealed = await seal(s.aes, part);
  assert.deepEqual(await unseal(s.aes, sealed), part);
  await assert.rejects(unseal(other.aes, sealed));
  assert.ok(sealed.length < 2000, `compressed: ${sealed.length}`);
  assert.ok(!Buffer.from(sealed, 'base64').toString('latin1').includes('Cells'));
  assert.match(s.owner, /^[0-9a-f]{64}$/);
  assert.ok(!s.owner.includes(code.replace(/-/g, '').toLowerCase()));
  const book = { id: 'a', title: 'T', fileName: 't.pdf', addedAt: 1, pageCount: 2, pages: [], size: 10 };
  assert.equal(await s.bookKey(book), await s.bookKey({ ...book, id: 'b', addedAt: 2 }), 'the same file on two devices');
  assert.notEqual(await s.bookKey(book), await other.bookKey(book), 'another code cannot link it');
});
