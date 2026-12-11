import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findDoi, findIsbn, fromCrossref, fromGoogleBooks, parseAuthors, authorsText, reference, inText, quote, type Meta } from './cite.ts';

const kt = fromCrossref({
  type: 'journal-article', title: ['Prospect Theory: An Analysis of Decision under <i>Risk</i>'],
  author: [{ given: 'Daniel', family: 'Kahneman' }, { given: 'Amos', family: 'Tversky' }],
  issued: { 'date-parts': [[1979, 3]] }, 'container-title': ['Econometrica'], volume: '47', issue: '2', page: '263-291', publisher: 'JSTOR', DOI: '10.2307/1914185',
});
const tetlock = fromGoogleBooks({ title: 'Expert Political Judgment', subtitle: 'How Good Is It? How Can We Know?', authors: ['Philip E. Tetlock'], publisher: 'Princeton University Press', publishedDate: '2005-08-01' }, '9780691128719');

test('DOI from the first pages: trailing punctuation and an unbalanced bracket dropped', () => {
  assert.equal(findDoi(['Management Science, https://doi.org/10.1287/mnsc.2015.2275.']), '10.1287/mnsc.2015.2275');
  assert.equal(findDoi(['no doi here', 'Published (https://doi.org/10.1000/xyz123).']), '10.1000/xyz123');
  assert.equal(findDoi(['doi:10.1002/(SICI)1097-0258 text']), '10.1002/(SICI)1097-0258');
  assert.equal(findDoi(['nothing']), '');
});

test('ISBN: 13 and 10 digits with hyphens or spaces; a bad check digit is skipped', () => {
  assert.equal(findIsbn(['ISBN-13: 978-0-691-12871-0 (wrong)', 'ISBN 978-0-691-12871-9 (pbk.)']), '9780691128719');
  assert.equal(findIsbn(['ISBN 0 306 40615 2']), '0306406152');
  assert.equal(findIsbn(['ISBN 979-11-6224-1 234']), '');
});

test('Crossref and Google Books records become the same shape', () => {
  assert.equal(kt.title, 'Prospect Theory: An Analysis of Decision under Risk');
  assert.equal(kt.year, '1979');
  assert.equal(kt.type, 'article');
  assert.equal(fromCrossref({ type: 'book-chapter', author: [{ name: 'World Bank' }] }).type, 'chapter');
  assert.deepEqual(tetlock.authors, [{ family: 'Tetlock', given: 'Philip E.' }]);
  assert.equal(tetlock.year, '2005');
  assert.deepEqual(parseAuthors('Kahneman, Daniel\nAmos Tversky\n홍길동'), [{ family: 'Kahneman', given: 'Daniel' }, { family: 'Tversky', given: 'Amos' }, { family: '홍길동' }]);
  assert.equal(authorsText(kt.authors), 'Kahneman, Daniel\nTversky, Amos');
});

test('reference list entries', () => {
  assert.equal(reference(kt, 'apa'), 'Kahneman, D., & Tversky, A. (1979). Prospect Theory: An Analysis of Decision under Risk. Econometrica, 47(2), 263–291. https://doi.org/10.2307/1914185');
  assert.equal(reference(kt, 'mla'), 'Kahneman, Daniel, and Amos Tversky. "Prospect Theory: An Analysis of Decision under Risk." Econometrica, vol. 47, no. 2, 1979, pp. 263–291. https://doi.org/10.2307/1914185.');
  assert.equal(reference(kt, 'chicago'), 'Kahneman, Daniel, and Amos Tversky. "Prospect Theory: An Analysis of Decision under Risk." Econometrica 47, no. 2 (1979): 263–291. https://doi.org/10.2307/1914185.');
  assert.equal(reference(tetlock, 'apa'), 'Tetlock, P. E. (2005). Expert Political Judgment: How Good Is It? How Can We Know? Princeton University Press.');
  assert.equal(reference(tetlock, 'mla'), 'Tetlock, Philip E. Expert Political Judgment: How Good Is It? How Can We Know? Princeton University Press, 2005.');
  assert.equal(reference(tetlock, 'chicago'), 'Tetlock, Philip E. Expert Political Judgment: How Good Is It? How Can We Know? Princeton University Press, 2005.');
  const three: Meta = { type: 'article', authors: [{ family: 'Lee', given: 'Kim' }, { family: 'Park', given: 'Su' }, { family: 'Cho', given: 'Min' }], title: 'Dissent as information', year: '2021', container: 'Management Science' };
  assert.equal(reference(three, 'apa'), 'Lee, K., Park, S., & Cho, M. (2021). Dissent as information. Management Science.');
  assert.match(reference(three, 'mla'), /^Lee, Kim, et al\. "Dissent/);
  assert.match(reference(three, 'chicago'), /^Lee, Kim, Su Park, and Min Cho\. "Dissent/);
  const ko: Meta = { type: 'book', authors: [{ family: '홍', given: '길동' }], title: '경제학 원론', year: '2020', publisher: '한빛' };
  assert.equal(reference(ko, 'apa'), '홍길동 (2020). 경제학 원론. 한빛.');
  assert.equal(reference({ type: 'book', authors: [], title: 'Untitled Notes' }, 'apa'), 'Untitled Notes. (n.d.).');
});

test('BibTeX and RIS for Zotero', () => {
  assert.equal(reference(kt, 'bibtex'), [
    '@article{kahneman1979prospect,', '  author = {Kahneman, Daniel and Tversky, Amos},', '  title = {Prospect Theory: An Analysis of Decision under Risk},',
    '  journal = {Econometrica},', '  year = {1979},', '  volume = {47},', '  number = {2},', '  pages = {263--291},', '  publisher = {JSTOR},', '  doi = {10.2307/1914185}', '}'].join('\n'));
  assert.equal(reference(kt, 'ris'), ['TY  - JOUR', 'AU  - Kahneman, Daniel', 'AU  - Tversky, Amos', 'TI  - Prospect Theory: An Analysis of Decision under Risk', 'JO  - Econometrica',
    'PY  - 1979', 'VL  - 47', 'IS  - 2', 'SP  - 263', 'EP  - 291', 'PB  - JSTOR', 'DO  - 10.2307/1914185', 'ER  - '].join('\n'));
  assert.match(reference({ type: 'book', authors: [{ family: '홍길동' }], title: 'R&D 100%', year: '2020' }, 'bibtex'), /^@book\{ref2020,[\s\S]*title = \{R\\&D 100\\%\}/);
});

test('in-text citations and the quote copied from a selection', () => {
  assert.equal(inText(kt, 'apa', '265'), '(Kahneman & Tversky, 1979, p. 265)');
  assert.equal(inText(kt, 'apa', '265–266'), '(Kahneman & Tversky, 1979, pp. 265–266)');
  assert.equal(inText(kt, 'mla', '265'), '(Kahneman and Tversky 265)');
  assert.equal(inText(kt, 'chicago', '265'), '(Kahneman and Tversky 1979, 265)');
  assert.equal(inText(tetlock, 'apa'), '(Tetlock, 2005)');
  assert.equal(inText({ type: 'article', authors: [{ family: 'A' }, { family: 'B' }, { family: 'C' }], title: 'x', year: '2020' }, 'apa', '3'), '(A et al., 2020, p. 3)');
  assert.equal(quote('Losses loom\n larger than gains.', kt, 'apa', '279'), '"Losses loom larger than gains." (Kahneman & Tversky, 1979, p. 279)');
});
