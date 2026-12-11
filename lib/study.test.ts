import { test } from 'node:test';
import assert from 'node:assert/strict';
import { review, dueWords, sentenceAround, notesMarkdown, vocabCsv, BOX_DAYS, type Word } from './study.ts';

const DAY = 86_400_000;
const w = (word: string, box = 0, due = 0, at = 1): Word => ({ at, page: 1, word, meaning: '뜻', sentence: '', box, due });

test('flashcards: known moves up a box and comes back later; forgotten starts over today', () => {
  const now = 10 * DAY;
  assert.deepEqual([review(w('a'), true, now).box, review(w('a'), true, now).due], [1, now + DAY]);
  assert.deepEqual([review(w('a', 3), false, now).box, review(w('a', 3), false, now).due], [0, now]);
  assert.equal(review(w('a', BOX_DAYS.length - 1), true, now).box, BOX_DAYS.length - 1, 'stays in the last box');
  assert.deepEqual(dueWords([w('later', 1, now + DAY), w('b', 0, now, 2), w('a', 0, now - DAY)], now).map((x) => x.word), ['a', 'b']);
});

test('the sentence a picked word came from', () => {
  const t = 'Gains feel good. Losses loom\nlarger than gains! Then we stop.';
  assert.equal(sentenceAround(t, 'loom'), 'Losses loom larger than gains!');
  assert.equal(sentenceAround(t, 'Gains'), 'Gains feel good.');
  assert.equal(sentenceAround(t, 'stop'), 'Then we stop.');
  assert.equal(sentenceAround(t, 'not there'), 'not there');
});

test('notes export as Markdown by page; vocabulary as CSV', () => {
  const md = notesMarkdown('Book', [{ at: 2, page: 3, text: 'Second.' }, { at: 1, page: 1, text: 'First line\nnext', note: ' my note ' }], (p) => `${p}장`, (n) => `(A, 2020, p. ${n.page})`);
  assert.equal(md, '# Book — 형광펜·메모\n\n## 1장\n\n> First line\n> next\n\n(A, 2020, p. 1)\n\nmy note\n\n## 3장\n\n> Second.\n\n(A, 2020, p. 3)\n');
  assert.equal(vocabCsv([{ ...w('loom'), meaning: '어렴풋이 나타나다, 다가오다', sentence: 'Losses "loom".' }]), 'loom,"어렴풋이 나타나다, 다가오다","Losses ""loom""."');
});
