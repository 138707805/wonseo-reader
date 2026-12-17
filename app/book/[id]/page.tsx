'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { all, cacheEntries, get, put, type Book, type Page, touched } from '@/lib/db';
import { ai, getStatus, type Price } from '@/lib/ai';
import { bestSentence, chunkPages, detectPageNumbers, fileForPrinted, fmtTokens, fmtUsd, isKorean, needsOcr, printedLabel, questionWords, rankPages, searchPages, sections, splitQuiz, translateEstimate, glossaryFor, glossarySample, pageEdges, pageKind, parseGlossary, PAGE_KIND_LABEL, protectFormulas, untag, withFormulas, type Formula } from '@/lib/text';
import type { Pdf } from '@/lib/pdf';
import { Rich } from '@/components/Rich';
import { EngineSelect } from '@/components/EngineSelect';
import { CitePanel } from '@/components/CitePanel';
import { NotesPanel } from '@/components/NotesPanel';
import { RelatedPanel } from '@/components/RelatedPanel';
import { quote, inText, type Meta, type Style } from '@/lib/cite';
import { sentenceAround, type Note, type Word } from '@/lib/study';
import { saveFile } from '@/lib/save';

type Tab = 'tr' | 'sum' | 'ask' | 'quiz' | 'find' | 'notes' | 'cite' | 'glossary' | 'hidden' | 'all';
type QuizItem = { q: string; pages: number[]; sentence: string; answer?: string; err?: string };
/** One question and answer of the book conversation (cache `chat`); books: what #1, #2 … meant when asked across the library. */
type Turn = { q: string; a: string; at: number; page: number; books?: { id: string; title: string }[] };
const MAX_SUMMARY_PAGES = 60;
const MAX_QUIZ = 20;
const MAX_TRANSLATE_PAGES = 50; // one run; the free engine allows 100 requests per IP per day

/** The search word (yellow) and the student's highlights (green) in a paragraph; a highlight may span lines. */
function Highlight({ text, q, marks = [] }: { text: string; q: string; marks?: string[] }) {
  const qs = q.trim(), parts = [...new Set([...(qs.length > 1 ? [qs] : []), ...marks.flatMap((m) => m.split(/\n+/)).map((m) => m.trim()).filter((m) => m.length > 1)])];
  if (!parts.length) return <>{text}</>;
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const re = new RegExp(`(${parts.sort((a, b) => b.length - a.length).map(esc).join('|')})`, 'gi');
  return <>{text.split(re).map((s, i) => (i % 2 ? <mark key={i} className={s.toLowerCase() === qs.toLowerCase() ? undefined : 'hl'}>{s}</mark> : s))}</>;
}

/** A page's display formulas: none for a scanned page (its text came from OCR) or a book without its PDF. */
async function pageFormulas(pdf: Pdf | null, pg: Page | undefined, n: number) {
  if (!pdf || !pg || pg.ocr) return null;
  const { scanFormulas } = await import('@/lib/pdf');
  return scanFormulas(pdf, n, pg.hidden.map((h) => h.text));
}

/**
 * A display formula cut from the page image: its text from the PDF is often wrong (flattened fractions, unmapped symbols).
 * Marked '원본' so it is not taken for the AI's work; a click shows where it is on the page.
 */
type Lay = 'text' | 'image' | 'all' | 'ko';
type Col = 'img' | 'src' | 'ko' | 'tool';
/** Ways to lay out the reading view, columns left to right. */
const LAYOUTS: Record<Lay, { cols: Col[]; label: string; title: string }> = {
  text: { cols: ['src', 'ko'], label: '글자 | 해석', title: '원서에서 읽어 낸 글자와 해석을 나란히(문단끼리 줄 맞춤)' },
  image: { cols: ['img', 'ko'], label: '원본 쪽 | 해석', title: 'PDF 원본 쪽 그림과 해석을 나란히' },
  all: { cols: ['img', 'src', 'ko'], label: '원본 쪽 | 글자 | 해석', title: '원본 쪽 그림, 원서 글자, 해석을 한 번에' },
  ko: { cols: ['ko'], label: '해석만', title: '해석만 읽기 좋은 폭으로' },
};
const GAP = 32, MIN_COL = 0.15; // px between columns (.reader column-gap); narrowest column, as a share of the width
const FS_MIN = 12, FS_MAX = 30; // reading text size range in px (17 by default)
/** Close the open top menus (더보기, 보기, 해석 설정), except the one holding `keep`. */
const closeMenus = (keep?: Node | null) => document.querySelectorAll<HTMLDetailsElement>('details.menu[open]').forEach((d) => { if (!keep || !d.contains(keep)) d.open = false; });

const FLOW_BEFORE = 4, FLOW_AFTER = 8; // the scroll view fills these many pages above and below the one being read
let lastInput = 0; // when the reader last wheeled, touched, clicked or pressed a key (the scroll view sets it)
/**
 * The scroll view: bring page p to the top and keep it there for a few frames while the pages around it are drawn
 * (off-screen ones only had a guessed height), until the reader scrolls on their own.
 */
function scrollToPage(p: number) {
  const el = document.getElementById(`pg-${p}`);
  if (!el) return false;
  const start = performance.now();
  let n = 0;
  const step = () => {
    if (lastInput > start) return;
    if (Math.abs(el.getBoundingClientRect().top - parseFloat(getComputedStyle(el).scrollMarginTop)) > 2) el.scrollIntoView();
    if (++n < 20) requestAnimationFrame(step);
  };
  step();
  return true;
}

function FormulaImg({ pdf, page, f, scale, onLocate }: { pdf: Pdf; page: number; f: Formula; scale: number; onLocate?: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    import('@/lib/pdf').then(({ drawFormula }) => ref.current && drawFormula(pdf, page, f.rect, scale, ref.current)).catch(() => {});
  }, [pdf, page, f, scale]);
  const w = (f.rect[2] - f.rect[0]) * scale, h = (f.rect[3] - f.rect[1]) * scale;
  if (!onLocate) return ( // the scroll view has no page image to point at
    <span className="formula" role="img" aria-label={`수식, 원본 쪽 그림: ${f.lines.join(' ')}`} title="원본 PDF 쪽에서 잘라 온 그림입니다(PDF 글자로는 수식이 자주 깨짐).">
      <canvas ref={ref} width={Math.ceil(w)} height={Math.ceil(h)} style={{ width: w }} aria-hidden="true" />
      <span className="tag" aria-hidden="true">원본</span>
    </span>
  );
  return (
    <button type="button" className="formula" onClick={onLocate} title="원본 PDF 쪽에서 잘라 온 그림입니다(PDF 글자로는 수식이 자주 깨짐). 누르면 원본 쪽에서 위치를 보여 줍니다."
      aria-label={`수식, 원본 쪽 그림: ${f.lines.join(' ')}. 누르면 원본 쪽에서 위치를 보여 줍니다`}>
      <canvas ref={ref} width={Math.ceil(w)} height={Math.ceil(h)} style={{ width: w }} aria-hidden="true" />
      <span className="tag" aria-hidden="true">원본</span>
    </button>
  );
}

type PageMath = { scale: number; formulas: Formula[] } | null;
/**
 * One page of the scroll view: each original paragraph beside its translation (stacked on a phone), display formulas as
 * pictures from the page in both. Only pages near the one being read are filled (live); the rest are empty boxes of their
 * measured or estimated height (est), so a book of a thousand pages scrolls like a short one. Memoized: the page in view
 * changes while scrolling and must not redraw every page of the book.
 */
const FlowPage = memo(function FlowPage({ p, label, pg, ko, q, notes, busy, act, live, est, pdf, fm, fs, measure }: {
  p: number; label: string; pg: Page; ko?: string; q: string; notes: Note[]; busy: boolean; act: RefObject<(p: number) => void>;
  live: boolean; est: number; pdf: Pdf | null; fm?: PageMath; fs: number; measure: (el: HTMLElement | null) => (() => void) | undefined;
}) {
  if (!live) return <section id={`pg-${p}`} className="flow-page" data-page={p} aria-label={label} style={{ height: est }} />;
  const paras = pg.text ? pg.text.split('\n\n') : [], kr = ko ? ko.split(/\n{2,}/) : [], korean = isKorean(pg.text);
  const marks = notes.filter((n) => n.page === p).map((n) => n.text);
  const f = pdf && fm?.formulas.length ? fm : null;
  const sp = f ? withFormulas(paras, f.formulas) : paras.map((t) => [t]), kp = f ? withFormulas(kr, f.formulas) : kr.map((t) => [t]);
  const show = (ps: (string | number)[], text: (t: string) => ReactNode) =>
    ps.map((x, k) => (typeof x === 'number' ? <FormulaImg key={k} pdf={pdf!} page={p} f={f!.formulas[x]} scale={(f!.scale * fs) / 17} /> : <Fragment key={k}>{text(x)}</Fragment>));
  const src = (ps: (string | number)[], i: number) => <p key={i} className="src" lang={korean ? 'ko' : 'en'}>{show(ps, (t) => <Highlight text={t} q={q} marks={marks} />)}</p>;
  const tr = (ps: (string | number)[], i: number) => <p key={i} className="ko" lang="ko">{show(ps, (t) => t)}</p>;
  const only = (ps: (string | number)[]) => ps.length > 0 && ps.every((x) => typeof x === 'number'); // a paragraph that is just a formula
  return (
    <section id={`pg-${p}`} className="flow-page" data-page={p} aria-label={label} ref={measure}>
      <h3 className="flow-head">{label}{pg.hidden.length > 0 && <span className="error"> · 숨은 글자 {pg.hidden.length}곳(AI에는 보내지 않음)</span>}</h3>
      {!paras.length ? <p className="muted">이 장에서 글자를 찾지 못했습니다(그림만 있는 쪽일 수 있음). &lsquo;장씩 넘기기&rsquo;에서 원본 쪽 그림으로 보세요.</p>
        : korean ? <div className="pair one">{sp.map((ps, i) => ps.length > 0 && src(ps, i))}</div>
        : kr.length === paras.length ? sp.map((ps, i) => (!ps.length && !kp[i].length ? null
          : only(ps) && ps.join() === kp[i].join() ? <div key={i} className="pair one">{src(ps, i)}</div> // the same picture on both sides: once
          : <div key={i} className="pair">{src(ps, i)}{tr(kp[i], i)}</div>))
        : (
          <div className="pair">
            <div>{sp.map((ps, i) => ps.length > 0 && src(ps, i))}</div>
            {ko ? <div lang="ko">{kp.map((ps, i) => ps.length > 0 && tr(ps, i))}</div>
              : <div className="tr-btn"><button className="primary" onClick={() => act.current(p)} disabled={busy}>{p}장 해석하기</button></div>}
          </div>
        )}
    </section>
  );
});

