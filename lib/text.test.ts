import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toParagraphs, inkContrast, hiddenReason, searchPages, rankPages, chunkPages, stripZeroWidth, isKorean, questionWords } from './text.ts';

test('toParagraphs splits on big gaps and re-joins hyphens', () => {
  const out = toParagraphs([
    { text: 'The inter-', y: 700, h: 10 },
    { text: 'national order', y: 688, h: 10 },
    { text: 'was stable.', y: 676, h: 10 },
    { text: 'New paragraph.', y: 650, h: 10 },
  ]);
  assert.equal(out, 'The international order was stable.\n\nNew paragraph.');
});

test('inkContrast sees ink and blank areas', () => {
  const w = 4, h = 1, data = new Uint8ClampedArray(w * h * 4).fill(255);
  assert.equal(inkContrast(data, w, h, [0, 0, 4, 1]), 0);
  data.set([0, 0, 0], 8);
  assert.ok(inkContrast(data, w, h, [0, 0, 4, 1]) > 200);
});

test('hiddenReason flags each trick and passes normal text', () => {
  assert.equal(hiddenReason([10, 10, 50, 20], 600, 800, 10, 200, 'ok'), null);
  assert.match(hiddenReason([10, 10, 50, 20], 600, 800, 10, 3, 'x')!, /배경/);
  assert.match(hiddenReason([-90, 10, -10, 20], 600, 800, 10, 200, 'x')!, /밖/);
  assert.match(hiddenReason([10, 10, 50, 11], 600, 800, 0.8, 200, 'x')!, /작은/);
  assert.match(hiddenReason([10, 10, 50, 20], 600, 800, 10, 200, 'a​b')!, /특수문자/);
  assert.equal(stripZeroWidth('a​b'), 'ab');
});

test('searchPages finds every match with 1-based pages', () => {
  const hits = searchPages(['alpha beta', 'Beta gamma beta'], 'beta');
  assert.deepEqual(hits.map((h) => h.page), [1, 2, 2]);
});

test('rankPages prefers pages dense in rare keywords', () => {
  const pages = ['the cell the cell', 'mitochondria energy mitochondria', 'the energy'];
  assert.deepEqual(rankPages(pages, ['mitochondria', 'energy'], 2), [1, 2]);
  assert.deepEqual(rankPages(pages, ['zzz']), []);
});

test('chunkPages keeps page tags and respects size', () => {
  const chunks = chunkPages([{ n: 1, text: 'a'.repeat(50) }, { n: 2, text: 'b'.repeat(50) }], 80);
  assert.equal(chunks.length, 2);
  assert.ok(chunks[1].startsWith('[p.2]'));
});

test('isKorean and questionWords handle Korean documents', () => {
  assert.equal(isKorean('광합성은 빛 에너지를 화학 에너지(chemical energy)로 바꾼다.'), true);
  assert.equal(isKorean('Photosynthesis turns light into energy (광합성).'), false);
  assert.deepEqual(questionWords('광합성이 뭐야? photosynthesis'), ['광합성이', '광합성', '뭐야', 'photosynthesis']);
  // the bare noun lets the ranker find "광합성은" in a Korean page
  assert.deepEqual(rankPages(['세포 분열', '광합성은 빛을 쓴다'], questionWords('광합성이 뭐야?'), 1), [1]);
});

test('rankPages finds a match in a one-page book', () => {
  assert.deepEqual(rankPages(['육손이 66 66 66'], ['육손이'], 3), [0]);
});
