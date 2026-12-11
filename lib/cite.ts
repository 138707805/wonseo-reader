// Bibliographic data for a book or paper and the citation formats students hand in. Plain text out (no italics), so it pastes anywhere.

export type Person = { family: string; given?: string };
export type Meta = {
  type: 'article' | 'book' | 'chapter';
  authors: Person[];
  title: string;
  year?: string;
  container?: string; // the journal, or the book a chapter is in
  volume?: string; issue?: string; pages?: string;
  publisher?: string;
  doi?: string; isbn?: string;
};
export type Style = 'apa' | 'mla' | 'chicago' | 'bibtex' | 'ris';
export const STYLES: [Style, string][] = [['apa', 'APA 7'], ['mla', 'MLA 9'], ['chicago', 'Chicago'], ['bibtex', 'BibTeX'], ['ris', 'RIS (Zotero·EndNote)']];

/** The paper's own DOI. Give it the first pages only: a reference list is full of other papers' DOIs. */
export function findDoi(texts: string[]): string {
  for (const t of texts) {
    const m = t.match(/\b10\.\d{4,9}\/[^\s"<>]+/);
    if (!m) continue;
    let d = m[0].replace(/[.,;:]+$/, '');
    if (d.endsWith(')') && d.split('(').length < d.split(')').length) d = d.slice(0, -1).replace(/[.,;:]+$/, ''); // "(doi.org/10.x/y)."
    return d;
  }
  return '';
}

const isbnOk = (d: string) =>
  d.length === 13 ? [...d].reduce((s, c, i) => s + +c * (i % 2 ? 3 : 1), 0) % 10 === 0
    : [...d].reduce((s, c, i) => s + (c === 'X' ? 10 : +c) * (10 - i), 0) % 11 === 0;

/** The first valid ISBN printed in the text ("ISBN 978-0-691-12871-9"), digits only; '' if none. */
export function findIsbn(texts: string[]): string {
  for (const t of texts) {
    for (const m of t.matchAll(/ISBN(?:-1[03])?[:\s]*(97[89](?:[\s-]?\d){10}|\d(?:[\s-]?\d){8}[\s-]?[\dXx])/gi)) {
      const d = m[1].replace(/[\s-]/g, '').toUpperCase();
      if (isbnOk(d)) return d;
    }
  }
  return '';
}

/** "Philip E. Tetlock" → Tetlock, Philip E.; a name without a space stays whole (홍길동). */
export function splitName(n: string): Person {
  const s = n.trim(), i = s.lastIndexOf(' ');
  return i > 0 ? { family: s.slice(i + 1), given: s.slice(0, i) } : { family: s };
}

/** One author a line, "성, 이름" or "이름 성". */
export const parseAuthors = (t: string): Person[] =>
  t.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const c = l.indexOf(',');
    return c > 0 ? { family: l.slice(0, c).trim(), given: l.slice(c + 1).trim() || undefined } : splitName(l);
  });
export const authorsText = (a: Person[]) => a.map((p) => (p.given ? `${p.family}, ${p.given}` : p.family)).join('\n');

type CrossrefDate = { 'date-parts'?: (number | null)[][] };
export type CrossrefWork = {
  type?: string; title?: string[]; subtitle?: string[];
  author?: { family?: string; given?: string; name?: string }[]; editor?: { family?: string; given?: string; name?: string }[];
  issued?: CrossrefDate; 'published-print'?: CrossrefDate; 'published-online'?: CrossrefDate;
  'container-title'?: string[]; volume?: string; issue?: string; page?: string; publisher?: string; DOI?: string; ISBN?: string[];
};
const noTags = (s?: string) => s?.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() || undefined;

export function fromCrossref(w: CrossrefWork): Meta {
  const y = [w.issued, w['published-print'], w['published-online']].map((d) => d?.['date-parts']?.[0]?.[0]).find(Boolean);
  const t = w.type ?? '';
  return {
    type: /chapter|book-section|book-part/.test(t) ? 'chapter' : /^(book|monograph|edited-book|reference-book)$/.test(t) ? 'book' : 'article',
    authors: (w.author ?? w.editor ?? []).map((a) => (a.family ? { family: a.family, given: a.given } : splitName(a.name ?? ''))).filter((a) => a.family),
    title: [noTags(w.title?.[0]), noTags(w.subtitle?.[0])].filter(Boolean).join(': '),
    year: y ? String(y) : undefined,
    container: noTags(w['container-title']?.[0]),
    volume: w.volume, issue: w.issue, pages: w.page, publisher: w.publisher,
    doi: w.DOI, isbn: w.ISBN?.[0]?.replace(/-/g, ''),
  };
}

