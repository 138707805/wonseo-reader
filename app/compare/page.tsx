'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { all, get, put, type Book } from '@/lib/db';
import { ai } from '@/lib/ai';
import { detectPageNumbers, printedLabel } from '@/lib/text';
import { inText, type Meta } from '@/lib/cite';
import { DEFAULT_FIELDS, excerpt, parseRow, relabel, tableCsv, tableMarkdown } from '@/lib/compare';
import { saveFile } from '@/lib/save';
import { Rich } from '@/components/Rich';
import { EngineSelect } from '@/components/EngineSelect';

const MAX_BOOKS = 8;
type Cell = { text?: string; err?: string };

/** A file page's name in a book: "3장", or "3장 · 책 45쪽" when the printed number is known (as in the reader). */
function pageLabel(b: Book) {
  const printed = b.kind === 'hwp' ? [] : detectPageNumbers(b.pages.map((p) => p.nums ?? []));
  return (n: number) => (printed[n - 1] ? `${n}장 · 책 ${printedLabel(printed[n - 1])}쪽` : `${n}장`);
}

export default function Compare() {
  const router = useRouter();
  const [books, setBooks] = useState<Book[] | null>(null);
  const [metas, setMetas] = useState<Record<string, Meta | undefined>>({});
  const [picked, setPicked] = useState<string[]>([]);
  const [fieldsText, setFieldsText] = useState(DEFAULT_FIELDS.join(', '));
  const [made, setMade] = useState<{ ids: string[]; fields: string[] } | null>(null);
  const [cells, setCells] = useState<Record<string, Cell>>({});
  const [busy, setBusy] = useState('');

  useEffect(() => {
    all<Book>('books').then(async (bs) => {
      bs.sort((a, b) => b.addedAt - a.addedAt);
      setBooks(bs);
      const ms = await Promise.all(bs.map((b) => get<Meta>('cache', `${b.id}:meta`)));
      setMetas(Object.fromEntries(bs.map((b, i) => [b.id, ms[i]])));
    });
  }, []);

  if (!books) return <main className="wrap muted">불러오는 중…</main>;
  const byId = Object.fromEntries(books.map((b) => [b.id, b]));
  const fields = [...new Set(fieldsText.split(/[,\n]/).map((s) => s.trim()).filter(Boolean))].slice(0, 8);
  const name = (b: Book) => { const m = metas[b.id]; return m?.authors.length ? `${b.title} ${inText(m, 'apa')}` : b.title; };

  /** One AI call per paper (3 at a time), on a few of its pages; a row made with the same fields is reused, not paid again. */
  async function make() {
    const ids = picked, key = fields.join('\n');
    setMade({ ids, fields });
    setCells({});
    let done = 0, next = 0;
    setBusy(`비교표 만드는 중… 0/${ids.length}`);
    const one = async (id: string) => {
      try {
        const saved = await get<{ fields: string; text: string }>('cache', `${id}:compare`);
        const text = saved?.fields === key ? saved.text
          : await ai('compare', { question: key, text: excerpt(byId[id].pages.map((p) => p.text)) }, (s) => setBusy(`AI 무료 한도 대기 중… ${s}초`));
        if (saved?.fields !== key) await put('cache', `${id}:compare`, { fields: key, text });
        setCells((c) => ({ ...c, [id]: { text } }));
      } catch (e) {
        setCells((c) => ({ ...c, [id]: { err: (e as Error).message } }));
      }
      setBusy(`비교표 만드는 중… ${++done}/${ids.length}`);
    };
    await Promise.all(Array.from({ length: Math.min(3, ids.length) }, async () => { while (next < ids.length) await one(ids[next++]); }));
    setBusy('');
  }

  const rows = made ? made.ids.filter((id) => cells[id]?.text).map((id) => ({ title: name(byId[id]), cells: parseRow(cells[id].text!, made.fields).map((c) => relabel(c, pageLabel(byId[id]))) })) : [];

  return (
    <main className="wrap stack">
      <div className="row">
        <Link href="/" replace>← 서재</Link>
        <h1 style={{ margin: 0 }}>논문 비교표</h1>
        <span style={{ marginLeft: 'auto' }}><EngineSelect /></span>
      </div>
      <p className="muted">
        서재의 논문·책을 골라 같은 항목(연구 질문, 방법, 결과…)으로 나란히 봅니다. 자료마다 앞부분과 방법·결과·한계를 다룬 몇 장만 AI(가벼운 모델)에 보내고,
        칸마다 근거 장을 붙입니다. 근거를 누르면 그 장이 열리니 과제에 쓰기 전에 꼭 원문으로 확인하세요.
      </p>
      {books.length < 2 ? <p>서재에 자료가 2개 이상 있어야 비교할 수 있습니다. <Link href="/" replace>서재로</Link></p> : (
        <>
          <fieldset className="card stack">
            <legend>비교할 자료 (최대 {MAX_BOOKS}개)</legend>
            {books.map((b) => (
              <label key={b.id} className="row">
                <input type="checkbox" checked={picked.includes(b.id)} disabled={!picked.includes(b.id) && picked.length >= MAX_BOOKS}
                  onChange={(e) => setPicked((p) => (e.target.checked ? [...p, b.id] : p.filter((x) => x !== b.id)))} />
                {name(b)} <span className="muted">· {b.pageCount}장</span>
              </label>
            ))}
          </fieldset>
          <label className="field"><span className="muted">비교 항목 (쉼표로 구분, 최대 8개)</span>
            <input value={fieldsText} onChange={(e) => setFieldsText(e.target.value)} aria-label="비교 항목" />
          </label>
          <div className="row">
            <button className="primary" disabled={picked.length < 2 || !fields.length || !!busy} onClick={make}>비교표 만들기 (자료마다 AI 1번)</button>
            {rows.length > 0 && !busy && (
              <>
                <button onClick={() => saveFile('논문 비교표.md', tableMarkdown(made!.fields, rows), 'text/markdown')}>Markdown으로 저장</button>
                <button onClick={() => saveFile('논문 비교표.csv', tableCsv(made!.fields, rows), 'text/csv')}>CSV(엑셀)로 저장</button>
              </>
            )}
          </div>
        </>
      )}
      {busy && <p role="status" className="muted">{busy}</p>}
      {made && (
        <div className="table-wrap">
          <table className="compare">
            <thead><tr><th>자료</th>{made.fields.map((f) => <th key={f} scope="col">{f}</th>)}</tr></thead>
            <tbody>
              {made.ids.filter((id) => cells[id]).map((id) => (
                <tr key={id}>
                  <th scope="row"><Link href={`/book/${id}`}>{name(byId[id])}</Link></th>
                  {cells[id].err ? <td colSpan={made.fields.length} className="error">{cells[id].err}</td>
                    : parseRow(cells[id].text!, made.fields).map((c, i) => (
                      <td key={i}><Rich text={c} onCite={(p) => router.push(`/book/${id}?p=${p}`)} label={pageLabel(byId[id])} /></td>
                    ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
