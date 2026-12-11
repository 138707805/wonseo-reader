import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBackup, sameBook, mergeValue } from './backup.ts';
import type { Book } from './db.ts';

const book = (o: Partial<Book> = {}): Book => ({ id: 'b1', title: 'T', fileName: 'T.pdf', addedAt: 1, pageCount: 1, pages: [{ text: 'x', hidden: [] }], ...o });

test('a backup file is checked before anything is written', () => {
  const good = { app: 'wonseo-reader', version: 1, exportedAt: '2026-12-11', books: [{ book: book(), cache: [['tr:1', '번역']] }] };
  assert.equal(parseBackup(JSON.stringify(good)).books.length, 1);
  assert.throws(() => parseBackup('not json'), /손상된/);
  assert.throws(() => parseBackup('{"app":"other"}'), /백업 파일이 아닙니다/);
  assert.throws(() => parseBackup(JSON.stringify({ ...good, books: [{ book: book({ pageCount: 2 }), cache: [] }] })), /백업 파일이 아닙니다/, 'page count must match the pages');
  assert.throws(() => parseBackup(JSON.stringify({ ...good, books: [{ book: book(), cache: [[1, 'x']] }] })), /백업 파일이 아닙니다/);
});

test('the same book on both devices: name, page count, and size when both know it', () => {
  assert.ok(sameBook(book({ size: 10 }), book({ id: 'other', size: 10 })));
  assert.ok(sameBook(book({ size: 10 }), book()), 'an old record without a size still matches');
  assert.ok(!sameBook(book({ size: 10 }), book({ size: 11 })));
  assert.ok(!sameBook(book(), book({ pageCount: 2, pages: [] })));
});

test('merge: this device wins; notes and words from both are kept', () => {
  assert.equal(mergeValue('tr:1', undefined, '번역'), '번역');
  assert.equal(mergeValue('tr:1', '내 번역', '다른 번역'), undefined);
  assert.deepEqual(mergeValue('notes', [{ at: 1, note: 'mine' }], [{ at: 1, note: 'theirs' }, { at: 2 }]), [{ at: 1, note: 'mine' }, { at: 2 }]);
  assert.equal(mergeValue('vocab', [{ at: 1 }], [{ at: 1 }]), undefined, 'nothing new: no write');
});