export type GoogleVolume = { title?: string; subtitle?: string; authors?: string[]; publisher?: string; publishedDate?: string };
export const fromGoogleBooks = (v: GoogleVolume, isbn: string): Meta => ({
  type: 'book', authors: (v.authors ?? []).map(splitName), title: [v.title, v.subtitle].filter(Boolean).join(': '),
  year: v.publishedDate?.match(/\d{4}/)?.[0], publisher: v.publisher, isbn,
});

/** Look up a DOI (Crossref) or an ISBN (Google Books) from the browser: only that number is sent. */
export async function lookup(kind: 'doi' | 'isbn', id: string): Promise<Meta> {
  const url = kind === 'doi'
    ? `https://api.crossref.org/works/${id.split('/').map(encodeURIComponent).join('/')}`
    : `https://www.googleapis.com/books/v1/volumes?q=isbn:${encodeURIComponent(id)}`;
  const where = kind === 'doi' ? 'Crossref' : 'Google Books';
  const res = await fetch(url).catch(() => null);
  if (!res) throw new Error(`${where}에 연결하지 못했습니다. 인터넷 연결을 확인하거나 직접 적어 주세요.`);
  if (res.status === 404) throw new Error(`${where}에 없는 번호입니다. 직접 적어 주세요.`);
  if (!res.ok) throw new Error(`${where} 오류 (${res.status}). 잠시 뒤 다시 하거나 직접 적어 주세요.`);
  const data = await res.json();
  if (kind === 'doi') return fromCrossref(data.message);
  const v = data.items?.[0]?.volumeInfo;
  if (!v) throw new Error('Google Books에 없는 ISBN입니다. 직접 적어 주세요.');
  return fromGoogleBooks(v, id);
}

const hangul = (p: Person) => /[가-힣]/.test(p.family + (p.given ?? ''));
const end = (s: string) => (/[.?!]$/.test(s) ? s : `${s}.`);
const dash = (p?: string) => p?.replace(/\s*[-–—]+\s*/, '–');
const doiUrl = (m: Meta) => (m.doi ? ` https://doi.org/${m.doi}` : '');
const initials = (g: string) => g.split(/\s+/).filter(Boolean).map((w) => w.split('-').map((x) => `${x[0].toUpperCase()}.`).join('-')).join(' ');
const fullName = (p: Person) => (hangul(p) ? p.family + (p.given ?? '') : [p.given, p.family].filter(Boolean).join(' '));
const inverted = (p: Person) => (hangul(p) || !p.given ? fullName(p) : `${p.family}, ${p.given}`);

function apa(m: Meta) {
  const names = m.authors.map((p) => (hangul(p) || !p.given ? fullName(p) : `${p.family}, ${initials(p.given)}`));
  const who = names.length < 2 ? names[0] : names.length <= 20 ? `${names.slice(0, -1).join(', ')}, & ${names.at(-1)}` : `${names.slice(0, 19).join(', ')}, . . . ${names.at(-1)}`;
  const year = `(${m.year || 'n.d.'}).`;
  const head = who ? `${who} ${year} ${end(m.title)}` : `${end(m.title)} ${year}`;
  if (m.type === 'article') {
    const src = [m.container, m.volume && `${m.volume}${m.issue ? `(${m.issue})` : ''}`, dash(m.pages)].filter(Boolean).join(', ');
    return `${head}${src ? ` ${end(src)}` : ''}${doiUrl(m)}`;
  }
  const inBook = m.type === 'chapter' && m.container ? ` In ${m.container}${m.pages ? ` (pp. ${dash(m.pages)})` : ''}.` : '';
  return `${head}${inBook}${m.publisher ? ` ${end(m.publisher)}` : ''}${doiUrl(m)}`;
}

function mla(m: Meta) {
  const a = m.authors;
  const who = a.length === 0 ? '' : a.length === 1 ? inverted(a[0]) : a.length === 2 ? `${inverted(a[0])}, and ${fullName(a[1])}` : `${inverted(a[0])}, et al`;
  const title = m.type === 'book' ? end(m.title) : `"${end(m.title)}"`;
  const tail = m.type === 'article'
    ? [m.container, m.volume && `vol. ${m.volume}`, m.issue && `no. ${m.issue}`, m.year, m.pages && `pp. ${dash(m.pages)}`]
    : [m.type === 'chapter' && m.container, m.publisher, m.year, m.type === 'chapter' && m.pages && `pp. ${dash(m.pages)}`];
  const src = tail.filter(Boolean).join(', ');
  return [who && end(who), title, src && end(src), m.doi && `https://doi.org/${m.doi}.`].filter(Boolean).join(' ');
}

