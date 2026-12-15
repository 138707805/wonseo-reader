import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toParagraphs, inkContrast, hiddenReason, searchPages, rankPages, chunkPages, sections, stripZeroWidth, isKorean, questionWords, edgeRepeats, translateEstimate, fmtTokens, fmtUsd, splitQuiz, bestSentence, ocrText, needsOcr, brokenText, pageNumberIn, detectPageNumbers, fileForPrinted, printedLabel, columnOrder, pageKind, parseGlossary, glossaryFor, glossarySample, pageEdges, groupLines, isMathLine, formulaBlocks, joinFormulas, withFormulas, protectFormulas, untag, richParts } from './text.ts';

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

test('sections: chapters from the table of contents, long ones cut, or every max pages', () => {
  assert.deepEqual(sections(25, [], 10), [{ from: 1, to: 10, title: '' }, { from: 11, to: 20, title: '' }, { from: 21, to: 25, title: '' }]);
  assert.deepEqual(sections(30, [{ page: 3, title: '1 Cells' }, { page: 17, title: '2 Energy' }, { page: 17, title: '2.1 dup' }, { page: 99, title: 'out of range' }], 10), [
    { from: 1, to: 2, title: '' }, // front matter before the first chapter
    { from: 3, to: 12, title: '1 Cells' }, { from: 13, to: 16, title: '1 Cells' }, // a long chapter in two parts
    { from: 17, to: 26, title: '2 Energy' }, { from: 27, to: 30, title: '2 Energy' }, // the first title of a page is kept
  ]);
  assert.deepEqual(sections(4, [{ page: 1, title: 'Intro' }], 10), [{ from: 1, to: 4, title: 'Intro' }]);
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

test('toParagraphs: textbook layout (indent, short last line, heading size, U+2010 and soft hyphens)', () => {
  const L = (text: string, y: number, x = 0, x1 = 300, h = 10) => ({ text, y, h, x, x1 });
  const out = toParagraphs([
    L('1.1 Scarcity and Choice', 720, 0, 150, 12),
    L('Economists define opportunity cost as the micro‐', 700, 12),
    L('economic value of the next best alter­', 688),
    L('native that is forgone.', 676, 0, 120), // last line stops short
    L('Firms compare returns on an investment', 664, 0), // no indent, but previous line was short
    L('with the interest they could earn.', 652, 0, 200),
    L('Governments weigh the benefits of', 640, 12), // indented first line
    L('a new highway against schools.', 628),
  ]);
  assert.deepEqual(out.split('\n\n'), [
    '1.1 Scarcity and Choice',
    'Economists define opportunity cost as the microeconomic value of the next best alternative that is forgone.',
    'Firms compare returns on an investment with the interest they could earn.',
    'Governments weigh the benefits of a new highway against schools.',
  ]);
});

test('edgeRepeats finds running headers and page numbers only at page edges', () => {
  const page = (n: number) => [
    { text: 'PRINCIPLES OF MICROECONOMICS', edge: true },
    { text: `Body text ${n}`, edge: false },
    { text: String(n), edge: true },
  ];
  const r = edgeRepeats([page(1), page(2), page(3), page(4)]);
  assert.ok(r.has('principles of microeconomics') && r.has('#'));
  assert.ok(!r.has('body text #'), 'body lines are never dropped');
  assert.equal(edgeRepeats([[{ text: 'A one-off title', edge: true }]]).size, 0);
});

test('toParagraphs: a full-width title above a column does not split every column line', () => {
  const L = (text: string, y: number, x1 = 250, x = 0) => ({ text, y, h: 10, x, x1 });
  const out = toParagraphs([L('Chapter One Thinking Like an Economist Today', 740, 520), L('Scarcity forces choices and every', 700), L('choice has a cost that we call', 688), L('opportunity cost.', 676, 90)]);
  assert.deepEqual(out.split('\n\n'), ['Chapter One Thinking Like an Economist Today', 'Scarcity forces choices and every choice has a cost that we call opportunity cost.']);
});

test('toParagraphs: one paragraph gap among few lines splits; a sentence carried into the next column does not', () => {
  const L = (y: number, text: string, x = 72) => ({ y, h: 12, text, x, x1: x + 300 });
  assert.equal(toParagraphs([L(720, 'One line'), L(704, 'two.'), L(660, 'New para.')]), 'One line two.\n\nNew para.');
  assert.equal(toParagraphs([L(100, 'end of column ne-'), L(700, 'glect costs.', 320)]), 'end of column neglect costs.');
  assert.equal(toParagraphs([L(100, 'Done.'), L(700, 'next part', 320)]), 'Done.\n\nnext part');
});

test('translateEstimate: matches the measured page cost and skips Korean or empty pages', () => {
  const en = 'The concept is deceptively simple, yet it underlies nearly every argument. '.repeat(49); // ~3,700 chars
  const e = translateEstimate([en, '이 쪽은 한국어로 쓰여 있습니다.', '  ']);
  assert.equal(e.pages, 1);
  assert.ok(Math.abs(e.claudeUsd - 0.0413) < 0.006, String(e.claudeUsd));
  assert.equal(fmtTokens(123_456), '12.3만');
  assert.equal(fmtTokens(9_500), '9,500');
  assert.equal(fmtUsd(0.004), '$0.01 미만');
  assert.equal(fmtUsd(3.456), '$3.46');
});

test('splitQuiz: numbered questions keep their choices', () => {
  const q = '1. Which organelle makes energy?\na) nucleus\nb) mitochondria\n2) What is opportunity cost?\nQ3. True or false: cells are alive.';
  assert.deepEqual(splitQuiz(q), [
    '1. Which organelle makes energy?\na) nucleus\nb) mitochondria',
    '2) What is opportunity cost?',
    'Q3. True or false: cells are alive.',
  ]);
  // with blank lines, a block of only choices joins the question above
  assert.deepEqual(splitQuiz('1. Pick one\n\n① cell\n② atom\n\n2. Next one'), ['1. Pick one\n① cell\n② atom', '2. Next one']);
  assert.deepEqual(splitQuiz('What is a cell?'), ['What is a cell?']);
  assert.deepEqual(splitQuiz('세포란?\n(a) 단위\n(b) 원자'), ['세포란?\n(a) 단위\n(b) 원자']);
});

test('questionWords drops quiz wording; bestSentence picks the matching sentence', () => {
  assert.deepEqual(questionWords('Which of the following is true about mitochondria?'), ['mitochondria']);
  const page = 'Cells are small. Mitochondria produce energy for the cell. Plants use light.';
  assert.equal(bestSentence(page, ['mitochondria', 'energy']), 'Mitochondria produce energy for the cell.');
  assert.equal(bestSentence(page, ['zzz']), '');
});

test('ocrText: heading split off by size, lines joined across OCR blocks, hyphenation re-joined, junk dropped; needsOcr', () => {
  const L = (text: string, y0: number, h: number, x1 = 1250, confidence = 90) => ({ text, confidence, bbox: { x0: 220, y0, y1: y0 + h, x1 }, rowAttributes: { rowHeight: h, descenders: 10 } });
  const blocks = [{ paragraphs: [
    { lines: [L('Chapter 2. The Cell Factory', 277, 70, 1130), L('Ribosomes build proteins by read-', 461, 48), L('ing the genetic code.', 535, 48, 700)] },
    { lines: [L('Lysosomes break down worn-out parts of the cell', 680, 48)] },
    { lines: [L('and recycle them.', 755, 44, 700)] }, // the browser OCR puts a short last line in its own block
    { lines: [L('Golgi packages proteins.', 900, 48, 760), L('|~= ==|', 980, 48, 400, 12)] },
  ] }];
  assert.equal(ocrText(blocks).text, 'Chapter 2. The Cell Factory\n\nRibosomes build proteins by reading the genetic code.\n\nLysosomes break down worn-out parts of the cell and recycle them.\n\nGolgi packages proteins.');
  assert.equal(ocrText([]).text, '');
  assert.equal(needsOcr({ text: '' }), true);
  assert.equal(needsOcr({ text: '12' }), true);
  assert.equal(needsOcr({ text: '', ocr: true }), false);
  assert.equal(needsOcr({ text: 'Cells are the basic unit of life. Every living thing is made of cells.' }), false);
});

test('brokenText: symbol soup from a font without a character map, but not formulas or Korean', () => {
  assert.equal(brokenText('ÿþ€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ¡¢£¤¥¦§¨©ª«¬®¯°±²³´µ¶·¸¹º»¼½¾¿'), true);
  assert.equal(brokenText('\uE001\uE002\uE003 '.repeat(20)), true);
  assert.equal(brokenText('細胞是生命的基本單位所有生物都由一個或多個細胞組成細胞內發生化學反應'), true); // Han from a broken Korean font
  assert.equal(brokenText('y = 3x + 2, f(x) = x² − 4x + 4 = (x − 2)², so x = 2 when f(x) = 0. Solve 2x + 5 = 11.'), false);
  assert.equal(brokenText('세포는 생명의 기본 단위이다. 모든 생물은 하나 이상의 세포로 이루어져 있다.'), false);
  assert.equal(needsOcr({ text: 'ÿþ€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ¡¢£¤¥¦§¨©ª«¬' }), true);
  assert.equal(needsOcr({ text: 'ÿþ€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ¡¢£¤¥¦§¨©ª«¬', ocr: true }), false);
});

test('pageNumberIn: header and footer numbers, not sentences', () => {
  for (const [line, n] of [['12', 12], ['- 12 -', 12], ['Page 7', 7], ['(3)', 3], ['45쪽', 45], ['12 | Chapter 1 Thinking Like an Economist', 12],
    ['Thinking Like an Economist   13', 13], ['CHAPTER 1 · 13', 13]] as const) assert.equal(pageNumberIn(line), n, line);
  for (const line of ['1 See Mankiw (2021), chapter 1, for a fuller treatment of efficiency and specialization.', 'Chapter', 'PRINCIPLES OF MICROECONOMICS'])
    assert.equal(pageNumberIn(line), null, line);
});

test('detectPageNumbers: runs, front matter, chapter numbers and footnotes ignored, gaps filled, spreads', () => {
  // file pages: cover, contents (no numbers), then printed 1..7; p.5 is a chapter opener without a number;
  // every page header also carries the chapter number 1, p.6 has a footnote mark 2 at the bottom
  const cands = [[], [], [1], [2, 1], [3, 1], [], [5, 1, 2], [6, 1], [7, 1]];
  assert.deepEqual(detectPageNumbers(cands).map(printedLabel), ['', '', '1', '2', '3', '4', '5', '6', '7']);
  assert.deepEqual(detectPageNumbers([[12, 13], [14, 15], [16, 17]]).map(printedLabel), ['12–13', '14–15', '16–17']);
  assert.deepEqual(detectPageNumbers([[3], [3], [3]]).map(printedLabel), ['', '', ''], 'a constant number is not a page number');
  assert.deepEqual(detectPageNumbers([[9]]).map(printedLabel), [''], 'one number alone is not trusted');
});

test('fileForPrinted: exact page, spread, or nearest estimate', () => {
  const p = detectPageNumbers([[], [], [1], [2], [3], [], [5]]);
  assert.deepEqual(fileForPrinted(p, 4), { page: 6, exact: true });
  assert.deepEqual(fileForPrinted(p, 1), { page: 3, exact: true });
  assert.deepEqual(fileForPrinted(p, 9), { page: 7, exact: false }); // past the end: clamped
  assert.deepEqual(fileForPrinted(detectPageNumbers([[12, 13], [14, 15]]), 15), { page: 2, exact: true });
  assert.equal(fileForPrinted(detectPageNumbers([[], []]), 3), null);
});

test('ocrText: page numbers at the top or bottom become candidates and leave the text', () => {
  const L = (text: string, y0: number) => ({ text, confidence: 90, bbox: { x0: 220, y0, y1: y0 + 40, x1: 1200 }, rowAttributes: { rowHeight: 40, descenders: 8 } });
  const r = ocrText([{ paragraphs: [{ lines: [L('12 | Chapter 1 Basics', 40), L('Cells are the basic unit of life and every living', 400),
    L('thing is made of one or more cells, as the cell', 450), L('theory states.', 500), L('- 12 -', 2780)] }] }], 2840);
  assert.deepEqual(r.nums, [12, 12]);
  assert.equal(r.text, '12 | Chapter 1 Basics\n\nCells are the basic unit of life and every living thing is made of one or more cells, as the cell theory states.');
});

test('columnOrder: a page stored row by row reads left column then right; a far-right page number is joined back', () => {
  const L = (text: string, y: number, x: number, split = false) => ({ text, y, h: 11, x, x1: x + 200, ...(split ? { split } : {}) });
  const rows = [0, 1, 2, 3].flatMap((i) => [L(`left ${i} words words words`, 700 - i * 14, 50), L(`right ${i} words words words`, 700 - i * 14, 310, true)]);
  assert.deepEqual(columnOrder(rows).map((l) => l.text.split(' ').slice(0, 2).join(' ')), ['left 0', 'left 1', 'left 2', 'left 3', 'right 0', 'right 1', 'right 2', 'right 3']);
  const toc = [1, 2, 3, 4].flatMap((i) => [L(`Chapter ${i} A long chapter title here`, 700 - i * 14, 50), L(`${i * 10}`, 700 - i * 14, 500, true)]);
  assert.deepEqual(columnOrder(toc).map((l) => l.text), ['Chapter 1 A long chapter title here 10', 'Chapter 2 A long chapter title here 20', 'Chapter 3 A long chapter title here 30', 'Chapter 4 A long chapter title here 40']);
  assert.deepEqual(columnOrder([L('a', 1, 1)]), [L('a', 1, 1)]);
});

test('pageKind: copyright, contents, index and reference pages; body text with citations is body', () => {
  assert.equal(pageKind('Copyright\n\nHarperCollinsPublishers 1 London Bridge Street\n\nFirst published by HarperCollinsPublishers 2024\n\n© Robert Example 2024\n\nA catalogue record of this book is available from the British Library'), 'copyright');
  assert.equal(pageKind('Contents\n\nIntroduction 1 Chapter 1 Thinking Differently 15 Chapter 2 Seeing Patterns 40'), 'contents');
  assert.equal(pageKind('차례\n\n1장 세포 1 2장 효소 4'), 'contents');
  assert.equal(pageKind('abduction, 12, 45 accuracy, 3–5 Admiralty, 88 analysts, 14, 19, 102 Bletchley Park, 7, 22–30 bombes, 31 codebreakers, 9, 11 crossword, 51 dissent, 60–64 diversity, 70 errors, 81 GCHQ, 2, 5, 17 hierarchy, 93 humility, 95 intelligence, 1–4 judgment, 99 learning, 103 Morse, 13 NSA, 77 patterns, 41 signals, 37'), 'index');
  const refs = '[1] Smith, A., & Jones, B. (2019). Signals and noise in group judgment. Journal of Forecasting, 38(2), 101–118. [2] Tetlock, P. E. (2005). Expert Political Judgment. Princeton University Press. [3] Lee, K., Park, S., et al. (2021). Dissent as information. Management Science, 67(4), 2201–2219. [4] Brown, C. (2018). Team learning. In Handbook of Organizations (pp. 45–67). [5] Kim, J. (2020). Groups. [6] Park, H. (2017). Attention. Oxford University Press.';
  assert.equal(pageKind(`References\n\n${refs}`), 'references');
  assert.equal(pageKind(refs), 'references');
  const body = 'Smith and Jones (2019) argued that groups average out noise, while Tetlock (2005) showed that experts rarely beat simple rules. '.repeat(6);
  assert.equal(pageKind(body), null);
  assert.equal(pageKind('Cells are the basic unit of life. Every living thing is made of one or more cells.'), null);
});

test('glossary: parse, pick the terms on a page, sample the book; page edges for cut sentences', () => {
  const g = parseGlossary('1. GCHQ => 정부통신본부\n- traffic analysis => 통신 분석\nnot a term\nBletchley Park=>블레츨리 파크');
  assert.deepEqual(g, [{ en: 'GCHQ', ko: '정부통신본부' }, { en: 'traffic analysis', ko: '통신 분석' }, { en: 'Bletchley Park', ko: '블레츨리 파크' }]);
  assert.equal(glossaryFor(g, 'Analysts at gchq used Traffic Analysis.'), 'GCHQ => 정부통신본부\ntraffic analysis => 통신 분석');
  assert.equal(glossaryFor(g, 'Nothing here.'), '');
  const sample = glossarySample(['© 2024 All rights reserved. ISBN 978-0-00-000000-0 '.repeat(5), 'x'.repeat(300), '세포는 생명의 기본 단위이다. '.repeat(20), 'y'.repeat(1500)]);
  assert.equal(sample, 'x'.repeat(300) + '\n\n' + 'y'.repeat(1000));
  assert.equal(pageEdges('First para.\n\nThe last paragraph stops in the', 'middle of a sentence.\n\nNext para.'),
    '[end of the previous page] The last paragraph stops in the\n[start of the next page] middle of a sentence.');
  assert.equal(pageEdges(undefined, undefined), '');
});

test('groupLines keeps a superscript on its line and drops hidden items but keeps their line break', () => {
  const bit = (str: string, x: number, y: number, h = 10, eol = false, skip = false) => ({ str, x, y, w: str.length * 5, h, eol, skip });
  const ls = groupLines([bit('E = mc', 72, 700), bit('2', 102, 704, 7, true), bit('secret', 72, 680, 10, true, true), bit('Next line', 72, 680, 10, true)]);
  assert.deepEqual(ls.map((l) => l.text), ['E = mc²', 'Next line']);
  assert.equal(ls[0].hi, 711, 'the superscript raises the top of the line');
  assert.equal(ls[0].lo, 700);
});

test('groupLines writes scripts and small fractions in a sentence as one line (items from a typeset paper)', () => {
  const b = (str: string, x: number, y: number, w: number, h = 11, eol = false) => ({ str, x, y, w, h, eol });
  const text = (bits: ReturnType<typeof b>[]) => groupLines(bits).map((l) => l.text);
  // pdf.js puts a line break mark before the lower half of ½: the sentence must not break there
  assert.deepEqual(text([b('of energy', 70.9, 557.3, 43.7), b(' ', 114.6, 557.3, 4.8), b('1', 119.4, 561.6, 4.4, 7.7), b('', 119.4, 553.5, 0, 7.7, true), b('2', 119.4, 553.5, 4.4, 7.7),
    b(' ', 123.8, 553.5, 1.1, 7.7), b('𝐿', 124.9, 557.3, 7.5), b(' ', 132.4, 557.3, 3.7), b('measured', 136.1, 557.3, 40, 11, true), b('opposite', 70.9, 542.6, 40)]),
  ['of energy ¹⁄₂ 𝐿 measured', 'opposite'], 'a break mark followed by the next line still breaks');
  assert.deepEqual(text([b('𝐸', 70.9, 586.6, 8.1), b('0', 79, 583.9, 4.4, 7.7), b('. Let the energy', 84, 586.6, 70)]), ['𝐸₀. Let the energy']);
  assert.deepEqual(text([b('𝐿', 175.5, 748.8, 7.5), b('/', 183, 748.8, 5.5), b('𝑉', 188.5, 748.8, 6.4), b(' ', 195, 748.8, 2.4), b('2', 197.3, 752.8, 4.4, 7.7), b('. The fact', 202.3, 748.8, 40)]),
    ['𝐿/𝑉². The fact'], 'the spacing before an exponent is not a space');
  assert.deepEqual(text([b('1', 283.7, 665.7, 5.5), b(' ', 289.2, 665.7, 2.4), b('−', 291.6, 665.7, 8.6), b(' ', 300.2, 665.7, 4.8), b('𝑣', 305, 670.1, 4.4, 7.7), b('', 303.7, 661.9, 0, 7.7, true),
    b('𝑉', 303.7, 661.9, 5.2, 7.7), b(' ', 308.9, 661.9, 4.6, 7.7), b('cos', 313.5, 665.7, 14.7), b(' ', 328.2, 665.7, 1.8), b('𝜑', 330.1, 665.7, 7.2)]), ['1 − 𝑣/𝑉 cos 𝜑']);
  assert.deepEqual(text([b('√', 288.9, 647.6, 11), b('1', 299.9, 646.8, 5.5), b(' ', 305.4, 646.8, 2.4), b('−', 307.8, 646.8, 8.6), b(' ', 316.4, 646.8, 4.8), b('𝑣', 321.2, 651.1, 4.4, 7.7),
    b('2', 325.6, 653.3, 3.7, 5.5), b('', 319.9, 642.8, 0, 7.7, true), b('𝑉', 319.9, 642.8, 5.2, 7.7), b(' ', 325.1, 642.8, 1.6, 7.7), b('2', 326.8, 645.1, 3.7, 5.5)]), ['√1 − 𝑣²/𝑉²'], 'an exponent inside a small fraction');
  assert.deepEqual(text([b('Aldactone', 70, 500, 45, 10), b('®', 115, 504, 5, 7), b(' and H', 120, 500, 30, 10), b('+', 150, 504, 5, 7), b(' and x', 155, 500, 25, 10), b('n', 180, 504, 4, 7)]),
    ['Aldactone® and H⁺ and xⁿ'], 'a raised mark stays as it is');
  assert.deepEqual(text([b('Big', 99, 540.8, 177.8, 116), b('Small', 98.6, 495.2, 31.7, 12)]), ['BigSmall'], 'small text set under a big word is not its subscript');
});

test('formulaBlocks: an integral with its limits and a sum is one picture; two numbered equations close together stay two', () => {
  const l = (text: string, y: number, x: number, x1: number, h = 11, lo = y, hi = y + h) => ({ text, y, h, x, x1, lo, hi });
  const eq8 = [l('∫', 669.9, 214, 225), l('∞', 682.1, 225, 234, 7.7), l('0', 658.2, 220, 225, 7.7), l('𝑒^(−𝑥²)d𝑥 =', 669.9, 236, 283, 11, 669.9, 682.2), l('√', 685.2, 287, 296),
    l('𝜋', 677.3, 296, 303), l('2 ', 662.3, 292, 298), l(', ∑', 669.9, 304, 334), l('∞', 682.6, 322, 330, 7.7), l('𝑛=1', 658, 318, 334, 7.7), l('1', 677.3, 340, 346), l('𝑛² ', 662.3, 337, 348),
    l('= ', 669.9, 353, 361), l('𝜋²', 677.3, 365, 376), l('6 ', 662.3, 368, 374), l('.  (8)', 669.9, 378, 524)];
  const lines = [l('The mass of a body is a measure of its energy content.', 714.2, 71, 332), l('For a check of a different kind, the Gaussian integral gives', 699.6, 71, 332), ...eq8,
    l('which closes the paper.', 640, 71, 180), l('The end.', 625.4, 71, 120)];
  const fs = formulaBlocks(lines);
  assert.deepEqual(fs.map((f) => f.lines), [eq8.map((x) => x.text)]);
  const page = toParagraphs(joinFormulas(lines));
  assert.deepEqual(withFormulas(page.split('\n\n'), fs).flat(), ['The mass of a body is a measure of its energy content. For a check of a different kind, the Gaussian integral gives', 0,
    'which closes the paper.', 'The end.'], `the formula's pieces stay together, so they are never cut into paragraphs of their own: ${page}`);
  assert.equal(protectFormulas(page, fs).text.split('⟦F1⟧').length, 2, 'one marker for the AI');
  const two = [l('𝐸₀ = 𝐸₁ + ', 500.2, 247, 299, 11, 497.5), l('1', 507.7, 302, 308), l('2', 492.7, 302, 308), l('𝐿,  (2)', 500.2, 338, 524),
    l('𝐻₀ = 𝐻₁ + ', 463.5, 147, 200, 11, 460.8), l('1 − 𝑣/𝑉 cos 𝜑', 471.8, 219, 273, 11, 471.8, 483.8), l('√1 − 𝑣²/𝑉²', 453.7, 224, 266, 11, 448.9), l('.  (3)', 463.5, 445, 524)];
  assert.deepEqual(formulaBlocks(two).map((f) => f.lines.at(-1)), ['𝐿,  (2)', '.  (3)']);
});

test('isMathLine: display formulas, not prose that mentions one', () => {
  for (const t of ['H# − E# = K# + C', 'E = mc2', 'lim x→0 sin x / x = 1', 'α + β = γ', 'f(x) = ∑ a n x n']) assert.ok(isMathLine(t), t);
  for (const t of ['The energy E = mc2 of a body at rest is', 'N = 120 analysts were surveyed', '1) A. Einstein, Ann. d. Phys. 17. p. 891. 1905.', 'and x > 0.', 'C++', '12',
    '기회비용 = 포기한 대안 중 가장 큰 가치', '수요 증가 → 가격 상승 → 공급 증가']) assert.ok(!isMathLine(t), t);
});

test('formulaBlocks joins formula lines and their equation number into one box', () => {
  const l = (text: string, y: number, x = 72, x1 = 300) => ({ text, y, h: 10, x, x1, lo: y, hi: y + 10 });
  const fs = formulaBlocks([l('because the energy of the body changes we can put', 760), l('to be 0.', 745, 72, 100), l('H0 − E0 = K0 + C', 730, 150, 250), l('H1 − E1 = K1 + C', 715, 150, 250), l('(1)', 715, 500, 515), l('since C does not change during the emission of light.', 690), l('x = 10', 600)]);
  assert.equal(fs.length, 2);
  assert.deepEqual(fs[0].lines, ['H0 − E0 = K0 + C', 'H1 − E1 = K1 + C', '(1)']);
  assert.deepEqual(fs[0].rect, [147, 712, 518, 743], 'padded by 0.3 line heights on every side');
  assert.deepEqual(fs[1].lines, ['x = 10'], 'far below: a separate formula');
});

test('a formula built from pieces (brace parts, a numerator, "−1") is one picture and leaves no stray pieces as text', () => {
  // Einstein 1905: K0 − K1 = L{1/√(1 − (v/V)²) − 1} and K0 − K1 = L/V² · v²/2: each piece is its own text line
  const l = (text: string, y: number, x: number, x1: number, h = 10) => ({ text, y, h, x, x1, lo: y, hi: y + h });
  const lines = [l('The two differences in the form H − E have simple physical meanings, so the difference is C.', 560, 72, 520, 11),
    l('because C does not change during the emission of light. So we get:', 545, 72, 400, 11),
    l('K0 − K1 = L', 510, 200, 262), l('⎧', 520, 263, 269, 12), l('⎨', 508, 263, 269, 12), l('⎩', 496, 263, 269, 12), l('1', 520, 300, 305, 8),
    l('√1 − (v/V)2', 498, 276, 332), l('"', 506, 333, 336, 6), l('− 1', 510, 338, 352), l('⎫', 520, 354, 360, 12), l('⎬', 508, 354, 360, 12), l('⎭', 496, 354, 360, 12),
    l('The kinetic energy of the body in relation to (ξ, η, ζ) decreases as a result of the emission', 470, 72, 520, 11),
    l('of light. Neglecting fourth and higher order magnitudes we can put:', 456, 72, 420, 11),
    l('L', 432, 300, 306, 9), l('K0 − K1 =', 425, 250, 290), l('V2', 417, 298, 310, 9), l("LV''", 424, 312, 330, 8), l('n', 414, 320, 325, 6),
    l('From this equation it directly follows that the mass diminishes.', 390, 72, 450, 11)];
  const fs = formulaBlocks(columnOrder(lines));
  assert.equal(fs.length, 2);
  assert.deepEqual(fs[0].lines, ['K0 − K1 = L', '⎧', '⎨', '⎩', '1', '√1 − (v/V)2', '"', '− 1', '⎫', '⎬', '⎭']);
  assert.deepEqual(fs[0].rect, [197, 492.4, 363.6, 535.6], 'the picture takes in both braces');
  assert.deepEqual(fs[1].lines, ['L', 'K0 − K1 =', 'V2', "LV''", 'n']);
  const page = toParagraphs(columnOrder(lines)), paras = page.split('\n\n');
  const shown = withFormulas(paras, fs).map((ps) => ps.map((x) => (typeof x === 'number' ? x : x.trim())).filter((x) => x !== ''));
  assert.deepEqual(shown.flat(), ['The two differences in the form H − E have simple physical meanings, so the difference is C. because C does not change during the emission of light. So we get:',
    0, 'The kinetic energy of the body in relation to (ξ, η, ζ) decreases as a result of the emission of light. Neglecting fourth and higher order magnitudes we can put:',
    1, 'From this equation it directly follows that the mass diminishes.'], `no piece is left as text: ${JSON.stringify(paras)}`);
  const sent = protectFormulas(page, fs).text;
  assert.ok(!/[⎧⎨⎩⎫⎬⎭"]|− 1|LV/.test(sent) && sent.includes('⟦F1⟧') && sent.includes('⟦F2⟧'), sent);
});

test('withFormulas puts each formula once where its text was, in the original and in a translation', () => {
  const f = [{ lines: ['H# − E# = K# + C', 'H$ − E$ = K$ + C'] }];
  assert.deepEqual(withFormulas(['So we can put: H# − E# = K# + C H$ − E$ = K$ + C because C does not change.', 'Next paragraph.'], f),
    [['So we can put: ', 0, ' because C does not change.'], ['Next paragraph.']]);
  assert.deepEqual(withFormulas(['H#−E# = K#+C', 'H$ − E$ = K$ + C 이므로 다음을 얻는다.'], f), [[0], ['이므로 다음을 얻는다.'].map((t) => ' ' + t)],
    'spaces may differ; a formula cut across paragraphs shows once and its rest is dropped');
  assert.deepEqual(withFormulas(['H₀ − E₀ = K₀ + C 이다.'], f), [['H₀ − E₀ = K₀ + C 이다.']], 'a rewritten formula stays as text');
  const g = [{ lines: ['E = mc2', '(3)'] }];
  assert.deepEqual(withFormulas(['As (3) below shows, mass is energy.', 'E = mc2 (3)', 'From (3) we see that.'], g),
    [['As (3) below shows, mass is energy.'], [0], ['From (3) we see that.']], 'prose citing the equation number keeps it; the formula stays in its own paragraph');
  assert.deepEqual(withFormulas(['E = mc2', '(3)'], g), [[0], []], 'an equation number split off into a paragraph of its own is dropped');
});

test('protectFormulas sends a marker instead of each formula and puts the formula back in the translation', () => {
  const f = [{ lines: ['H# − E# = K# + C', 'H$ − E$ = K$ + C'] }, { lines: ['E = mc2', '(3)'] }];
  const page = 'So we can put: H# − E# = K# + C H$ − E$ = K$ + C because C does not change.\n\nE = mc2\n\n(3)\n\nFrom (3) we see that.';
  const p = protectFormulas(page, f);
  assert.equal(p.text, 'So we can put: ⟦F1⟧ because C does not change.\n\n⟦F2⟧\n\n⟦F2⟧\n\nFrom (3) we see that.', 'two lines of one formula make one marker; a cited number stays');
  const ko = p.restore('다음과 같이 쓸 수 있다: ⟦F1⟧ 빛을 내는 동안 C는 변하지 않기 때문이다.\n\n⟦ F2 ⟧\n\n⟦F2⟧\n\n(3)에서 알 수 있다. ⟦F9⟧');
  assert.deepEqual(withFormulas(ko.split('\n\n'), f), [['다음과 같이 쓸 수 있다: ', 0, ' 빛을 내는 동안 C는 변하지 않기 때문이다.'], [1], [], ['(3)에서 알 수 있다. ⟦F9⟧']],
    'the translation shows the same pictures in the same rows; an unknown marker is left as it is');
  assert.equal(protectFormulas('No formula here.', []).text, 'No formula here.');
});

test('untag drops a stray translation tag', () => {
  assert.equal(untag('<translation> 물체의 관성은 그 에너지 함량에 의존하는가?\n\n1) A. Einstein'), '물체의 관성은 그 에너지 함량에 의존하는가?\n\n1) A. Einstein');
});

test('richParts: citations in any bracket the models use, several in one, bold kept', () => {
  assert.deepEqual(richParts('세포질에서 진행【p.2】. **핵심** [p.3, p.5]; [#2 p.1] 끝 [참고] [p.x]'), [
    '세포질에서 진행', { cites: [{ page: 2 }] }, '. ', { bold: '핵심' }, ' ', { cites: [{ page: 3 }, { page: 5 }] }, '; ',
    { cites: [{ page: 1, book: 2 }] }, ' 끝 [참고] [p.x]',
  ]);
  assert.deepEqual(richParts('[p.1][참고]**'), [{ cites: [{ page: 1 }] }, '[참고]**']);
});
