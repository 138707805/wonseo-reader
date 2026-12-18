import { test } from 'node:test';
import assert from 'node:assert/strict';
import { review, reviewWord, dueWords, dailyWords, dayKey, parseDailyDone, sentenceAround, notesMarkdown, vocabCsv, BOX_DAYS, type Word, type WordRef } from './study.ts';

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

test("today's five: due words first (oldest due first), soonest due fills up to 5 across books", () => {
  const now = 10 * DAY;
  const ref = (bookId: string, word: string, due: number, at = 1): WordRef => ({ bookId, bookTitle: bookId, word: w(word, due <= now ? 0 : 1, due, at) });
  const refs = [
    ref('A', 'later', now + 3 * DAY, 1),
    ref('A', 'due2', now, 2),
    ref('B', 'due1', now - DAY, 3),
    ref('B', 'soon', now + DAY, 4),
    ref('A', 'never-due', 0, 5),
    ref('B', 'due3', now - 2 * DAY, 6),
    ref('A', 'later2', now + 2 * DAY, 7),
  ];
  const r = dailyWords(refs, now);
  assert.equal(r.due, 4);
  assert.equal(r.total, 7);
  assert.deepEqual(r.items.map((x) => x.word.word), ['never-due', 'due3', 'due1', 'due2', 'soon']);
  assert.equal(r.items[0].bookId, 'A');
  assert.equal(r.items[1].bookId, 'B');
  // fewer words than five: all of them, and zero due still fills with the soonest
  assert.deepEqual(dailyWords([ref('A', 'x', now + DAY), ref('A', 'y', now + 2 * DAY)], now).items.map((x) => x.word.word), ['x', 'y']);
  assert.equal(dailyWords([], now).items.length, 0);
});

test("reviewWord: knowing a not-yet-due word keeps its schedule; forgetting resets it", () => {
  const now = 10 * DAY;
  const early = w('early', 2, now + 2 * DAY, 1);
  assert.deepEqual(reviewWord(early, true, now), early);
  assert.deepEqual([reviewWord(early, false, now).box, reviewWord(early, false, now).due], [0, now]);
  const due = w('due', 0, now, 2);
  assert.deepEqual([reviewWord(due, true, now).box, reviewWord(due, true, now).due], [1, now + DAY]);
});

test("daily done record: local day key, parses only valid entries", () => {
  assert.equal(dayKey(new Date(2026, 11, 18, 23, 59).getTime()), '2026-12-18');
  assert.equal(dayKey(new Date(2026, 0, 5, 0, 1).getTime()), '2026-01-05');
  const ok = { day: '2026-12-18', reviewed: 5, knew: 3, at: '2026-12-18T00:00:00.000Z' };
  assert.deepEqual(parseDailyDone(JSON.stringify({ '2026-12-18': ok, '2026-12-17': { ...ok, day: '2026-12-16' }, bad: ok })), { '2026-12-18': ok });
  for (const t of [null, '', '{', '[]', '{"2026-12-18":1}']) assert.deepEqual(parseDailyDone(t), {});
});