function chicago(m: Meta) {
  const a = m.authors.length > 10 ? m.authors.slice(0, 7) : m.authors;
  const names = a.map((p, i) => (i ? fullName(p) : inverted(p)));
  const who = m.authors.length > 10 ? `${names.join(', ')}, et al` : names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`;
  const title = m.type === 'book' ? end(m.title) : `"${end(m.title)}"`;
  let src: string;
  if (m.type === 'article') src = end(`${[m.container, m.volume].filter(Boolean).join(' ')}${m.issue ? `, no. ${m.issue}` : ''}${m.year ? ` (${m.year})` : ''}${m.pages ? `: ${dash(m.pages)}` : ''}`.trim());
  else src = [m.type === 'chapter' && m.container && end(`In ${m.container}${m.pages ? `, ${dash(m.pages)}` : ''}`), end([m.publisher, m.year].filter(Boolean).join(', '))].filter(Boolean).join(' ');
  return [who && end(who), title, src !== '.' && src, m.doi && `https://doi.org/${m.doi}.`].filter(Boolean).join(' ');
}

const ascii = (s = '') => s.normalize('NFKD').replace(/[^A-Za-z0-9]/g, '').toLowerCase();
export const citeKey = (m: Meta) => `${ascii(m.authors[0]?.family) || 'ref'}${m.year ?? ''}${m.title.split(/\s+/).map(ascii).find((w) => w.length > 3) ?? ''}`;
const tex = (s: string) => s.replace(/[{}]/g, '').replace(/[&%$#_]/g, (c) => `\\${c}`);

function bibtex(m: Meta) {
  const f: [string, string | undefined][] = [
    ['author', m.authors.map((p) => (p.given ? `${p.family}, ${p.given}` : p.family)).join(' and ')], ['title', m.title],
    [m.type === 'article' ? 'journal' : 'booktitle', m.type === 'book' ? undefined : m.container], ['year', m.year],
    ['volume', m.volume], ['number', m.issue], ['pages', m.pages?.replace(/\s*[-–—]+\s*/, '--')], ['publisher', m.publisher], ['doi', m.doi], ['isbn', m.isbn],
  ];
  const kind = { article: 'article', book: 'book', chapter: 'incollection' }[m.type];
  return `@${kind}{${citeKey(m)},\n${f.filter(([, v]) => v).map(([k, v]) => `  ${k} = {${tex(v!)}}`).join(',\n')}\n}`;
}

function ris(m: Meta) {
  const [sp, ep] = (m.pages ?? '').split(/\s*[-–—]+\s*/);
  const rows: [string, string | undefined][] = [
    ['TY', { article: 'JOUR', book: 'BOOK', chapter: 'CHAP' }[m.type]], ...m.authors.map((p): [string, string] => ['AU', p.given ? `${p.family}, ${p.given}` : p.family]),
    ['TI', m.title], [m.type === 'article' ? 'JO' : 'T2', m.type === 'book' ? undefined : m.container], ['PY', m.year], ['VL', m.volume], ['IS', m.issue],
    ['SP', sp], ['EP', ep], ['PB', m.publisher], ['DO', m.doi], ['SN', m.isbn],
  ];
  return `${rows.filter(([, v]) => v).map(([k, v]) => `${k}  - ${v}`).join('\n')}\nER  - `;
}

/** The reference-list entry (or BibTeX/RIS record) for the book. */
export const reference = (m: Meta, s: Style) => ({ apa, mla, chicago, bibtex, ris })[s](m);

/** In-text citation for a quote, with the printed page when known: (Tetlock, 2005, p. 12) · (Tetlock 12) · (Tetlock 2005, 12). */
export function inText(m: Meta, s: Style, page?: string) {
  const a = m.authors, fam = (p: Person) => (hangul(p) ? fullName(p) : p.family);
  const who = a.length === 0 ? `"${m.title.length > 40 ? `${m.title.slice(0, 40).trim()}…` : m.title}"`
    : a.length === 1 ? fam(a[0]) : a.length === 2 ? `${fam(a[0])} ${s === 'mla' || s === 'chicago' ? 'and' : '&'} ${fam(a[1])}` : `${fam(a[0])} et al.`;
  const pg = page ? (page.includes('–') || page.includes('-') ? `pp. ${dash(page)}` : `p. ${page}`) : '';
  if (s === 'mla') return `(${[who, page && dash(page)].filter(Boolean).join(' ')})`;
  if (s === 'chicago') return `(${who} ${m.year || 'n.d.'}${page ? `, ${dash(page)}` : ''})`;
  return `(${[who, m.year || 'n.d.', pg].filter(Boolean).join(', ')})`;
}

/** A quote ready to paste: "…" (Author, Year, p. N). */
export const quote = (text: string, m: Meta, s: Style, page?: string) => `"${text.replace(/\s+/g, ' ').trim()}" ${inText(m, s, page)}`;
