import { test } from 'node:test';
import assert from 'node:assert/strict';
import { excerpt, parseRow, relabel, tableMarkdown, tableCsv } from './compare.ts';
import { toPaper, listUrl, paperMeta } from './openalex.ts';

const filler = (s: string) => `${s} ${'word '.repeat(80)}`;

test('excerpt: opening pages plus method/results/limits pages, in order, without the reference list', () => {
  const texts = [filler('Abstract. We ask whether teams learn.'), filler('Introduction and prior work.'), filler('History of the field.'), filler('History again.'),
    filler('Methods. Our sample of participants and data collection method.'), filler('Results. We find the results and findings hold.'),
    filler('Limitations and conclusion: limitations of the sample.'),
    'References\n[1] Smith, A. 2019. A paper. Journal 1, 1-2.\n[2] Lee, B. 2020. Another. Journal 2, 3-4.\n[3] Kim, C. 2021. Third. Journal 3, 5-6.\n[4] Park, D. 2018. Fourth. Press.'];
  const e = excerpt(texts);
  assert.deepEqual([...e.matchAll(/^\[p\.(\d+)\]$/gm)].map((m) => Number(m[1])), [1, 2, 5, 6, 7]);
  assert.ok(!e.includes('Smith, A. 2019'));
  assert.ok(excerpt(texts, 1500).split('[p.').length - 1 <= 3, 'stays within the budget');
});

test('parseRow reads one line per field, tolerating marks; missing fields show —', () => {
  const t = '**연구 질문:** 팀은 배우는가 [p.1]\n- 방법: 설문 [p.5]\n주요 결과 : 그렇다 [p.6]\n잡담';
  assert.deepEqual(parseRow(t, ['연구 질문', '방법', '주요 결과', '한계']), ['팀은 배우는가 [p.1]', '설문 [p.5]', '그렇다 [p.6]', '—']);
  assert.equal(relabel('설문 [p.5], [p.6]', (p) => `${p}장`), '설문 [5장], [6장]');
});

test('table exports', () => {
  const rows = [{ title: 'A | B', cells: ['x\ny', '1,2'] }];
  assert.equal(tableMarkdown(['질문', '결과'], rows), '| 자료 | 질문 | 결과 |\n| --- | --- | --- |\n| A \\| B | x y | 1,2 |');
  assert.equal(tableCsv(['질문', '결과'], rows), '﻿자료,질문,결과\nA | B,"x\ny","1,2"');
});

test('OpenAlex works become papers; list filters per kind', () => {
  const p = toPaper({ id: 'https://openalex.org/W42', doi: 'https://doi.org/10.1/X', display_name: 'Teams', publication_year: 2020,
    authorships: [{ author: { display_name: 'Amy C. Edmondson' } }], cited_by_count: 7, open_access: { oa_url: 'https://x/pdf' }, primary_location: { source: { display_name: 'ASQ' } } });
  assert.deepEqual(p, { id: 'W42', title: 'Teams', year: 2020, authors: ['Amy C. Edmondson'], venue: 'ASQ', cited: 7, doi: '10.1/X', pdf: 'https://x/pdf', url: 'https://doi.org/10.1/X' });
  assert.equal(toPaper({ id: 'https://openalex.org/W1' }).url, 'https://openalex.org/W1');
  assert.deepEqual(paperMeta(p).authors, [{ family: 'Edmondson', given: 'Amy C.' }]);
  assert.match(listUrl('refs', 'W42'), /filter=cited_by:W42&.*sort=cited_by_count:desc/);
  assert.match(listUrl('citing', 'W42'), /filter=cites:W42&/);
  assert.match(listUrl('similar', 'W42'), /filter=related_to:W42&/);
});