export default function Reader() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [book, setBook] = useState<Book | null | undefined>();
  const [pdf, setPdf] = useState<Pdf | null>(null);
  const [page, setPage] = useState(1);
  const [jump, setJump] = useState('1');
  const [bookJump, setBookJump] = useState('');
  const [jumpNote, setJumpNote] = useState<{ page: number; text: string } | null>(null);
  const [lay, setLay] = useState<Lay>('text'); // the saved choice; a tool or a formula click may switch it for now
  const [widths, setWidths] = useState<Record<string, number[]>>({}); // column shares per set of columns, e.g. 'img src ko'
  const [resized, setResized] = useState(0); // redraws the page image at its new width
  const [fs, setFs] = useState(17); // reading text size in px (original and translation)
  const [tab, setTab] = useState<Tab>('tr');
  const [query, setQuery] = useState('');
  const [auto, setAuto] = useState(false);
  const [tr, setTr] = useState<string | null>(null);
  const [flow, setFlow] = useState<'page' | 'scroll'>('page'); // turn page by page, or scroll through the book
  const [guide, setGuide] = useState(false); // 처음 쓰는 사람용 사용법 (once, then from the 사용법 button)
  const [trs, setTrs] = useState<Record<number, string> | null>(null); // the scroll view's saved translations, by page
  const [sums, setSums] = useState<Record<string, string>>({}); // saved summaries by range 'a-b'
  const [outline, setOutline] = useState<{ page: number; title: string }[] | null>(null); // the PDF's chapters; null: not read yet
  const flowAct = useRef<(p: number) => void>(() => {}); // the scroll view's 'N장 해석하기'
  const [flowMath, setFlowMath] = useState<Record<number, PageMath>>({}); // the scroll view's formulas, by page, for pages read so far
  const scanned = useRef(new Set<number>());
  const heights = useRef(new Map<number, number>()), perChar = useRef<number | null>(null); // the scroll view's page heights, px per character
  const sizes = useRef<ResizeObserver | null>(null);
  const measure = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    sizes.current ??= new ResizeObserver((es) => {
      for (const e of es) heights.current.set(Number((e.target as HTMLElement).dataset.page), (e.target as HTMLElement).offsetHeight);
      // Estimate unread pages from the first ones read, then keep that: a changing guess would move the page being read.
      const b = bookRef.current, ms = [...heights.current];
      if (perChar.current === null && b && ms.length >= 8) perChar.current = ms.reduce((n, [p, h]) => n + h - 48, 0) / Math.max(1, ms.reduce((n, [p]) => n + (b.pages[p - 1]?.text.length ?? 0), 0));
    });
    sizes.current.observe(el);
    return () => sizes.current?.unobserve(el);
  }, []);
  const [trRange, setTrRange] = useState({ from: 1, to: 1 });
  const [price, setPrice] = useState<Price>();
  useEffect(() => { getStatus().then((s) => setPrice(s.translatePrice)); }, []);
  const [collected, setCollected] = useState<{ p: number; t: string }[] | null>(null);
  const [glossary, setGlossary] = useState<string | null>(null); // null: not made yet for this book
  const [glossaryEdit, setGlossaryEdit] = useState('');
  const [skipped, setSkipped] = useState('');
  const [meta, setMeta] = useState<Meta | null | undefined>(); // undefined while loading; null: not entered yet
  const [citeStyle, setCiteStyle] = useState<Style>('apa');
  const [notes, setNotes] = useState<Note[]>([]);
  const [words, setWords] = useState<Word[]>([]);
  const [toast, setToast] = useState('');
  const [meaning, setMeaning] = useState<{ q: string; words: string[]; hits: { page: number; sentence: string }[] } | null>(null);
  const [synced, setSynced] = useState(0); // bumped when sync changed this book (lib/sync.ts): read it again
  useEffect(() => {
    const on = (e: Event) => {
      if (!(e as CustomEvent<string[]>).detail.includes(id)) return;
      get<Book>('books', id).then((b) => { if (b) { if (bookRef.current) bookRef.current = b; setBook(b); } });
      setSynced((n) => n + 1);
    };
    addEventListener('sync-applied', on);
    return () => removeEventListener('sync-applied', on);
  }, [id]);
  useEffect(() => {
    get<string>('cache', `${id}:glossary`).then((g) => { setGlossary(g ?? null); setGlossaryEdit(g ?? ''); });
    get<Meta>('cache', `${id}:meta`).then((m) => setMeta(m ?? null));
    get<Note[]>('cache', `${id}:notes`).then((n) => setNotes(n ?? []));
    get<Word[]>('cache', `${id}:vocab`).then((w) => setWords(w ?? []));
    get<Turn[]>('cache', `${id}:chat`).then((c) => setChat(c ?? []));
  }, [id, synced]);
  useEffect(() => {
    setCiteStyle((localStorage.getItem('citeStyle') as Style) || 'apa');
    const l = localStorage.getItem('layout');
    if (l && l in LAYOUTS) setLay(l as Lay);
    try { setWidths(JSON.parse(localStorage.getItem('columnWidths') ?? '{}')); } catch { /* none saved */ }
    const f = Number(localStorage.getItem('fontSize'));
    if (f >= FS_MIN && f <= FS_MAX) setFs(f);
    setFlow(localStorage.getItem('flow') === 'scroll' ? 'scroll' : 'page');
    setGuide(!localStorage.getItem('guideSeen'));
    setOutline(null);
  }, [id]);
  const stopRef = useRef(false);
  const [bulk, setBulk] = useState(false);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [sum, setSum] = useState({ from: 1, to: 1, text: '' });
  const [ask, setAsk] = useState({ q: '', scope: 'book' as 'book' | 'all' });
  const [chat, setChat] = useState<Turn[]>([]);
  const [askSel, setAskSel] = useState<{ text: string; page: number } | null>(null); // a passage picked with '이 부분 질문'
  const askRef = useRef<HTMLTextAreaElement>(null);
  const [quizText, setQuizText] = useState('');
  const [quiz, setQuiz] = useState<QuizItem[]>([]);
  const [quizAi, setQuizAi] = useState(true);
  const [ocr, setOcr] = useState<{ done: number; total: number; error?: string } | null>(null);
  const ocrRun = useRef<{ stop: boolean } | null>(null); // the OCR run in progress; a new run or leaving the book stops it
  const bookRef = useRef<Book | null>(null);
  const [sel, setSel] = useState('');
  const [selPage, setSelPage] = useState(1); // the page the selection is on (the scroll view shows many)
  const [explain, setExplain] = useState<{ src: string; text: string } | null>(null);
  const [sheet, setSheet] = useState<{ w: number; h: number } | null>(null); // the drawn page's size in PDF units
  const [noFile, setNoFile] = useState(false); // a book brought by a backup file, before its PDF is added
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgWrapRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ x: number; y: number; sel: string } | null>(null);
  const wrapRef = useRef<HTMLElement>(null), readerRef = useRef<HTMLDivElement>(null); // the area a swipe starts on; the columns that follow it
  const [math, setMath] = useState<{ page: number; scale: number; formulas: Formula[] } | null>(null);
  const [spot, setSpot] = useState<number | null>(null); // the formula to point out on the page image
  const spotRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef(1);
  pageRef.current = page;

  const go = useCallback((n: number) => {
    if (!book) return;
    const p = Math.min(book.pageCount, Math.max(1, Math.round(n) || 1));
    setPage(p);
    setJump(String(p));
    if (!(p > 1 && scrollToPage(p))) window.scrollTo({ top: 0 }); // the scroll view: to that page
  }, [book]);

  // Two numbers for a page: its place in the file ("12장", counted 1…pageCount) and the number printed in the book ("책 5쪽").
  const printed = useMemo(() => (book && book.kind !== 'hwp' ? detectPageNumbers(book.pages.map((p) => p.nums ?? [])) : []), [book]);
  const hasPrinted = printed.filter(Boolean).length >= 2;
  const at = (n: number) => (printed[n - 1] ? `${n}장 · 책 ${printedLabel(printed[n - 1])}쪽` : `${n}장`);
  useEffect(() => { setBookJump(printed[page - 1] ? String(printed[page - 1]!.n) : ''); }, [printed, page]);

  function toPrinted(want: number) {
    const r = fileForPrinted(printed, want);
    if (!r) return;
    go(r.page);
    setJumpNote(r.exact ? null : { page: r.page, text: `책 ${want}쪽이 인쇄된 장을 찾지 못해 가장 가까운 ${at(r.page)}으로 왔습니다.` });
  }

  // Load the book and its PDF.
  useEffect(() => {
    let doc: Pdf | undefined;
    let alive = true;
    (async () => {
      const b = await get<Book>('books', id);
      setBook(b ?? null);
      if (!b) return;
      const params = new URLSearchParams(location.search);
      const p = Math.min(b.pageCount, Math.max(1, Number(params.get('p')) || 1));
      const q = params.get('q') ?? '';
      setPage(p); setJump(String(p)); setQuery(q); if (q) setTab('find');
      setSum({ from: p, to: Math.min(b.pageCount, p + 9), text: '' });
      setTrRange({ from: p, to: b.pageCount });
      setAuto(localStorage.getItem('autoTranslate') === '1');
      const file = b.kind === 'hwp' ? undefined : await get<Blob>('files', id);
      setNoFile(b.kind !== 'hwp' && !file);
      if (file) {
        const { openPdf } = await import('@/lib/pdf');
        doc = await openPdf(await file.arrayBuffer());
        setPdf(doc);
        bookRef.current = b;
        if (b.pages.some((pg) => !pg.nums)) { // added before printed page numbers were read: scan the text layer once (fast)
          const { scanNumbers } = await import('@/lib/pdf');
          const nums = await scanNumbers(doc);
          if (!alive || bookRef.current?.id !== b.id) return;
          bookRef.current = { ...bookRef.current, pages: bookRef.current.pages.map((pg, i) => ({ ...pg, nums: pg.nums ?? nums[i] ?? [] })) };
          setBook(bookRef.current);
          await put('books', b.id, bookRef.current);
        }
        const { readPages, TEXT_VERSION } = await import('@/lib/pdf');
        if ((b.textVersion ?? 1) < TEXT_VERSION) { // read before formulas and scripts were kept together: read the text layer again once (nothing is drawn)
          const fresh = await readPages(doc, () => {}, b.pages.map((pg) => pg.hidden));
          if (!alive || bookRef.current?.id !== b.id) return;
          bookRef.current = { ...bookRef.current, textVersion: TEXT_VERSION, pages: bookRef.current.pages.map((pg, i) => (pg.ocr || !fresh[i] ? pg : { ...pg, text: fresh[i].text })) };
          setBook(bookRef.current);
          await put('books', b.id, bookRef.current);
        }
        readScans(bookRef.current, doc, p);
      }
    })();
    return () => { alive = false; if (ocrRun.current) ocrRun.current.stop = true; doc?.loadingTask.destroy(); };
  }, [id]);

  /** Scanned pages have no text layer: read them by OCR, the open page first, saving each page so a later visit resumes. */
  async function readScans(b: Book, doc: Pdf, from: number) {
    const todo = b.pages.map((p, i) => i + 1).filter((n) => needsOcr(b.pages[n - 1]));
    if (!todo.length) return;
    todo.sort((x, y) => (x < from ? x + b.pageCount : x) - (y < from ? y + b.pageCount : y));
    if (ocrRun.current) ocrRun.current.stop = true;
    const run = { stop: false };
    ocrRun.current = run;
    let done = 0;
    setOcr({ done, total: todo.length });
    try {
      const { ocrPages } = await import('@/lib/ocr');
      await ocrPages(doc, todo, async (n, text, nums) => {
        const cur = bookRef.current;
        if (run.stop || !cur || cur.id !== b.id) return; // never write one book's pages into another
        const pages = cur.pages.slice();
        pages[n - 1] = { ...pages[n - 1], text: text || pages[n - 1].text, ocr: true, nums: [...new Set([...(pages[n - 1].nums ?? []), ...nums])] };
        bookRef.current = { ...cur, pages };
        setBook(bookRef.current);
        await put('books', b.id, bookRef.current);
        setOcr({ done: ++done, total: todo.length });
      }, () => run.stop);
      if (!run.stop) setOcr(null);
    } catch (e) {
      if (!run.stop) setOcr({ done, total: todo.length, error: (e as Error).name === 'QuotaExceededError' ? '기기 저장 공간이 부족합니다. 안 쓰는 책을 지워 주세요.' : (e as Error).message });
    }
  }

  // Remember position; load cached translation.
  useEffect(() => {
    if (!book) return;
    localStorage.setItem(`last:${id}`, String(page));
    touched.add(id); // the reading position syncs too
    history.replaceState(null, '', `?p=${page}${query ? `&q=${encodeURIComponent(query)}` : ''}`);
    setTr(null); setErr(''); setSpot(null);
    if (flow === 'page') setSel(''); // the scroll view keeps a selection while the page in view changes
    let alive = true, timer = 0;
    get<string>('cache', `${id}:tr:${page}`).then((t) => {
      if (!alive) return; // the reader already moved on
      if (t) setTr(untag(t));
      else if (auto && book.pages[page - 1].text && !isKorean(book.pages[page - 1].text)) {
        if (flow === 'scroll') timer = window.setTimeout(translate, 1500); // only a page the reader stops at, not each one scrolled past
        else translate();
      }
    });
    return () => { alive = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book, page]);

  // The scroll view: every saved translation and summary of this book, and the PDF's own chapters for the summary parts.
  useEffect(() => {
    if (flow !== 'scroll') return;
    cacheEntries(id).then((es) => {
      const t: Record<number, string> = {}, s: Record<string, string> = {};
      for (const [k, v] of es) {
        const m = k.slice(id.length + 1).match(/^(tr|sum):(\d+(?:-\d+)?)$/);
        if (m?.[1] === 'tr') t[Number(m[2])] = untag(v as string);
        else if (m) s[m[2]] = v as string;
      }
      setTrs(t); setSums(s);
    });
  }, [flow, id, synced]);
  useEffect(() => {
    if (flow !== 'scroll' || outline || !book) return;
    if (book.kind === 'hwp' || noFile) setOutline([]);
    else if (pdf) import('@/lib/pdf').then(({ chapters }) => chapters(pdf)).then(setOutline, () => setOutline([]));
  }, [flow, pdf, book, noFile, outline]);

  // Display formulas of this page, found again in its text layer (a quick read; nothing is stored).
  useEffect(() => {
    let alive = true;
    pageFormulas(pdf, book?.pages[page - 1], page).then((r) => { if (alive) setMath(r && { page, ...r }); }, () => { if (alive) setMath(null); });
    return () => { alive = false; };
  }, [pdf, page, book]);

  // A formula picked in the text is pointed out on the page image once it is drawn.
  useEffect(() => { if (spot !== null) spotRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, [lay, spot, sheet]);

  // Draw the page image when shown (the canvas is there only then). It fills its column (CSS) and follows a dragged column
  // at once; drawn again sharp when the drag ends. shortcut: drawn for at most 1400 CSS px (memory), a wider column stretches it.
  useEffect(() => {
    if (!pdf || !canvasRef.current || !imgWrapRef.current) return;
    const width = Math.min(imgWrapRef.current.clientWidth, 1400);
    if (!width) return; // hidden behind a tool on a phone: drawn when reading again
    import('@/lib/pdf').then(({ renderPage }) => renderPage(pdf, page, canvasRef.current!, width)).then((s) => { if (s) setSheet(s); });
  }, [lay, pdf, page, tab === 'tr', resized]);

  // above the early returns below: the listener here is made on the first render
  const flash = (t: string) => { setToast(t); setTimeout(() => setToast((x) => (x === t ? '' : x)), 6000); };

  // A top menu closes on a click outside it, or on Esc (focus back on its button).
  useEffect(() => {
    const onDown = (e: Event) => closeMenus(e.target as Node);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const d = (e.target as HTMLElement).closest?.('details.menu[open]');
      closeMenus();
      d?.querySelector('summary')?.focus();
    };
    // the AI engine picker sits in a closed menu here: say a switch to the free engine where it is seen
    const onNotice = (e: Event) => { const t = (e as CustomEvent<string>).detail; if (t) flash(t); };
    addEventListener('pointerdown', onDown); addEventListener('keydown', onKey); addEventListener('ai-notice', onNotice);
    return () => { removeEventListener('pointerdown', onDown); removeEventListener('keydown', onKey); removeEventListener('ai-notice', onNotice); };
  }, []);

  // A pasted picture (a screen capture) anywhere on this page opens 문풀 and becomes its text; other boxes keep their own paste.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest?.('input, textarea, [contenteditable]') && t.getAttribute('aria-label') !== '풀 문제') return;
      const f = [...(e.clipboardData?.items ?? [])].find((i) => i.kind === 'file' && i.type.startsWith('image/'))?.getAsFile();
      if (!f) return;
      e.preventDefault();
      setTab('quiz'); setSel('');
      quizFromImage(f);
    };
    addEventListener('paste', onPaste);
    return () => removeEventListener('paste', onPaste);
  });

  // A quick sideways swipe must not also become a browser fling: a phone then drops the next tap (▶ did nothing once).
  // Not while a selection is being made or with two fingers (zoom).
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onMove = (e: TouchEvent) => {
      const s = swipe.current, t = e.touches[0];
      if (s && e.cancelable && e.touches.length === 1 && Math.abs(t.clientX - s.x) > 2 * Math.abs(t.clientY - s.y) && (getSelection()?.toString() ?? '') === s.sel) e.preventDefault();
    };
    el.addEventListener('touchmove', onMove, { passive: false });
    return () => el.removeEventListener('touchmove', onMove);
  }, [book]);

  // Keyboard paging.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, .split')) return;
      if (e.key === 'ArrowRight') go(page + 1);
      if (e.key === 'ArrowLeft') go(page - 1);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [go, page]);

  // Show "explain selection" when text is selected in the original.
  useEffect(() => {
    const onSel = () => {
      const s = getSelection();
      const t = s?.toString().trim() ?? '';
      // Keep the last selection: tapping the button can clear it on touch screens.
      const n = s?.anchorNode, fp = (n instanceof Element ? n : n?.parentElement)?.closest('.flow .src')?.closest<HTMLElement>('[data-page]');
      if (s && t.length > 1 && t.length < 2000 && (fp || textRef.current?.contains(n ?? null))) { setSel(t); setSelPage(fp ? Number(fp.dataset.page) : pageRef.current); }
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
  }, []);

  // The scroll view opens at the page being read; the page box follows the page at the top of the screen. It waits for the
  // chapters too: summary cards coming in above that page later would push it down. The browser's own scroll restore
  // (a reload) would move it again: the page in the address is the place.
  const flowOn = !!book && flow === 'scroll' && tab === 'tr' && trs !== null && outline !== null;
  useEffect(() => {
    if (!flowOn) return;
    history.scrollRestoration = 'manual';
    if (pageRef.current > 1) scrollToPage(pageRef.current);
    const onScroll = () => {
      const y = Math.max(document.querySelector('.bar')?.getBoundingClientRect().bottom ?? 0, 56) + 24; // under the sticky header and a page's top edge (scroll-margin-top)
      const p = Number(document.elementFromPoint(innerWidth / 2, y)?.closest<HTMLElement>('.flow-page')?.dataset.page);
      if (p) { setPage(p); setJump(String(p)); }
    };
    const mark = () => { lastInput = performance.now(); }, inputs = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    let width = innerWidth;
    const onResize = () => { if (innerWidth !== width) { width = innerWidth; forgetHeights(); } };
    addEventListener('resize', onResize);
    addEventListener('scroll', onScroll, { passive: true });
    inputs.forEach((t) => addEventListener(t, mark, { capture: true, passive: true }));
    return () => {
      removeEventListener('scroll', onScroll); removeEventListener('resize', onResize); inputs.forEach((t) => removeEventListener(t, mark, { capture: true }));
      history.scrollRestoration = 'auto'; scrollTo({ top: 0 });
    };
  }, [flowOn]);

  // Heights measured at another text size or width would put the pages in the wrong place: measure again, stay on the page.
  function forgetHeights() { heights.current.clear(); perChar.current = null; scrollToPage(pageRef.current); }
  useEffect(() => { if (flowOn) forgetHeights(); }, [fs, lay]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setFlowMath({}); scanned.current.clear(); heights.current.clear(); perChar.current = null; }, [pdf]);
  // The scroll view's formulas: found for the pages around the one being read, once each.
  useEffect(() => {
    if (!flowOn || !pdf || !book) return;
    for (let p = Math.max(1, page - FLOW_BEFORE); p <= Math.min(book.pageCount, page + FLOW_AFTER); p++) {
      if (scanned.current.has(p)) continue;
      scanned.current.add(p);
      pageFormulas(pdf, book.pages[p - 1], p).then((r) => r, () => null).then((r) => setFlowMath((m) => ({ ...m, [p]: r })));
    }
  }, [flowOn, pdf, book, page]);

  if (book === undefined) return <main className="wrap muted">불러오는 중…</main>;
  if (book === null) return <main className="wrap">책을 찾지 못했습니다. <Link href="/" replace>서재로</Link></main>;

  const cur = book.pages[page - 1];
  const paras = cur.text ? cur.text.split('\n\n') : [];
  const flowHeight = (p: number) => heights.current.get(p) ?? Math.round(48 + book.pages[p - 1].text.length * (perChar.current ?? (0.45 * fs) / 17));
  const marks = notes.filter((n) => n.page === page).map((n) => n.text);
  const korean = isKorean(cur.text);
  const hwp = book.kind === 'hwp';
  const onWait = (s: number) => setBusy(`AI 무료 한도 대기 중… ${s}초`);

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label); setErr('');
    try { await fn(); } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  }

  const saveMeta = (m: Meta) => { setMeta(m); put('cache', `${id}:meta`, m); };
  const saveNotes = (n: Note[]) => { setNotes(n); put('cache', `${id}:notes`, n); };
  const saveWords = (w: Word[]) => { setWords(w); put('cache', `${id}:vocab`, w); };
  const clearSel = () => { setSel(''); getSelection()?.removeAllRanges(); };

  // Citations use the printed page number: a file page number would point the reader to the wrong page.
  const citeMeta: Meta = meta ?? { type: 'book', authors: [], title: book.title };
  const printedOf = (p: number) => (printed[p - 1] ? printedLabel(printed[p - 1]) : undefined);
  const citeAt = (p: number) => inText(citeMeta, citeStyle, printedOf(p));

  function copyQuote(text: string, p: number) {
    const q = quote(text, citeMeta, citeStyle, printedOf(p));
    navigator.clipboard.writeText(q).then(() => {
      flash(`복사했습니다: ${q.length > 90 ? `${q.slice(0, 90)}…` : q}${printedOf(p) ? '' : ' · 책에 인쇄된 쪽 번호를 찾지 못해 쪽은 빼고 복사했습니다.'}${meta?.authors.length ? '' : ' · \'인용\' 탭에 저자·연도를 넣으면 인용이 완성됩니다.'}`);
      clearSel();
    }, () => setErr('복사하지 못했습니다. 브라우저가 클립보드 쓰기를 막았을 수 있습니다.'));
  }

  function highlightSel() {
    saveNotes([...notes, { at: Date.now(), page: selPage, text: sel }]);
    clearSel();
    flash('형광펜으로 칠했습니다. \'메모\' 탭에서 메모를 붙이거나 Markdown으로 저장할 수 있습니다.');
  }

  function wordSel() {
    const w = sel.replace(/\s+/g, ' ').trim(), p = selPage, sentence = sentenceAround(book!.pages[p - 1].text, w);
    run('단어 뜻을 찾는 중…', async () => {
      const m = (await ai('word', { text: w, context: sentence }, onWait)).trim().split('\n')[0];
      saveWords([...words.filter((x) => x.word.toLowerCase() !== w.toLowerCase()), { at: Date.now(), page: p, word: w, meaning: m, sentence, box: 0, due: 0 }]);
      clearSel();
      flash(`단어장에 넣었습니다: ${w} — ${m}`);
    });
  }

  /** Search by meaning: the AI turns the query (any language) into words the book would use; pages are then ranked here. */
  function meaningSearch() {
    const q = query.trim();
    run('뜻이 같은 말을 고르는 중…', async () => {
      const kws = (await ai('keywords', { question: q }, onWait)).split(/[,\n]/).map((k) => k.trim()).filter(Boolean);
      const all = [...kws, ...questionWords(q)], texts = book!.pages.map((p) => p.text);
      setMeaning({ q, words: kws, hits: rankPages(texts, all, 10).map((i) => ({ page: i + 1, sentence: bestSentence(texts[i], all) })) });
    });
  }

  /** The book's glossary, made once (from samples across the book) before its first translation, so terms stay the same. */
  async function ensureGlossary(): Promise<string> {
    if (glossary !== null) return glossary;
    const sample = glossarySample(book!.pages.map((p) => p.text));
    if (!sample) return '';
    setBusy('책 전체 용어집을 만드는 중… (처음 한 번)');
    const g = await ai('glossary', { text: sample }, onWait).then((t) => parseGlossary(t).map((x) => `${x.en} => ${x.ko}`).join('\n')).catch(() => '');
    if (g) { await put('cache', `${id}:glossary`, g); setGlossary(g); setGlossaryEdit(g); }
    return g;
  }

  /**
   * One page, with the edges of its neighbours (sentences cut at a page break) and the glossary terms it uses. Display
   * formulas go as markers and come back as the PDF's own text, so the translation shows the original's picture, untouched.
   */
  async function translatePage(p: number, g: string) {
    const ps = book!.pages, text = ps[p - 1].text;
    const { text: sent, restore } = protectFormulas(text, (await pageFormulas(pdf, ps[p - 1], p).catch(() => null))?.formulas ?? []);
    return ai('translate', { text: sent, context: pageEdges(ps[p - 2]?.text, ps[p]?.text), glossary: glossaryFor(parseGlossary(g), text) }, onWait).then((t) => restore(untag(t)));
  }

  function translate(p = page) {
    return run('해석하는 중…', async () => {
      const g = await ensureGlossary();
      setBusy('해석하는 중…');
      await saveTr(p, await translatePage(p, g));
    });
  }

  async function saveTr(p: number, t: string) {
    await put('cache', `${id}:tr:${p}`, t);
    if (pageRef.current === p) setTr(t); // ignore if the reader already moved on
    setTrs((s) => s && { ...s, [p]: t });
  }

  /** Translate a range page by page (cached pages are skipped), so the whole book can be read in Korean. */
  function translateRange(from: number, to: number) {
    const a = Math.max(1, Math.min(from, to)), b = Math.min(book!.pageCount, Math.max(from, to), a + MAX_TRANSLATE_PAGES - 1);
    stopRef.current = false;
    setBulk(true);
    return run('해석할 장을 고르는 중…', async () => {
      const todo: number[] = [];
      const skip: Record<string, number> = {};
      for (let p = a; p <= b; p++) {
        const text = book!.pages[p - 1].text, kind = pageKind(text);
        if (kind) skip[PAGE_KIND_LABEL[kind]] = (skip[PAGE_KIND_LABEL[kind]] ?? 0) + 1;
        else if (text && !isKorean(text) && !(await get<string>('cache', `${id}:tr:${p}`))) todo.push(p);
      }
      setSkipped(Object.keys(skip).length ? `건너뛴 장: ${Object.entries(skip).map(([k, n]) => `${k} ${n}장`).join(', ')} (필요하면 그 장에서 따로 해석)` : '');
      const g = todo.length ? await ensureGlossary() : '';
      let done = 0;
      for (const [i, p] of todo.entries()) {
        if (stopRef.current) break;
        setBusy(`해석하는 중… ${i + 1}/${todo.length}장 (${at(p)})`);
        await saveTr(p, await translatePage(p, g));
        done++;
      }
      await showCollected(); // refreshes the collected view if it is open
      flash(`${stopRef.current ? '중지했습니다' : '범위 해석을 마쳤습니다'}: 새로 해석한 장 ${done}장. 위 '해석 설정'의 '해석 모아 보기·저장'에서 한 파일로 받을 수 있습니다.`);
    }).finally(() => setBulk(false));
  }

  function openCollected() {
    closeMenus();
    setCollected(null);
    setTab('all');
    showCollected();
  }

  async function showCollected() {
    const out: { p: number; t: string }[] = [];
    for (let p = 1; p <= book!.pageCount; p++) {
      const t = await get<string>('cache', `${id}:tr:${p}`);
      if (t) out.push({ p, t: untag(t) });
    }
    setCollected(out);
  }

  function download() {
    saveFile(`${book!.title} 해석.txt`, collected!.map(({ p, t }) => `── ${at(p)} ──\n\n${t}`).join('\n\n'));
  }

  function summarize(from: number, to: number) {
    const a = Math.max(1, Math.min(from, to)), b = Math.min(book!.pageCount, Math.max(from, to), a + MAX_SUMMARY_PAGES - 1);
    return run('요약하는 중…', async () => setSum({ from: a, to: b, text: await summaryOf(a, b) }));
  }

  /** Pages a..b summarized, saved on this device; the 요약 tool and the scroll view's part summaries share them. */
  async function summaryOf(a: number, b: number) {
    const key = `${id}:sum:${a}-${b}`;
    let text = await get<string>('cache', key);
    if (!text) {
      const pages = book!.pages.slice(a - 1, b).map((p, i) => ({ n: a + i, text: p.text })).filter((p) => p.text);
      if (!pages.length) throw new Error('이 범위에는 글자가 없습니다.');
      const chunks = chunkPages(pages, 8000);
      const parts: string[] = [];
      for (const [i, c] of chunks.entries()) {
        setBusy(`요약하는 중… ${i + 1}/${chunks.length}`);
        parts.push(await ai('summarize', { text: c }, onWait));
      }
      text = parts.length > 1 ? await ai('summarize', { text: parts.join('\n\n') }, onWait) : parts[0];
      await put('cache', key, text);
    }
    const t = text;
    setSums((s) => ({ ...s, [`${a}-${b}`]: t }));
    return t;
  }

  /**
   * A conversation with the book: each question goes to the AI with the page being read (or the picked passage's page) first,
   * up to 4 related pages found by keywords, and in <context> the picked passage, the last 3 questions and answers (so
   * "그건 왜?" works) and the PDF's table of contents. The answer cites pages, which open on a click.
   */
  function askQuestion() {
    const q = ask.q.trim();
    if (!q || !book || busy) return;
    const quote = askSel;
    return run('책에서 관련 부분을 찾는 중…', async () => {
      const across = ask.scope === 'all';
      // #1 is always the open book, then the rest by title, so citations stay predictable.
      const others = across ? (await all<Book>('books')).filter((b) => b.id !== id).sort((a, b) => a.title.localeCompare(b.title)) : [];
      const books = [book, ...others];
      const prev = chat.slice(-3);
      const kws = (await ai('keywords', { question: [prev.at(-1)?.q, quote?.text.slice(0, 300), q].filter(Boolean).join('\n') }, onWait)).split(/[,\n]/);
      kws.push(...questionWords(q));
      const tag = (k: number, p: number) => (across ? `#${k + 1} p.${p}` : `p.${p}`);
      const flat = books.flatMap((b, k) => b.pages.map((pg, i) => ({ tag: tag(k, i + 1), text: pg.text })));
      const here = quote?.page ?? page;
      const top = rankPages(flat.map((f) => f.text), kws, 5).filter((i) => i !== here - 1).slice(0, 4); // flat index here - 1 = this page
      const text = [{ tag: tag(0, here), text: book.pages[here - 1].text }, ...top.map((i) => flat[i])].map((f) => `[${f.tag}]\n${f.text.slice(0, 3500)}`).join('\n\n');
      let toc = outline;
      if (!toc) {
        toc = pdf && book.kind !== 'hwp' ? await import('@/lib/pdf').then(({ chapters }) => chapters(pdf)).catch(() => []) : [];
        setOutline(toc);
      }
      const context = [ // the server keeps the first 4000 characters: most needed first
        quote && `학생이 고른 부분 [${tag(0, quote.page)}]: "${quote.text.slice(0, 1200)}"`,
        ...prev.map((t) => `이전 질문: ${t.q}\n이전 답: ${t.a.slice(0, 700)}`),
        toc.length > 0 && `목차: ${toc.map((c) => `${c.title} [${tag(0, c.page)}]`).join(' · ')}`,
      ].filter(Boolean).join('\n\n');
      setBusy('답을 쓰는 중…');
      const a = await ai('ask', { question: q, context, text }, onWait);
      const next = [...chat, { q, a, at: Date.now(), page: here, ...(across ? { books: books.map((b) => ({ id: b.id, title: b.title })) } : {}) }].slice(-30);
      setChat(next);
      setAsk((s) => ({ ...s, q: '' }));
      setAskSel(null);
      await put('cache', `${id}:chat`, next);
    });
  }

  /** Quiz: related pages at once (no AI), then the AI's answer with its supporting sentence, 3 questions at a time. */
  function solveQuiz() {
    const qs = splitQuiz(quizText).slice(0, MAX_QUIZ);
    if (!qs.length) return;
    const texts = book!.pages.map((p) => p.text);
    const bookKo = isKorean(texts.join(' ').slice(0, 20000));
    const find = (words: string[]) => {
      const top = rankPages(texts, words, 3);
      return { pages: top.map((i) => i + 1), sentence: top.length ? bestSentence(texts[top[0]], words) : '' };
    };
    // A page the question names ("45쪽", "p. 45") is printed numbering: that page goes first.
    const named = (q: string) => {
      const m = q.match(/(\d{1,4})\s*(?:쪽|페이지)|\bp(?:age|p?\.)\s*(\d{1,4})/i);
      const r = m && hasPrinted ? fileForPrinted(printed, Number(m[1] ?? m[2])) : null;
      return r?.exact ? r.page : 0;
    };
    const items: QuizItem[] = qs.map((q) => {
      const f = find(questionWords(q)), n = named(q);
      return n ? { q, pages: [n, ...f.pages.filter((x) => x !== n)].slice(0, 3), sentence: (f.pages[0] === n && f.sentence) || bestSentence(texts[n - 1], questionWords(q)) || texts[n - 1].replace(/\s+/g, ' ').slice(0, 200) } : { q, ...f };
    });
    setQuiz(items);
    if (!quizAi) return;
    const update = (i: number, patch: Partial<QuizItem>) => setQuiz((s) => s.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    let done = 0, next = 0;
    const one = async (i: number) => {
      const words = questionWords(qs[i]);
      let { pages } = items[i];
      try {
        // A Korean question about an English book (or no hit): let the AI give English search words first.
        if (!pages.length || (!bookKo && !words.some((w) => /[A-Za-z]/.test(w)))) {
          const f = find([...(await ai('keywords', { question: qs[i] }, onWait)).split(/[,\n]/), ...words]);
          update(i, f);
          pages = f.pages;
        }
        if (!pages.length) throw new Error('책에서 관련 쪽을 찾지 못했습니다. 책에 나오는 낱말을 넣어 보세요.');
        const text = pages.map((p) => `[p.${p}]\n${texts[p - 1].slice(0, 3500)}`).join('\n\n');
        update(i, { answer: await ai('quiz', { question: qs[i], text }, onWait) });
      } catch (e) {
        update(i, { err: (e as Error).message });
      }
      setBusy(`AI가 답을 찾는 중… ${++done}/${qs.length}`);
    };
    return run(`AI가 답을 찾는 중… 0/${qs.length}`, async () => {
      await Promise.all(Array.from({ length: Math.min(3, qs.length) }, async () => { while (next < qs.length) await one(next++); }));
    });
  }

  /** A quiz photo or screenshot → its text, added to the quiz box. */
  function quizFromImage(file: Blob) {
    return run('사진에서 문제 글자를 읽는 중…', async () => {
      const { ocrImage } = await import('@/lib/ocr');
      const text = await ocrImage(file);
      if (!text) throw new Error('사진에서 글자를 찾지 못했습니다. 문제가 크게 나오게 찍어 주세요.');
      setQuizText((q) => (q.trim() ? `${q.trim()}\n\n${text}` : text));
    });
  }

  /** '캡처 붙여넣기': read a picture from the clipboard (phones have no Ctrl+V). The browser may ask first. */
  async function pasteQuiz() {
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith('image/'));
        if (type) return await quizFromImage(await item.getType(type));
      }
      flash('클립보드에 사진이 없습니다. 문제를 캡처(복사)한 뒤 다시 눌러 주세요.');
    } catch {
      flash('브라우저가 클립보드를 읽지 못하게 했습니다. 문제 칸을 길게 눌러 붙여넣기(Ctrl+V) 하거나 ‘문제 사진·캡처 넣기’를 쓰세요.');
    }
  }

  const citeLabel = (p: number, k?: number) => (k ? `#${k} ${p}장` : at(p));
  flowAct.current = (p) => translate(p);

  function cite(p: number, k?: number, books?: Turn['books']) {
    const target = k ? books?.[k - 1] : undefined;
    if (target && target.id !== id) router.push(`/book/${target.id}?p=${p}`);
    else openPage(p);
  }

  /**
   * Turn the page by dragging sideways anywhere on the reading area, the empty space under a short page too (a finger
   * anywhere, a mouse on blank space: a mouse drag over text selects it for the selection tools, and one from blank space
   * must not start a selection). Left = next page, as in a book. The columns follow the drag a little.
   */
  function swipeStart(e: PointerEvent<HTMLElement>) {
    const t = e.target as HTMLElement;
    if (!e.isPrimary || e.button !== 0 || t.closest('input, textarea, select, button, a, summary, .toolline, .tool, .split')) return;
    if (e.pointerType === 'mouse' && t.closest('p, li')) return;
    swipe.current = { x: e.clientX, y: e.clientY, sel: getSelection()?.toString() ?? '' };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* a pointer that already ended */ }
  }
  function swipeMove(e: PointerEvent<HTMLElement>) {
    const s = swipe.current, dx = s ? e.clientX - s.x : 0;
    if (s && readerRef.current && Math.abs(dx) > Math.abs(e.clientY - s.y)) readerRef.current.style.transform = `translateX(${dx / 3}px)`;
  }
  function swipeEnd(e: PointerEvent<HTMLElement>) {
    const s = swipe.current;
    swipe.current = null;
    if (readerRef.current) readerRef.current.style.transform = '';
    if (!s || e.type === 'pointercancel') return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y, sel = getSelection()?.toString() ?? '';
    if (Math.abs(dx) < 60 || Math.abs(dx) < 2 * Math.abs(dy) || (sel && sel !== s.sel)) return; // too short, mostly up-down, or selecting
    go(page + (dx < 0 ? 1 : -1));
  }

  /** Point out formula k on the page image (the reader checks the picture against the page). */
  function locate(k: number) {
    setSpot(k);
    if (!LAYOUTS[lay].cols.includes('img') || tab !== 'tr') setLay('image');
    if (matchMedia('(max-width: 800px)').matches) setTab('tr');
  }

  /** Show a page from a tool. A phone has room for one of them, so it goes back to reading. */
  function openPage(p: number, v?: 'text' | 'image') {
    go(p);
    if (v === 'image') setLay('image');
    else if (v === 'text' && lay === 'image') setLay('text');
    if (matchMedia('(max-width: 800px)').matches) setTab('tr');
  }

  function explainSel() {
    const src = sel;
    run('선택한 부분 해석 중…', async () => {
      const text = await ai('explain', { text: src, context: book!.pages[selPage - 1].text }, onWait);
      setExplain({ src, text });
      setSel('');
    });
  }

  const hits = tab === 'find' ? searchPages(book.pages.map((p) => p.text), query, 200) : [];
  const allHidden = book.pages.flatMap((p, i) => p.hidden.map((h) => ({ ...h, page: i + 1 })));

  const reading = tab === 'tr';
  const canImg = !hwp && !noFile;
  const solo = reading && korean; // a Korean page needs no translation column
  // Columns left to right. A tool takes the right side, next to the original as text or as the page image.
  let cols: Col[] = reading ? LAYOUTS[lay].cols : [lay === 'image' ? 'img' : 'src', 'tool'];
  if (!canImg) cols = cols.map((c) => (c === 'img' ? 'src' : c)).filter((c, i, a) => a.indexOf(c) === i);
  if (solo) cols = cols.filter((c) => c !== 'ko');
  if (!cols.length) cols = ['src'];
  const textView = cols.includes('src'), showImg = cols.includes('img');
  const colOf = (c: Col) => ({ gridColumn: cols.indexOf(c) + 1 });
  const colKey = cols.join(' '), saved = widths[colKey];
  const fr = saved?.length === cols.length ? saved : cols.map(() => 1 / cols.length);
  const upTo = (k: number) => fr.slice(0, k + 1).reduce((a, b) => a + b, 0); // share of columns 0..k
  /** Put the edge after column k at share F of the width; only columns k and k+1 change. save: the drag ended. */
  const resize = (k: number, F: number, save: boolean) => {
    const lo = upTo(k) - fr[k], hi = upTo(k + 1), x = Math.min(hi - MIN_COL, Math.max(lo + MIN_COL, F));
    const next = { ...widths, [colKey]: fr.map((f, i) => (i === k ? x - lo : i === k + 1 ? hi - x : f)) };
    setWidths(next);
    if (save) { localStorage.setItem('columnWidths', JSON.stringify(next)); setResized((n) => n + 1); }
  };
  const startResize = (e: PointerEvent<HTMLDivElement>, k: number) => {
    const el = e.currentTarget, box = el.parentElement!.getBoundingClientRect();
    const share = (ev: globalThis.PointerEvent) => (ev.clientX - box.left - k * GAP - GAP / 2) / (box.width - (cols.length - 1) * GAP);
    const move = (ev: globalThis.PointerEvent) => resize(k, share(ev), false);
    const stop = (ev: globalThis.PointerEvent) => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', stop); el.removeEventListener('pointercancel', stop);
      if (ev.type === 'pointerup') resize(k, share(ev), true);
    };
    el.setPointerCapture(e.pointerId);
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', stop); el.addEventListener('pointercancel', stop);
  };
  // In a tool the original stays on the left, as text or as the page image.
  const viewToggle = !reading && canImg && (
    <div className="tabs slim">
      <button aria-selected={!showImg} onClick={() => setLay('text')}>글자로 보기</button>
      <button aria-selected={showImg} onClick={() => setLay('image')}>원본 쪽 보기</button>
    </div>
  );
  const ko = tr ? tr.split(/\n{2,}/) : [];
  const lead = cur.ocr && paras.length > 0 ? 1 : 0; // the scan note above the paragraphs takes a row too
  // Paragraph i of the original and of the translation share a row, so each sits beside its own translation.
  const aligned = reading && textView && cols.includes('ko') && ko.length > 0 && ko.length === paras.length;
  const rows = aligned ? { gridRow: `2 / span ${lead + paras.length}` } : undefined;
  // Beside aligned paragraphs the page image also reaches into a last flexible row, so its height never spreads them apart.
  const readerStyle = { '--fs': `${fs}px`, gridTemplateColumns: fr.map((f) => `minmax(0, ${f}fr)`).join(' '), ...(aligned && showImg ? { gridTemplateRows: `auto repeat(${lead + paras.length}, auto) 1fr` } : {}) } as CSSProperties;
  const order = (n: number) => ({ '--o': n }) as CSSProperties; // phone: original and translation paragraphs take turns
  const kind = pageKind(cur.text);
  const span = Math.abs(trRange.to - trRange.from) + 1;
  const range = (() => {
    const a = Math.max(1, Math.min(trRange.from, trRange.to)), b = Math.min(book.pageCount, Math.max(trRange.from, trRange.to), a + MAX_TRANSLATE_PAGES - 1);
    return translateEstimate(book.pages.slice(a - 1, b).map((p) => p.text), price);
  })();
  // Formulas come from the page image; the same formula text in the translation is replaced by the same picture.
  const fm = pdf && math?.page === page && math.formulas.length ? math : null;
  const srcPieces = fm ? withFormulas(paras, fm.formulas) : null, koPieces = fm ? withFormulas(ko, fm.formulas) : null;
  const pics = (ps: (string | number)[][] | null) => new Set(ps?.flat().filter((x) => typeof x === 'number'));
  // phone: a paragraph that is only the same picture in both columns would show twice in a row
  const twin = (i: number) => aligned && !!koPieces?.[i].every((x) => typeof x === 'number') && koPieces[i].join() === srcPieces?.[i].join();
  const koPics = pics(koPieces), lost = tr ? [...pics(srcPieces)].filter((k) => !koPics.has(k)).length : 0; // shown in the original only
  const pct = (v: number) => `${v * 100}%`; // a box on the page image, in shares of the page so it follows the image's size
  const onSheet = (r: number[]) => (sheet ? { left: pct(r[0] / sheet.w), top: pct(r[1] / sheet.h), width: pct((r[2] - r[0]) / sheet.w), height: pct((r[3] - r[1]) / sheet.h) } : {});
  const setFont = (n: number) => { const v = Math.min(FS_MAX, Math.max(FS_MIN, n)); setFs(v); localStorage.setItem('fontSize', String(v)); };
  const formula = (x: string | number, k: number, text: (t: string) => ReactNode) =>
    typeof x === 'number' ? <FormulaImg key={k} pdf={pdf!} page={page} f={fm!.formulas[x]} scale={(fm!.scale * fs) / 17} onLocate={() => locate(x)} /> : <Fragment key={k}>{text(x)}</Fragment>;
  // The first five tools are on the row; the rest open from 더보기 (which then shows the one in use).
  const tabs: [Tab, string][] = [['tr', '원서·해석'], ['sum', '요약'], ['ask', '질문'], ['find', '찾기'], ['notes', `메모 ${notes.length + words.length || ''}`.trim()],
    ['quiz', '문풀'], ['cite', '인용·관련 논문'], ['glossary', `용어집 ${glossary ? parseGlossary(glossary).length : ''}`.trim()], ['hidden', `숨은 글자 ${allHidden.length}`]];
  const extra = tabs.slice(5), extraOn = extra.find(([t]) => t === tab);
  const tabBtn = ([t, label]: [Tab, string]) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setSel(''); closeMenus(); }}>{label}</button>;

  return (
    <>
      <header className="bar">
        <div className="row">
          <Link href="/" replace>← 서재</Link>
          <span className="title" title={book.title}>{book.title}</span>
          <button className="slim" style={{ marginLeft: 'auto' }} aria-expanded={guide} onClick={() => setGuide(!guide)}>사용법</button>
        </div>
        {(busy || err) && (
          <div className="row status">
            {busy && <span role="status" className="muted">{busy}</span>}
            {bulk && <button onClick={() => { stopRef.current = true; }}>중지</button>}
            {err && <span role="alert" className="error">{err}</span>}
          </div>
        )}
      </header>

      {/* Page buttons float at the bottom right; dragging the page sideways turns it too. */}
      <nav className="pager row" aria-label="장 이동">
        <button onClick={() => go(page - 1)} disabled={page <= 1} aria-label="이전 장">◀</button>
        <form className="row" onSubmit={(e) => { e.preventDefault(); go(Number(jump)); }} title="첨부한 파일에서 몇 번째 장인지(첫 장부터 센 번호)">
          <span className="muted">파일</span>
          <input type="number" min={1} max={book.pageCount} value={jump} onChange={(e) => setJump(e.target.value)} aria-label="파일 장 번호로 이동" />
          <span className="muted">/ {book.pageCount}장</span>
        </form>
        <button onClick={() => go(page + 1)} disabled={page >= book.pageCount} aria-label="다음 장">▶</button>
        {hasPrinted && (
          <form className="row" onSubmit={(e) => { e.preventDefault(); if (Number(bookJump) > 0) toPrinted(Number(bookJump)); }} title="책에 인쇄된 쪽 번호">
            <span className="muted">책</span>
            <input type="number" min={1} value={bookJump} placeholder="–" onChange={(e) => setBookJump(e.target.value)} aria-label="책 쪽 번호로 이동" />
            <span className="muted">쪽{printed[page - 1]?.step === 2 && `(~${printed[page - 1]!.n + 1})`}</span>
          </form>
        )}
      </nav>

      {jumpNote?.page === page && <p className="ocrbar" role="status">{jumpNote.text}</p>}
      {ocr && (
        <p className="ocrbar row" role={ocr.error ? 'alert' : undefined}>
          {ocr.error ? <span className="error">스캔본 글자 읽기가 멈췄습니다: {ocr.error}</span>
            : <span>스캔본 글자 읽는 중… {ocr.done}/{ocr.total}장 · 이 화면을 열어 두세요(닫아도 다음에 열면 이어서 읽음)</span>}
          {!ocr.error && <button onClick={() => { if (ocrRun.current) ocrRun.current.stop = true; setOcr(null); }}>중지</button>}
          {ocr.error && pdf && <button onClick={() => readScans(bookRef.current!, pdf, page)}>다시 시도</button>}
        </p>
      )}

      <main className="read-wrap" ref={wrapRef}
        onPointerDown={swipeStart} onPointerMove={swipeMove} onPointerUp={swipeEnd} onPointerCancel={swipeEnd}
        onMouseDown={(e) => { if (swipe.current) e.preventDefault(); }}>
        {guide && (
          <section className="card guide" aria-label="사용법">
            <strong>이렇게 쓰세요</strong>
            <ol>
              <li><b>해석:</b> {flow === 'scroll' ? "장마다 있는 '해석하기'" : <>&lsquo;{page}장 해석하기&rsquo;</>} 큰 버튼을 누르면 이 장이 한국어로 바뀝니다. 한 번 해석한 장은 저장됩니다.</li>
              <li><b>다음 장:</b> 오른쪽 아래 ▶ 버튼, 또는 화면을 옆으로 밀기.</li>
              <li><b>모르는 부분:</b> 원서 글자를 손가락으로 길게 눌러(컴퓨터는 끌어서) 고르면 &lsquo;선택한 부분 해석&rsquo;·&lsquo;이 부분 질문&rsquo; 버튼이 나옵니다.</li>
              <li><b>위 버튼:</b> 요약(핵심만) · 질문(책 내용을 AI에게 묻기) · 찾기(책 안에서 찾기) · 메모(형광펜·단어장). 글자 크기는 &lsquo;보기&rsquo;에.</li>
            </ol>
            <button className="primary" onClick={() => { setGuide(false); localStorage.setItem('guideSeen', '1'); }}>알겠어요</button>
          </section>
        )}
        {/* A short row: the main tools, then menus for what is changed seldom (more tools, view, translation settings). */}
        <div className="toolline">
          <div className="row toolrow">
            <div className="tabs slim" role="tablist" aria-label="도구">{tabs.slice(0, 5).map(tabBtn)}</div>
            <details className={`menu${extraOn ? ' on' : ''}`} name="menu">
              <summary title="문풀(문제 풀이) · 인용·관련 논문 · 용어집 · 숨은 글자">{extraOn?.[1] ?? '더보기'}</summary>
              <div className="panel tabs slim" role="tablist" aria-label="도구 더보기">{extra.map(tabBtn)}</div>
            </details>
          </div>
          <div className="row menus">
            <details className="menu right" name="menu">
              <summary title="볼 칸(원본 쪽·글자·해석)과 글자 크기">보기</summary>
              <div className="panel stack">
                {reading && (
                  <div className="tabs slim" role="group" aria-label="넘기는 방식">
                    {([['page', '장씩 넘기기', '한 장씩 넘기며 원본 쪽 그림·수식 그림까지 보기'], ['scroll', '이어서 스크롤', '위아래로 이어서 읽기: 원서 문단 옆에 해석, 부분마다 요약']] as const).map(([v, label, title]) => (
                      <button key={v} aria-pressed={flow === v} title={title} onClick={() => { setFlow(v); localStorage.setItem('flow', v); closeMenus(); }}>{label}</button>
                    ))}
                  </div>
                )}
                {reading && (
                  <div className="tabs slim" role="group" aria-label="보기 방식">
                    {(Object.keys(LAYOUTS) as Lay[]).filter((v) => (flow === 'scroll' ? v === 'text' || v === 'ko' : canImg || v === 'text' || v === 'ko')).map((v) => (
                      <button key={v} aria-pressed={lay === v || (flow === 'scroll' && v === 'text' && lay !== 'ko')} title={LAYOUTS[v].title} onClick={() => { setLay(v); localStorage.setItem('layout', v); closeMenus(); }}>{LAYOUTS[v].label}</button>
                    ))}
                  </div>
                )}
                <div className="row" role="group" aria-label="글자 크기">
                  <span className="muted">글자 크기</span>
                  <button onClick={() => setFont(fs - 1)} disabled={fs <= FS_MIN} aria-label="글자 작게" title="원서·해석 글자 작게">가−</button>
                  <span className="muted" aria-live="polite">{fs}</span>
                  <button onClick={() => setFont(fs + 1)} disabled={fs >= FS_MAX} aria-label="글자 크게" title="원서·해석 글자 크게">가+</button>
                </div>
              </div>
            </details>
            <details className="menu right" name="menu">
              <summary title="여러 장 한꺼번에 해석 · 넘기면 자동 해석 · 해석 모아 보기·저장 · AI 엔진">해석 설정</summary>
              <section className="panel trbar" aria-label="해석 범위"
                title={`범위는 파일 장 번호입니다. 한 번에 최대 ${MAX_TRANSLATE_PAGES}장, 이미 해석한 장과 판권·목차·찾아보기·참고문헌 장은 건너뜁니다. 해석은 이 기기에 저장됩니다. Claude 한도를 다 쓰면 무료 엔진(Groq)으로 이어서 해석합니다.`}>
                <strong>해석 범위</strong>
                <span className="row">
                  <input type="number" min={1} max={book.pageCount} value={trRange.from} onChange={(e) => setTrRange({ ...trRange, from: Number(e.target.value) })} aria-label="해석 시작 장" />
                  ~
                  <input type="number" min={1} max={book.pageCount} value={trRange.to} onChange={(e) => setTrRange({ ...trRange, to: Number(e.target.value) })} aria-label="해석 끝 장" />
                  장
                </span>
                <button className="primary" onClick={() => { closeMenus(); translateRange(trRange.from, trRange.to); }} disabled={!!busy}>범위 해석</button>
                <span className="muted">예상 {range.pages}장{span > MAX_TRANSLATE_PAGES && `(한 번에 최대 ${MAX_TRANSLATE_PAGES}장)`} · 약 {fmtTokens(range.tokens)} 토큰 · Claude 약 {fmtUsd(range.claudeUsd)} · Groq 무료</span>
                <label className="row muted"><input type="checkbox" checked={auto} onChange={(e) => { setAuto(e.target.checked); localStorage.setItem('autoTranslate', e.target.checked ? '1' : '0'); }} /> 넘기면 자동 해석</label>
                <button onClick={openCollected} disabled={!!busy}>해석 모아 보기·저장</button>
                <span className="engine"><EngineSelect /></span>
              </section>
            </details>
          </div>
        </div>
        {skipped && <p className="muted skipped" role="status">{skipped}</p>}

        {flow === 'scroll' && reading ? !flowOn ? <p className="muted">불러오는 중…</p> : (
          <div className={`flow${lay === 'ko' ? ' ko-only' : ''}`} style={{ '--fs': `${fs}px` } as CSSProperties}>
            <p className="muted">원서 문단마다 해석이 붙고, {outline!.length ? 'PDF 목차의 단원' : '10장'}마다 요약 칸이 있습니다(누를 때만 AI). 수식은 원본 쪽에서 잘라 온 그림으로 보여 주고, 원본 쪽 전체는 &lsquo;장씩 넘기기&rsquo;에서 봅니다.</p>
            {/* one flat list of cards and pages */}
            {sections(book.pageCount, outline!).flatMap((s) => [
              <aside key={`s${s.from}-${s.to}`} className="card sec-sum" aria-label={`${s.from}–${s.to}장 요약`}>
                <strong>요약{s.title && ` · ${s.title}`} <span className="muted">({s.from === s.to ? `${s.from}장` : `${s.from}–${s.to}장`})</span></strong>
                {sums[`${s.from}-${s.to}`] ? <Rich text={sums[`${s.from}-${s.to}`]} onCite={cite} label={citeLabel} />
                  : <button onClick={() => run('요약하는 중…', async () => { await summaryOf(s.from, s.to); })} disabled={!!busy}>이 부분 요약 보기</button>}
              </aside>,
              ...Array.from({ length: s.to - s.from + 1 }, (_, i) => s.from + i).map((p) => (
                <FlowPage key={p} p={p} label={at(p)} pg={book.pages[p - 1]} ko={trs![p]} q={query} notes={notes} busy={!!busy} act={flowAct}
                  live={p >= page - FLOW_BEFORE && p <= page + FLOW_AFTER} est={p >= page - FLOW_BEFORE && p <= page + FLOW_AFTER ? 0 : flowHeight(p)} pdf={pdf} fm={flowMath[p]} fs={fs} measure={measure} />
              )),
            ])}
          </div>
        ) : (
        <div className={`reader${aligned ? ' aligned' : ''}${colKey === 'ko' ? ' narrow' : ''}`} data-mode={reading ? 'read' : 'tool'} style={readerStyle} ref={readerRef}>
          {showImg && <div className="col-head img" style={colOf('img')}><strong>원본 쪽</strong>{viewToggle}</div>}
          {textView && (
            <div className="col-head src" style={colOf('src')}>
              <strong>원서</strong>
              {noFile ? (
                <p className="muted">다른 기기에서(백업·동기화) 가져온 책이라 원본 PDF가 이 기기에 없습니다. 글자·해석·메모는 그대로 쓸 수 있고, 서재에 같은 PDF 파일을 넣으면 원본 쪽 보기도 됩니다.</p>
              ) : hwp ? (
                <p className="muted">한글 문서는 글자로만 보여 줍니다. 쪽 나눔은 한글에 마지막으로 저장된 배치를 따르므로 한글 화면과 조금 다를 수 있습니다.</p>
              ) : viewToggle}
              {solo && <p className="muted">한국어 쪽이라 해석이 필요 없습니다.</p>}
            </div>
          )}
          {showImg && (
            <div className="page-col" style={{ ...colOf('img'), ...(aligned ? { gridRow: `2 / span ${lead + paras.length + 1}` } : {}) }}>
              <div ref={imgWrapRef} className="page-img">
                <canvas ref={canvasRef} aria-label={`${at(page)} 원본`} />
                {sheet && cur.hidden.map((h, i) => (
                  <div key={i} className="hidden-box" title={`숨은 글자: ${h.text}`} style={{ ...onSheet(h.rect), minWidth: 8, minHeight: 8 }} />
                ))}
                {sheet && fm?.formulas.map((f, i) => (
                  <div key={`f${i}`} ref={i === spot ? spotRef : undefined} className={`formula-box${i === spot ? ' on' : ''}`} title="수식으로 읽은 곳" style={onSheet(f.rect)} />
                ))}
              </div>
              {fm && <p className="muted">파란 점선 상자가 수식으로 읽은 곳입니다. 글자와 해석에서는 이 부분을 이 쪽 그림 그대로 보여 줍니다.</p>}
            </div>
          )}
          {textView && (
            <div ref={textRef} className="original" lang={korean ? 'ko' : 'en'} style={{ ...colOf('src'), ...rows }}>
              {lead > 0 && <p className="muted" lang="ko" style={order(1)}>스캔한 쪽이라 그림에서 읽은 글자입니다. 틀린 글자가 있을 수 있으니 중요한 곳은 원본 쪽 그림으로 확인하세요(위 &lsquo;보기&rsquo;).</p>}
              {paras.length ? paras.map((p, i) => <p key={i} className={twin(i) ? 'twin' : undefined} style={order(2 * i + 2)}>{(srcPieces?.[i] ?? [p]).map((x, k) => formula(x, k, (t) => <Highlight text={t} q={query} marks={marks} />))}</p>) : (
                <p className="muted" lang="ko">{hwp ? '이 쪽에는 글자가 없습니다(그림·도형만 있을 수 있음).' : ocr && !cur.ocr ? '스캔한 쪽입니다. 글자를 읽는 중이니 잠시 기다려 주세요…' : <>이 쪽에서 글자를 찾지 못했습니다(그림만 있는 쪽일 수 있음). 원본 쪽 그림으로 확인하세요(위 &lsquo;보기&rsquo;).</>}</p>
              )}
            </div>
          )}

          {reading ? cols.includes('ko') && (
            <>
              <div className="col-head ko" style={colOf('ko')}>
                <strong>해석</strong>
                {tr && <button className="slim" onClick={() => translate()} disabled={!!busy}>다시 해석</button>}
                {lost > 0 && <p className="note" role="status">수식 {lost}개는 해석문에 원본 그림으로 넣지 못해 AI가 쓴 글자로 보입니다. &lsquo;다시 해석&rsquo;을 누르면 원본 그림으로 맞춥니다.</p>}
              </div>
              {tr ? (
                <div className="translation" lang="ko" style={{ ...colOf('ko'), ...rows }}>
                  {aligned && lead > 0 && <p className="spacer" aria-hidden="true" />}
                  {ko.map((t, i) => <p key={i} style={order(2 * i + 3)}>{(koPieces?.[i] ?? [t]).map((x, k) => formula(x, k, (s) => s))}</p>)}
                </div>
              ) : (
                <div className="translation empty" style={colOf('ko')}>
                  <button className="primary" onClick={() => translate()} disabled={!!busy || !cur.text}>{page}장 해석하기</button>
                  {kind && <p className="muted">이 장은 {PAGE_KIND_LABEL[kind]}(으)로 보여 범위 해석에서는 건너뜁니다. 필요하면 이 버튼으로 해석하세요.</p>}
                  <p className="muted">{cur.text ? '한 번 해석한 장은 저장되어 다시 열 때 바로 보입니다.' : '이 장에는 해석할 글자가 없습니다.'}</p>
                </div>
              )}
            </>
          ) : (
            <div className="tool stack">
              {tab === 'glossary' && (
                <div className="stack">
                  <p><strong>용어집</strong> {glossary ? `${parseGlossary(glossary).length}개` : '(첫 해석 때 자동으로 만듦)'} · 책 전체에 같은 번역어를 씁니다.</p>
                  <p className="muted">한 줄에 하나씩 &lsquo;English =&gt; 한국어&rsquo;. 고치면 이후 해석부터 반영됩니다(이미 해석한 장은 &lsquo;다시 해석&rsquo;).</p>
                  <textarea aria-label="용어집" rows={14} style={{ width: '100%' }} value={glossaryEdit} onChange={(e) => setGlossaryEdit(e.target.value)} />
                  <div className="row">
                    <button className="primary" onClick={async () => { const g = parseGlossary(glossaryEdit).map((x) => `${x.en} => ${x.ko}`).join('\n'); await put('cache', `${id}:glossary`, g); setGlossary(g); setGlossaryEdit(g); flash('용어집을 저장했습니다.'); }}>용어집 저장</button>
                    <button disabled={!!busy} onClick={() => run('용어집 만드는 중…', async () => { setGlossary(null); const g = glossarySample(book.pages.map((p) => p.text)); const t = g ? await ai('glossary', { text: g }, onWait) : ''; const v = parseGlossary(t).map((x) => `${x.en} => ${x.ko}`).join('\n'); await put('cache', `${id}:glossary`, v); setGlossary(v); setGlossaryEdit(v); })}>다시 만들기</button>
                  </div>
                </div>
              )}

              {tab === 'all' && (collected ? (
                <section className="card stack" aria-label="해석 모아 보기">
                  <div className="row">
                    <strong>해석한 장 {collected.length}/{book.pageCount}</strong>
                    <button style={{ marginLeft: 'auto' }} onClick={download} disabled={!collected.length}>텍스트 파일로 저장</button>
                    <button onClick={() => setTab('tr')}>닫기</button>
                  </div>
                  {!collected.length && <p className="muted">아직 해석한 장이 없습니다. 위에서 범위를 정해 해석하세요.</p>}
                  {collected.map(({ p, t }) => (
                    <div key={p}>
                      <button className="link" onClick={() => openPage(p)}>{at(p)}</button>
                      {t.split(/\n{2,}/).map((x, i) => <p key={i}>{x}</p>)}
                    </div>
                  ))}
                </section>
              ) : <p className="muted">불러오는 중…</p>)}

            {tab === 'sum' && (
              <div className="stack">
                <div className="row">
                  <button onClick={() => summarize(page, page)} disabled={!!busy}>{page}장 요약</button>
                  <span className="muted">범위</span>
                  <input type="number" min={1} max={book.pageCount} value={sum.from} onChange={(e) => setSum({ ...sum, from: Number(e.target.value) })} aria-label="요약 시작 장" style={{ width: 72 }} />
                  ~
                  <input type="number" min={1} max={book.pageCount} value={sum.to} onChange={(e) => setSum({ ...sum, to: Number(e.target.value) })} aria-label="요약 끝 장" style={{ width: 72 }} />
                  <button className="primary" onClick={() => summarize(sum.from, sum.to)} disabled={!!busy}>범위 요약</button>
                </div>
                <p className="muted">한 번에 최대 {MAX_SUMMARY_PAGES}장(파일 장 번호). 단원(chapter) 단위로 범위를 잡으면 좋습니다.</p>
                {sum.text && <div className="card"><Rich text={sum.text} onCite={cite} label={citeLabel} /></div>}
              </div>
            )}

            {tab === 'ask' && (
              <div className="stack">
                {chat.length === 0 && (
                  <p className="muted">
                    이 책에 대해 묻고 이어서 대화하세요 — 내용(정의·주장·근거), 맥락(왜 이런 말을 하는지, 앞뒤와 어떻게 이어지는지), 지금 읽는 장의 뜻.
                    지금 읽는 장, 관련 장 몇 개, 목차, 앞의 대화를 함께 AI에 보냅니다. 원서를 드래그해 고르고 &lsquo;이 부분 질문&rsquo;을 누르면 그 부분에 대해 묻습니다.
                    책에 없는 배경 설명은 &lsquo;(책 밖의 일반 지식)&rsquo;으로 따로 표시됩니다.
                  </p>
                )}
                {chat.map((t) => (
                  <div key={t.at} className="stack chat-turn">
                    <p className="chat-q"><strong>질문</strong> {t.q}</p>
                    <div className="card">
                      <Rich text={t.a} onCite={(p, k) => cite(p, k, t.books)} label={citeLabel} />
                      {t.books && t.books.length > 1 && <p className="muted">{t.books.map((b, k) => `#${k + 1} ${b.title}`).join(' · ')}</p>}
                    </div>
                  </div>
                ))}
                <form className="stack" onSubmit={(e) => { e.preventDefault(); askQuestion(); }}>
                  {askSel && (
                    <p className="row muted" style={{ margin: 0 }}>
                      고른 부분({at(askSel.page)})에 대해: &ldquo;{askSel.text.length > 80 ? askSel.text.slice(0, 80) + '…' : askSel.text}&rdquo;
                      <button type="button" className="link" onClick={() => setAskSel(null)}>빼기</button>
                    </p>
                  )}
                  <textarea ref={askRef} rows={3} style={{ width: '100%' }} value={ask.q} onChange={(e) => setAsk({ ...ask, q: e.target.value })} aria-label="질문"
                    placeholder={chat.length ? '이어서 묻기 (예: 그건 왜 그래? / 예를 들어 줘)' : "예: 이 장에서 저자가 말하려는 것은? / 앞에서 말한 내용과 어떻게 이어져? / 'opportunity cost'를 쉽게 설명해 줘"}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); askQuestion(); } }} />
                  <div className="row">
                    <label className="row"><input type="radio" checked={ask.scope === 'book'} onChange={() => setAsk({ ...ask, scope: 'book' })} /> 이 책</label>
                    <label className="row"><input type="radio" checked={ask.scope === 'all'} onChange={() => setAsk({ ...ask, scope: 'all' })} /> 서재의 모든 책</label>
                    <button className="primary" disabled={!!busy || !ask.q.trim()}>질문하기</button>
                    {chat.length > 0 && <button type="button" className="link" onClick={() => { if (confirm('이 책의 질문·답을 모두 지울까요?')) { setChat([]); put('cache', `${id}:chat`, []); } }}>대화 지우기</button>}
                  </div>
                  <p className="muted" style={{ margin: 0 }}>Enter로 보내기(줄바꿈은 Shift+Enter). 답의 [12장 · 책 5쪽] 같은 표시를 누르면 그 장으로 갑니다. 대화는 이 책에 저장됩니다.</p>
                </form>
              </div>
            )}

            {tab === 'quiz' && (
              <div className="stack">
                <form className="stack" onSubmit={(e) => { e.preventDefault(); solveQuiz(); }}>
                  <textarea rows={6} style={{ width: '100%' }} value={quizText} onChange={(e) => setQuizText(e.target.value)} aria-label="풀 문제"
                    placeholder={'풀 문제를 그대로 붙여 넣으세요. 여러 문제도 됩니다. 캡처한 사진은 Ctrl+V(휴대폰은 ‘캡처 붙여넣기’).\n1. Which organelle produces energy?\na) nucleus  b) mitochondria\n2. 기회비용이란?'} />
                  <div className="row">
                    <label className="row muted"><input type="checkbox" checked={quizAi} onChange={(e) => setQuizAi(e.target.checked)} /> AI가 정답과 근거도 찾기</label>
                    <button className="primary" disabled={!!busy || !quizText.trim()}>빠르게 찾기</button>
                    <button type="button" onClick={pasteQuiz} disabled={!!busy}>캡처 붙여넣기</button>
                    <label className="button-like">
                      문제 사진·캡처 넣기
                      <input type="file" accept="image/*" className="visually-hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) quizFromImage(f); }} aria-label="문제 사진·캡처 넣기" />
                    </label>
                  </div>
                  <p className="muted">캡처한 문제 사진은 이 책 화면 어디서나 Ctrl+V로 붙여 넣으면(휴대폰은 &lsquo;캡처 붙여넣기&rsquo;) 글자로 바뀌어 이 칸에 들어옵니다. 사진에서 읽은 글자는 틀릴 수 있으니 한 번 훑어보고 찾으세요.</p>
                  {ocr && <p className="error">스캔본 글자를 아직 읽는 중입니다({ocr.total - ocr.done}장 남음). 다 읽기 전에는 그 쪽들이 찾기에서 빠집니다.</p>}
                  <p className="muted">관련 쪽은 AI 없이 바로 보여 주고, AI 정답은 이어서 채워집니다. 문제는 번호(1. 2. …)나 빈 줄로 나누고, 한 번에 {MAX_QUIZ}문제까지. &lsquo;45쪽&rsquo;처럼 쪽을 적으면 책에 인쇄된 그 쪽을 먼저 봅니다. AI 답은 틀릴 수 있으니 근거 표시를 눌러 꼭 확인하세요.</p>
                </form>
                {quiz.map((it, i) => (
                  <section key={i} className="card stack" aria-label={`문제 ${i + 1}`}>
                    <strong style={{ whiteSpace: 'pre-wrap' }}>{it.q}</strong>
                    {it.pages.length > 0 ? (
                      <div className="row"><span className="muted">관련 장</span>{it.pages.map((p) => <button key={p} className="link" onClick={() => cite(p)}>{at(p)}</button>)}</div>
                    ) : !it.err && <p className="muted">관련 쪽을 아직 못 찾았습니다.</p>}
                    {it.sentence && <p className="muted">&ldquo;{it.sentence}&rdquo; <span>({at(it.pages[0])})</span></p>}
                    {it.answer ? <Rich text={it.answer} onCite={cite} label={citeLabel} /> : it.err ? <p className="error">{it.err}</p> : busy && <p className="muted">AI 답 기다리는 중…</p>}
                  </section>
                ))}
              </div>
            )}

            {tab === 'find' && (
              <div className="stack">
                <form className="row" onSubmit={(e) => { e.preventDefault(); if (query.trim().length > 1) meaningSearch(); }}>
                  <input type="search" style={{ flex: 1, minWidth: 0 }} placeholder="이 책에서 찾기 (단어·구절, 한국어로 뜻도 가능)" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="이 책에서 찾기" autoFocus />
                  <button disabled={query.trim().length < 2 || !!busy}>뜻으로 찾기</button>
                </form>
                <p className="muted">글자가 똑같은 곳은 바로 나옵니다. &lsquo;뜻으로 찾기&rsquo;는 AI가 같은 뜻의 영어·한국어 표현으로 바꿔 관련된 장을 찾습니다(보내는 것은 찾는 말뿐).</p>
                {meaning?.q === query.trim() && (
                  <section className="card stack" aria-label="뜻으로 찾은 장">
                    <p className="muted">찾은 표현: {meaning.words.join(', ')}</p>
                    {meaning.hits.length ? (
                      <ul className="hits">
                        {meaning.hits.map((h) => (
                          <li key={h.page}><button className="link" onClick={() => openPage(h.page, 'text')}>{at(h.page)}</button> <span className="muted">{h.sentence.slice(0, 220)}</span></li>
                        ))}
                      </ul>
                    ) : <p>관련된 장을 찾지 못했습니다. 다른 말로 찾아 보세요.</p>}
                  </section>
                )}
                {query.trim().length > 1 && <p className="muted">글자가 같은 곳 {hits.length}{hits.length === 200 ? '+' : ''}곳</p>}
                <ul className="hits">
                  {hits.map((h, i) => (
                    <li key={i}><button className="link" onClick={() => openPage(h.page, 'text')}>{at(h.page)}</button> <span className="muted"><Highlight text={h.snippet} q={query} /></span></li>
                  ))}
                </ul>
              </div>
            )}

            {tab === 'notes' && (
              <NotesPanel title={book.title} notes={notes} onNotes={saveNotes} words={words} onWords={saveWords} label={at}
                go={(p) => openPage(p, 'text')} cite={citeAt} copyQuote={copyQuote} />
            )}

            {tab === 'cite' && meta !== undefined && (
              <div className="stack">
                <CitePanel book={book} meta={meta} onSave={saveMeta} style={citeStyle} onStyle={(s) => { setCiteStyle(s); localStorage.setItem('citeStyle', s); }} />
                <RelatedPanel doi={meta?.doi} />
              </div>
            )}

            {tab === 'hidden' && (
              <div className="stack">
                <p className="muted">
                  흰 글씨, 아주 작은 글씨, 가려진 글씨, 페이지 밖 글씨, 한글 문서의 &lsquo;숨은 설명&rsquo;처럼 사람 눈에는 안 보이지만 프로그램은 읽는 글자입니다.
                  AI에게 몰래 지시를 넣는 데 쓰일 수 있어 AI에는 보내지 않습니다. 과제 파일이라면 교수님이 AI 사용 확인용으로 넣었을 수 있으니 수업 규칙을 따르세요.
                </p>
                {allHidden.length === 0 ? <p>이 책에서는 숨은 글자를 찾지 못했습니다.</p> : (
                  <ul className="hits">
                    {allHidden.map((h, i) => (
                      <li key={i}><button className="link" onClick={() => openPage(h.page, hwp ? 'text' : 'image')}>{at(h.page)}</button> &ldquo;{h.text}&rdquo; <span className="muted">— {h.reason}</span></li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            </div>
          )}

          {cols.slice(1).map((_, k) => (
            <div key={`split${k}`} className="split" role="separator" aria-orientation="vertical" tabIndex={0} aria-label="칸 너비 조절"
              title="끌어서 칸 너비 조절(키보드 ←→)" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(upTo(k) * 100)}
              style={{ gridRow: `1 / span ${1 + (aligned ? lead + paras.length + (showImg ? 1 : 0) : 1)}`, left: `calc((100% - ${(cols.length - 1) * GAP}px) * ${upTo(k)} + ${k * GAP + GAP / 2}px)` }}
              onPointerDown={(e) => startResize(e, k)} onMouseDown={(e) => e.preventDefault()}
              onKeyDown={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); resize(k, upTo(k) + (e.key === 'ArrowLeft' ? -0.02 : 0.02), true); } }} />
          ))}

          <div className="after">
            {cur.hidden.length > 0 && (
              <div className="hidden-list">
                <strong className="error">이 쪽의 숨은 글자 {cur.hidden.length}곳</strong> <span className="muted">(사람 눈엔 안 보이게 넣은 글자 · AI에는 보내지 않음)</span>
                <ul>{cur.hidden.map((h, i) => <li key={i}>&ldquo;{h.text}&rdquo; <span className="muted">— {h.reason}</span></li>)}</ul>
              </div>
            )}
            <p className="muted">
              {/* a phone shows one column (no lines between columns to drag) */}
              <span className="on-wide">장 넘기기: 빈 곳을 좌우로 끌기, 키보드 ←→, 오른쪽 아래 ◀ ▶. 칸 사이 세로줄을 끌면 칸 너비가 바뀝니다(기기에 저장). </span>
              <span className="on-phone">장 넘기기: 화면을 옆으로 밀거나 오른쪽 아래 ◀ ▶. </span>
              위 &lsquo;보기&rsquo;에서 원본 쪽·글자·해석 중 볼 것, 이어서 스크롤, 글자 크기를, &lsquo;해석 설정&rsquo;에서 여러 장 해석과 AI를 고릅니다.{textView && paras.length > 0 && ' 원서의 단어나 문장을 드래그해서 고르면 해석·인용 복사·형광펜·단어장 버튼이 나옵니다.'}{fm && ' 수식은 원본 쪽에서 잘라 온 그림(‘원본’ 표시)이고, 해석문에도 AI가 쓴 글자 대신 같은 그림을 넣습니다. 그림을 누르면 원본 쪽에서 위치를 보여 줍니다.'}</p>
          </div>
        </div>
        )}
      </main>

      {sel && !explain && (
        <div className="selbar" role="toolbar" aria-label="선택한 부분" onMouseDown={(e) => e.preventDefault()}>
          <button className="primary" onClick={explainSel} disabled={!!busy}>선택한 부분 해석: &ldquo;{sel.length > 30 ? sel.slice(0, 30) + "…" : sel}&rdquo;</button>
          <button onClick={() => { setAskSel({ text: sel, page: selPage }); setTab('ask'); setSel(''); setTimeout(() => askRef.current?.focus()); }}>이 부분 질문</button>
          <button onClick={() => copyQuote(sel, selPage)}>인용 복사</button>
          <button onClick={highlightSel}>형광펜</button>
          {sel.length <= 60 && sel.trim().split(/\s+/).length <= 6 && <button onClick={wordSel} disabled={!!busy}>단어장</button>}
        </div>
      )}
      {toast && <p className="toast" role="status">{toast}</p>}
      {explain && (
        <aside className="sheet" aria-label="선택한 부분 해석">
          <div className="row"><strong lang="en" style={{ fontFamily: 'Georgia, serif' }}>&ldquo;{explain.src.slice(0, 200)}&rdquo;</strong><button style={{ marginLeft: 'auto' }} onClick={() => setExplain(null)}>닫기</button></div>
          <Rich text={explain.text} onCite={cite} label={citeLabel} />
        </aside>
      )}
    </>
  );
}
