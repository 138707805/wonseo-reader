'use client';
import { useState } from 'react';
import { authorsText, citeKey, findDoi, findIsbn, lookup, parseAuthors, reference, STYLES, type Meta, type Style } from '@/lib/cite';
import { pageKind } from '@/lib/text';
import { saveFile } from '@/lib/save';
import type { Book } from '@/lib/db';

type Form = Omit<Record<keyof Meta, string>, 'type'> & { type: Meta['type'] };
const toForm = (m: Meta): Form => ({
  type: m.type, authors: authorsText(m.authors), title: m.title, year: m.year ?? '', container: m.container ?? '', volume: m.volume ?? '',
  issue: m.issue ?? '', pages: m.pages ?? '', publisher: m.publisher ?? '', doi: m.doi ?? '', isbn: m.isbn ?? '',
});
const toMeta = (f: Form, fallbackTitle: string): Meta => {
  const v = (s: string) => s.trim() || undefined;
  return {
    type: f.type, authors: parseAuthors(f.authors), title: f.title.trim() || fallbackTitle, year: v(f.year), container: f.type === 'book' ? undefined : v(f.container),
    volume: f.type === 'article' ? v(f.volume) : undefined, issue: f.type === 'article' ? v(f.issue) : undefined, pages: f.type === 'book' ? undefined : v(f.pages),
    publisher: v(f.publisher), doi: v(f.doi), isbn: v(f.isbn),
  };
};

/** The number that identifies the book: a paper's DOI on its first pages, else an ISBN on the copyright pages (front or back). */
export function detectId(book: Book): string {
  const texts = book.pages.map((p) => p.text);
  return findDoi(texts.slice(0, 3).filter((t) => pageKind(t) !== 'references')) || findIsbn([...texts.slice(0, 12), ...texts.slice(-3)]);
}

/** Bibliographic data (fetched by DOI/ISBN or typed in), saved as it is edited, and the reference in the chosen style. */
export function CitePanel({ book, meta, onSave, style, onStyle }: { book: Book; meta: Meta | null; onSave: (m: Meta) => void; style: Style; onStyle: (s: Style) => void }) {
  const [form, setForm] = useState(() => toForm(meta ?? { type: 'book', authors: [], title: book.title }));
  const [num, setNum] = useState(() => meta?.doi || meta?.isbn || detectId(book));
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const cur = toMeta(form, book.title);
  const text = reference(cur, style);

  const edit = (patch: Partial<Form>) => { const f = { ...form, ...patch }; setForm(f); onSave(toMeta(f, book.title)); };

  async function fetchMeta() {
    const v = num.trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '');
    const isbn = findIsbn([`ISBN ${v}`]);
    const kind = /^10\.\d{4,9}\//.test(v) ? 'doi' : isbn ? 'isbn' : null;
    if (!kind) { setErr('DOI(10.으로 시작)나 ISBN(10자리·13자리)을 넣어 주세요.'); return; }
    setBusy(true); setErr(''); setMsg('');
    try {
      const got = await lookup(kind, kind === 'doi' ? v : isbn);
      const next = { ...got, title: got.title || book.title };
      setForm(toForm(next)); onSave(next);
      setMsg(`${kind === 'doi' ? 'Crossref' : 'Google Books'}에서 가져와 저장했습니다. 틀린 곳이 있으면 아래에서 고치세요(바로 저장됨).`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const field = (k: Exclude<keyof Form, 'type' | 'authors'>, label: string, width?: number) => (
    <label className="field" style={width ? { width } : undefined}><span className="muted">{label}</span><input value={form[k]} onChange={(e) => edit({ [k]: e.target.value })} /></label>
  );

  return (
    <div className="stack">
      <p className="muted">
        참고문헌 목록에 넣을 글, 본문 인용(저자, 연도, 쪽), Zotero·EndNote용 파일을 만듭니다. 원문에서 문장을 드래그하고 &lsquo;인용 복사&rsquo;를 누르면
        따옴표와 책에 인쇄된 쪽 번호가 붙어 복사됩니다.
      </p>
      <form className="row" onSubmit={(e) => { e.preventDefault(); fetchMeta(); }}>
        <input value={num} onChange={(e) => setNum(e.target.value)} placeholder="10.1287/… 또는 978-…" aria-label="DOI 또는 ISBN" style={{ flex: 1, minWidth: 200 }} />
        <button className="primary" disabled={busy || !num.trim()}>{busy ? '가져오는 중…' : '서지 정보 가져오기'}</button>
      </form>
      <p className="muted">{detectId(book) ? '파일 앞쪽에서 찾은 번호를 넣어 두었습니다. ' : '파일에서 DOI·ISBN을 찾지 못했습니다. 알면 넣고, 모르면 아래에 직접 적으세요. '}
        가져오기를 누르면 이 번호만 Crossref(DOI)나 Google Books(ISBN)에 보냅니다.</p>
      {msg && <p role="status">{msg}</p>}
      {err && <p role="alert" className="error">{err}</p>}

      <section className="card stack" aria-label="서지 정보">
        <div className="row">
          <label className="field"><span className="muted">종류</span>
            <select value={form.type} onChange={(e) => edit({ type: e.target.value as Meta['type'] })}>
              <option value="article">논문(학술지)</option><option value="book">책</option><option value="chapter">책의 한 장(편저)</option>
            </select>
          </label>
          {field('year', '연도', 90)}
        </div>
        <label className="field"><span className="muted">저자 (한 줄에 한 명: 성, 이름)</span>
          <textarea rows={Math.max(2, form.authors.split('\n').length)} value={form.authors} placeholder={'Kahneman, Daniel\nTversky, Amos'} onChange={(e) => edit({ authors: e.target.value })} />
        </label>
        {field('title', form.type === 'chapter' ? '장 제목' : '제목')}
        {form.type !== 'book' && field('container', form.type === 'article' ? '학술지 이름' : '실린 책 제목')}
        <div className="row">
          {form.type === 'article' && <>{field('volume', '권', 80)}{field('issue', '호', 80)}</>}
          {form.type !== 'book' && field('pages', '쪽 범위', 120)}
          {field('publisher', '출판사', 200)}
        </div>
        <div className="row">{field('doi', 'DOI', 260)}{field('isbn', 'ISBN', 180)}</div>
      </section>

      <section className="card stack" aria-label="인용">
        <div className="row">
          <select value={style} onChange={(e) => onStyle(e.target.value as Style)} aria-label="인용 형식">
            {STYLES.map(([s, label]) => <option key={s} value={s}>{label}</option>)}
          </select>
          <button onClick={() => navigator.clipboard.writeText(text).then(() => setMsg('참고문헌을 복사했습니다.'), () => setErr('복사하지 못했습니다.'))}>복사</button>
          <button onClick={() => saveFile(`${citeKey(cur)}.bib`, reference(cur, 'bibtex'))}>BibTeX 파일</button>
          <button onClick={() => saveFile(`${citeKey(cur)}.ris`, reference(cur, 'ris'), 'application/x-research-info-systems')}>RIS 파일</button>
        </div>
        <pre className="ref" aria-label="참고문헌">{text}</pre>
        {!cur.authors.length && <p className="muted">저자와 연도를 적으면 인용이 완성됩니다.</p>}
        <p className="muted">학술지마다 세부 규칙(대소문자, 기울임꼴 등)이 조금씩 다르니 제출 전에 한 번 확인하세요.</p>
      </section>
    </div>
  );
}
