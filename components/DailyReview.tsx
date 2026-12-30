'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Say } from '@/components/Say';
import { all, get, put, type Book } from '@/lib/db';
import {
  dailyWords,
  dayKey,
  loadDailyDone,
  reviewWord,
  saveDailyDone,
  type DailyDone,
  type Word,
  type WordRef,
} from '@/lib/study';

type Shelf = { book: Book; words: Word[] }[];
type Phase = 'loading' | 'empty' | 'quiz' | 'done';

const keyOf = (r: WordRef) => `${r.bookId}:${r.word.at}`;
const refsOf = (shelf: Shelf): WordRef[] =>
  shelf.flatMap(({ book, words }) => words.map((word) => ({ bookId: book.id, bookTitle: book.title, word })));

/**
 * 오늘의 5개 복습: 여러 책의 단어장에서 오늘 복습할 때가 된 것(없으면 곧 복습할 것)부터 5개를 골라 카드로 본다.
 * 알았다/몰랐다는 그 책의 단어장(`${bookId}:vocab`)에 바로 저장한다(기기 안, 동기화를 켜면 함께 감).
 */
export function DailyReview() {
  const [shelf, setShelf] = useState<Shelf | null>(null);
  const [queue, setQueue] = useState<WordRef[]>([]);
  const [sessionSize, setSessionSize] = useState(0);
  const [answered, setAnswered] = useState<Record<string, boolean>>({});
  const [shown, setShown] = useState(false);
  const [due, setDue] = useState(0);
  const [total, setTotal] = useState(0);
  const [done, setDone] = useState<DailyDone | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const saving = useRef<Promise<unknown>>(Promise.resolve()); // 저장은 한 번에 하나씩

  function begin(items: WordRef[]) {
    setQueue(items);
    setSessionSize(items.length);
    setAnswered({});
    setShown(false);
    setPhase(items.length ? 'quiz' : 'empty');
  }

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const books = await all<Book>('books');
        const loaded: Shelf = await Promise.all(
          books.map(async (book) => ({ book, words: (await get<Word[]>('cache', `${book.id}:vocab`)) ?? [] })),
        );
        if (!live) return;
        const now = Date.now();
        const info = dailyWords(refsOf(loaded), now);
        const saved = loadDailyDone(now);
        setShelf(loaded);
        setDue(info.due);
        setTotal(info.total);
        setDone(saved);
        if (saved) {
          setQueue(info.items);
          setPhase('done');
        } else if (!info.items.length) {
          setPhase('empty');
        } else {
          begin(info.items);
        }
      } catch {
        if (live) setPhase('empty');
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  function answer(knew: boolean) {
    const head = queue[0];
    if (!head || !shelf) return;
    const now = Date.now();
    const nextWord = reviewWord(head.word, knew, now);
    const nextShelf = shelf.map((s) =>
      s.book.id === head.bookId ? { ...s, words: s.words.map((w) => (w.at === head.word.at ? nextWord : w)) } : s,
    );
    setShelf(nextShelf);
    // 화면을 연 뒤 동기화가 다른 기기의 단어를 가져왔을 수 있다: 지금 저장된 단어장을 다시 읽어 이 단어만 바꾼다.
    const key = `${head.bookId}:vocab`;
    saving.current = saving.current.catch(() => {}).then(async () => {
      const now = (await get<Word[]>('cache', key)) ?? [];
      await put('cache', key, now.map((w) => (w.at === nextWord.at ? nextWord : w)));
    });
    const k = keyOf(head);
    const nextAnswered = k in answered ? answered : { ...answered, [k]: knew };
    setAnswered(nextAnswered);
    setShown(false);
    const info = dailyWords(refsOf(nextShelf), now);
    setDue(info.due);
    setTotal(info.total);
    const rest = queue.slice(1);
    const nextQueue = knew ? rest : [...rest, { ...head, word: nextWord }];
    if (nextQueue.length) {
      setQueue(nextQueue);
      return;
    }
    // 이번 묶음의 모든 카드를 알게 됐다: 오늘 기록에 더한다(같은 날 다시 복습하면 합산).
    const reviewed = Object.keys(nextAnswered).length;
    const knewCount = Object.values(nextAnswered).filter(Boolean).length;
    const prev = loadDailyDone(now);
    const rec: DailyDone = {
      day: dayKey(now),
      reviewed: (prev?.reviewed ?? 0) + reviewed,
      knew: (prev?.knew ?? 0) + knewCount,
      at: new Date(now).toISOString(),
    };
    saveDailyDone(rec);
    setDone(rec);
    setQueue([]);
    setPhase('done');
  }

  function more() {
    if (!shelf) return;
    const info = dailyWords(refsOf(shelf), Date.now());
    setDue(info.due);
    setTotal(info.total);
    begin(info.items);
  }

  if (phase === 'loading') return <p className="muted">단어장을 불러오는 중…</p>;

  if (phase === 'empty')
    return (
      <section className="card stack" data-testid="daily-review-empty">
        <strong>오늘 복습할 단어가 없어요.</strong>
        <p className="muted">
          원서에서 모르는 단어를 드래그하고 &lsquo;단어장&rsquo;을 누르면 그 문장과 함께 단어장에 들어가요. 그 단어들이 여기에서 하루 5개씩 다시 나와요.
        </p>
        <div className="row">
          <Link href="/" replace className="button-like primary">
            서재로
          </Link>
        </div>
      </section>
    );

  if (phase === 'done')
    return (
      <section className="card stack" data-testid="daily-review-done">
        <div className="row">
          <strong style={{ fontSize: '1.15em' }}>오늘의 5개 복습</strong>
          <span className="badge ok" data-testid="daily-review-badge">
            ✓ 오늘 완료
          </span>
        </div>
        {done && (
          <p data-testid="daily-review-score">
            오늘 <strong>{done.reviewed}개</strong> 복습했어요 · 그중 <strong>{done.knew}개</strong>를 알았어요.
          </p>
        )}
        <p className="muted">
          알았던 단어는 1·3·7·14·30일 간격으로 다시 나오고, 몰랐던 단어는 오늘 복습에 남아 다음 카드로 다시 나와요.
          {due > 0 ? ` 지금 복습 대기 ${due}개.` : ' 오늘 복습은 다 했어요.'}
        </p>
        <div className="row">
          {due > 0 && (
            <button className="primary" onClick={more} data-testid="daily-review-more">
              남은 복습 {Math.min(5, due)}개 더 →
            </button>
          )}
          <Link href="/" replace className="button-like">
            서재로
          </Link>
        </div>
      </section>
    );

  const c = queue[0];
  const checked = Object.keys(answered).length;
  return (
    <section className="card stack" aria-label="단어 카드" data-testid="daily-review-card">
      <p className="muted" data-testid="daily-review-progress">
        오늘의 {sessionSize}개 중 {checked}개 확인 · 남은 카드 {queue.length}장 · 단어장 {total}개
      </p>
      <strong lang="en" style={{ fontSize: '1.6em' }} data-testid="daily-review-word">
        {c.word.word}
      </strong>
      <div className="row">
        <Say text={c.word.word} label="발음 듣기" />
        {c.word.sentence && <Say text={c.word.sentence} label="문장 듣기" />}
      </div>
      {c.word.sentence && (
        <p className="muted" lang="en" data-testid="daily-review-sentence">
          {c.word.sentence}
        </p>
      )}
      <p className="muted" data-testid="daily-review-source">
        {c.bookTitle} · {c.word.page}장
      </p>
      {shown ? (
        <>
          <p data-testid="daily-review-meaning">{c.word.meaning}</p>
          <div className="row">
            <button className="primary" onClick={() => answer(true)} data-testid="daily-review-knew">
              알았다
            </button>
            <button onClick={() => answer(false)} data-testid="daily-review-forgot">
              몰랐다
            </button>
          </div>
        </>
      ) : (
        <div className="row">
          <button className="primary" onClick={() => setShown(true)} data-testid="daily-review-show">
            뜻 보기
          </button>
        </div>
      )}
    </section>
  );
}
