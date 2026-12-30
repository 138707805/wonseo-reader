'use client';
import { useState } from 'react';
import { Say } from '@/components/Say';
import { BOX_DAYS, dueWords, notesMarkdown, review, vocabCsv, type Note, type Word } from '@/lib/study';
import { saveFile } from '@/lib/save';

type Props = {
  title: string; notes: Note[]; onNotes: (n: Note[]) => void; words: Word[]; onWords: (w: Word[]) => void;
  label: (page: number) => string; go: (page: number) => void;
  cite: (page: number) => string; copyQuote: (text: string, page: number) => void;
};

/** Highlights with notes (Markdown export) and the vocabulary list with flashcard review (CSV export for Anki/Quizlet). */
export function NotesPanel({ title, notes, onNotes, words, onWords, label, go, cite, copyQuote }: Props) {
  const [cards, setCards] = useState<Word[] | null>(null); // this review's queue
  const [shown, setShown] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const due = dueWords(words, now).length;
  const sorted = [...notes].sort((a, b) => a.page - b.page || a.at - b.at);

  function answer(knew: boolean) {
    const [c, ...rest] = cards!;
    const next = review(c, knew, Date.now());
    onWords(words.map((w) => (w.at === c.at ? next : w)));
    setCards(knew ? rest : [...rest, next]); // a missed card comes back at the end of this round
    setShown(false);
    setNow(Date.now());
  }

  return (
    <div className="stack">
      <section className="stack" aria-label="형광펜·메모">
        <div className="row">
          <strong>형광펜·메모 {notes.length}개</strong>
          {notes.length > 0 && <button style={{ marginLeft: 'auto' }} onClick={() => saveFile(`${title} 메모.md`, notesMarkdown(title, notes, label, (n) => cite(n.page)), 'text/markdown')}>Markdown으로 저장</button>}
        </div>
        {notes.length === 0 && <p className="muted">원문에서 문장을 드래그하고 &lsquo;형광펜&rsquo;을 누르면 여기에 모입니다. 메모를 붙이고 인용과 함께 Markdown(노션·옵시디언)으로 저장할 수 있습니다.</p>}
        {sorted.map((n) => (
          <div key={n.at} className="card stack">
            <div className="row">
              <button className="link" onClick={() => go(n.page)}>{label(n.page)}</button>
              <span className="row" style={{ marginLeft: 'auto' }}>
                <button onClick={() => copyQuote(n.text, n.page)}>인용 복사</button>
                <button onClick={() => { if (!n.note?.trim() || confirm('여기에 쓴 메모도 함께 지워집니다. 지울까요?')) onNotes(notes.filter((x) => x.at !== n.at)); }} aria-label={`${label(n.page)} 형광펜 지우기`}>지우기</button>
              </span>
            </div>
            <blockquote lang="en">{n.text}</blockquote>
            <textarea rows={2} placeholder="메모 (내 생각, 과제에 쓸 곳…)" aria-label={`${label(n.page)} 메모`} value={n.note ?? ''}
              onChange={(e) => onNotes(notes.map((x) => (x.at === n.at ? { ...x, note: e.target.value } : x)))} />
          </div>
        ))}
      </section>

      <section className="stack" aria-label="단어장">
        <div className="row">
          <strong>단어장 {words.length}개</strong>
          {words.length > 0 && <span className="muted">· 오늘 복습할 카드 {due}개</span>}
          <span className="row" style={{ marginLeft: 'auto' }}>
            {due > 0 && !cards?.length && <button className="primary" onClick={() => { setCards(dueWords(words, Date.now())); setShown(false); }}>복습 시작</button>}
            {words.length > 0 && <button onClick={() => saveFile(`${title} 단어장.csv`, vocabCsv(words), 'text/csv')}>CSV로 저장(Anki·Quizlet)</button>}
          </span>
        </div>
        {words.length === 0 && <p className="muted">원문에서 모르는 단어를 드래그하고 &lsquo;단어장&rsquo;을 누르면 그 문장에 맞는 뜻과 함께 들어갑니다.</p>}
        {cards && (cards.length ? (
          <section className="card stack" aria-label="단어 카드">
            <p className="muted">남은 카드 {cards.length}장</p>
            <strong lang="en" style={{ fontSize: '1.4em' }}>{cards[0].word}</strong>
            <p className="muted" lang="en">{cards[0].sentence}</p>
            <div className="row"><Say text={cards[0].word} label="발음 듣기" />{cards[0].sentence && <Say text={cards[0].sentence} label="문장 듣기" />}</div>
            {shown ? (
              <>
                <p>{cards[0].meaning}</p>
                <div className="row"><button className="primary" onClick={() => answer(true)}>알았다</button><button onClick={() => answer(false)}>몰랐다</button></div>
              </>
            ) : <button className="primary" onClick={() => setShown(true)}>뜻 보기</button>}
          </section>
        ) : <p role="status">이번 복습을 마쳤습니다. 알았던 카드는 {BOX_DAYS.slice(1).join('·')}일 간격으로 다시 나옵니다.</p>)}
        {words.length > 0 && (
          <ul className="hits">
            {words.map((w) => (
              <li key={w.at}>
                <strong lang="en">{w.word}</strong> — {w.meaning} <button className="link" onClick={() => go(w.page)}>{label(w.page)}</button>{' '}
                <button className="link" onClick={() => onWords(words.filter((x) => x.at !== w.at))} aria-label={`${w.word} 지우기`}>지우기</button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
