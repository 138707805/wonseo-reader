'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { all, deleteBook, get, keys, put, type Book } from '@/lib/db';
import { saveFile } from '@/lib/save';
import { fmtTokens, fmtUsd, needsOcr, searchPages, translateEstimate, type Hit } from '@/lib/text';
import { dailyWords, loadDailyDone, type DailyDone, type Word, type WordRef } from '@/lib/study';
import { EngineSelect } from '@/components/EngineSelect';
import { getStatus, type Price } from '@/lib/ai';
import { SyncPanel } from '@/components/Sync';
import { InstallCard } from '@/components/Pwa';
import { getCode, syncNow } from '@/lib/sync';

type Job = { name: string; done: number; total: number; error?: string; same?: Book; attached?: boolean };

const makeBackupText = () => import('@/lib/backup').then((m) => m.makeBackup());

export default function Library() {
  const [books, setBooks] = useState<Book[] | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [query, setQuery] = useState('');
  const [over, setOver] = useState(false);
  const [price, setPrice] = useState<Price>();
  const [withFile, setWithFile] = useState<Set<string>>(new Set());
  const [backupMsg, setBackupMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [review, setReview] = useState<{ due: number; total: number; picked: number; done: DailyDone | null } | null>(null);
  useEffect(() => { getStatus().then((s) => setPrice(s.translatePrice)); }, []);

  const reload = () => Promise.all([all<Book>('books'), keys('files')]).then(async ([bs, fs]) => {
    const sorted = bs.sort((a, b) => b.addedAt - a.addedAt);
    setBooks(sorted);
    setWithFile(new Set(fs.map(String)));
    // 오늘의 5개 복습: 모든 책의 단어장을 모아 오늘 복습할 5개와 복습 대기 수를 센다.
    const vocab = await Promise.all(sorted.map(async (b) => (await get<Word[]>('cache', `${b.id}:vocab`)) ?? []));
    const refs: WordRef[] = sorted.flatMap((b, i) => vocab[i].map((word) => ({ bookId: b.id, bookTitle: b.title, word })));
    const now = Date.now();
    const info = dailyWords(refs, now);
    setReview({ due: info.due, total: info.total, picked: info.items.length, done: loadDailyDone(now) });
  });
  useEffect(() => {
    reload();
    navigator.storage?.persist?.(); // ask the browser not to evict saved books
    syncNow(); // coming back to the library: bring what the other devices changed
    const synced = () => reload(); // books brought or changed by sync
    addEventListener('sync-applied', synced);
    return () => removeEventListener('sync-applied', synced);
  }, []);

  async function addFiles(files: FileList | File[]) {
    for (const file of Array.from(files)) {
      const job: Job = { name: file.name, done: 0, total: 0 };
      const update = (patch: Partial<Job>) => { Object.assign(job, patch); setJobs((js) => js.map((j) => (j.name === job.name ? { ...job } : j))); };
      setJobs((js) => [...js, { ...job }]);
      try {
        // The same file again must open the copy that holds its translations, not start an empty one.
        const have = (await all<Book>('books')).filter((b) => b.fileName === file.name && (b.size ?? file.size) === file.size);
        const same = (n: number) => have.find((b) => b.pageCount === n);
        const id = crypto.randomUUID();
        const title = file.name.replace(/\.(pdf|hwpx?)$/i, '');
        if (/\.hwpx?$/i.test(file.name)) {
          const { readHangul } = await import('@/lib/hwp');
          const pages = await readHangul(await file.arrayBuffer());
          if (same(pages.length)) { update({ same: same(pages.length) }); continue; }
          await put('books', id, { id, title, fileName: file.name, addedAt: Date.now(), pageCount: pages.length, pages, kind: 'hwp', size: file.size } satisfies Book);
        } else {
          if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') throw new Error('PDF나 한글(HWP·HWPX) 파일만 넣을 수 있습니다.');
          const { openPdf, readPages, TEXT_VERSION } = await import('@/lib/pdf');
          const pdf = await openPdf(await file.arrayBuffer());
          const s = same(pdf.numPages);
          if (s) {
            await pdf.loadingTask.destroy();
            const attach = !(await get('files', s.id)); // a book brought by a backup file gets its PDF now
            if (attach) { await put('files', s.id, file); await reload(); }
            update({ same: s, attached: attach });
            continue;
          }
          update({ total: pdf.numPages });
          const pages = await readPages(pdf, (done) => update({ done }));
          await put('files', id, file);
          await put('books', id, { id, title, fileName: file.name, addedAt: Date.now(), pageCount: pdf.numPages, pages, kind: 'pdf', size: file.size, textVersion: TEXT_VERSION } satisfies Book);
          await pdf.loadingTask.destroy();
        }
        setJobs((js) => js.filter((j) => j.name !== file.name));
        await reload();
        syncNow();
      } catch (e) {
        console.error(e);
        const name = (e as Error).name;
        update({ error: name === 'PasswordException' ? '암호가 걸린 PDF입니다. 암호를 푼 파일(인쇄 → PDF로 저장 등)로 다시 넣어 주세요.'
          : name === 'InvalidPDFException' ? '손상됐거나 PDF가 아닌 파일입니다.'
          : name === 'QuotaExceededError' ? '기기 저장 공간이 부족합니다. 안 쓰는 책을 지우고 다시 넣어 주세요.' : (e as Error).message || '읽을 수 없는 파일입니다.' });
      }
    }
  }

  async function remove(b: Book) {
    if (!confirm(`"${b.title}"을(를) 서재에서 지울까요? 해석·요약 기록도 함께 지워집니다.${getCode() ? ' 동기화로 연결된 다른 기기에서도 지워집니다.' : ''}`)) return;
    await deleteBook(b.id);
    reload();
    syncNow();
  }

  const results: { book: Book; hits: Hit[] }[] =
    query.trim().length > 1 && books
      ? books.map((book) => ({ book, hits: searchPages(book.pages.map((p) => p.text), query, 20) })).filter((r) => r.hits.length)
      : [];

  return (
    <main className="wrap stack">
      <div className="row">
        <h1 style={{ margin: 0 }}>원서 읽기 도우미</h1>
        <span className="row" style={{ marginLeft: 'auto' }}><Link href="/compare" replace>논문 비교표</Link><EngineSelect /></span>
      </div>
      <p className="muted">
        PDF 원서와 한글(HWP·HWPX) 문서를 여러 권 넣어 두고 한국어 해석·요약·질문·찾기로 공부하세요. 책은 이 기기의 브라우저에 저장되고,
        AI 기능을 쓸 때만 해당 부분의 글자가 AI로 보내집니다(아래 &lsquo;기기 사이 동기화&rsquo;를 켜면 암호화해서 서버에도 보관).
      </p>

      {review && review.total > 0 && (
        <section className="card stack daily-card" aria-labelledby="daily-review-h" data-testid="daily-review" data-done={review.done ? '1' : '0'}>
          <div className="row">
            <strong id="daily-review-h" style={{ fontSize: '1.1em' }}>오늘의 5개 복습</strong>
            {review.done ? (
              <span className="badge ok" data-testid="daily-review-badge">✓ 오늘 완료</span>
            ) : (
              <span className="badge">{review.picked}개</span>
            )}
            <span className="muted" style={{ marginLeft: 'auto' }}>
              단어장 {review.total}개 · 복습 대기 {review.due}개
            </span>
          </div>
          <p className="muted" data-testid="daily-review-sub">
            {review.done
              ? review.due > 0
                ? `오늘 ${review.done.reviewed}개 복습했어요. 복습 대기 ${review.due}개가 더 있어요.`
                : `오늘 ${review.done.reviewed}개 복습 완료 — 오늘 복습은 다 했어요.`
              : review.due > 0
                ? `복습 대기 ${review.due}개 중 ${review.picked}개를 바로 카드로 복습해요.`
                : `오늘은 기한이 된 단어가 없어 곧 복습할 ${review.picked}개를 골라 뒀어요.`}
          </p>
          <div className="row">
            <Link href="/review" className="button-like primary" data-testid="daily-review-start">
              {review.done ? '복습 더 보기 →' : '오늘의 복습 시작 →'}
            </Link>
          </div>
        </section>
      )}

      <label
        className={`drop ${over ? 'over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files); }}
      >
        <strong>＋ 원서 추가</strong> (PDF·HWP·HWPX, 여러 권 한꺼번에 가능)
        <br />
        <span className="muted">눌러서 고르거나 여기로 끌어다 놓으세요</span>
        <input type="file" accept="application/pdf,.pdf,.hwp,.hwpx" multiple hidden onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ''; }} />
      </label>

      {jobs.map((j) => (
        <div key={j.name} className="card" role="status">
          {j.name}: {j.same ? <>{j.attached ? '다른 기기에서 가져온 책에 이 파일을 붙였습니다. 이제 원본 쪽 보기도 됩니다.' : '이미 서재에 있는 책이라 새로 넣지 않았습니다. 해석한 기록은 그 책에 그대로 있습니다.'} <Link href={`/book/${j.same.id}`}>그 책 열기</Link></>
            : j.error ? <span className="error">{j.error}</span> : j.total ? `읽는 중 ${j.done}/${j.total}장 (숨은 글자 검사 포함)` : '여는 중…'}
          {(j.error || j.same) && <button className="link" style={{ marginLeft: 8 }} onClick={() => setJobs((js) => js.filter((x) => x.name !== j.name))}>닫기</button>}
        </div>
      ))}

      {books && books.length > 0 && (
        <input type="search" placeholder="모든 책에서 찾기 (단어·구절)" value={query} onChange={(e) => setQuery(e.target.value)} style={{ width: '100%' }} aria-label="모든 책에서 찾기" />
      )}

      {query.trim().length > 1 && (
        <section className="card">
          {results.length === 0 ? <p className="muted">찾는 글자가 없습니다.</p> : results.map(({ book, hits }) => (
            <div key={book.id}>
              <strong>{book.title}</strong> <span className="muted">{hits.length}{hits.length === 20 ? '+' : ''}곳</span>
              <ul className="hits">
                {hits.slice(0, 5).map((h, i) => (
                  <li key={i}><Link href={`/book/${book.id}?p=${h.page}&q=${encodeURIComponent(query)}`}>{h.page}장</Link> <span className="muted">{h.snippet}</span></li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      {books === null ? <p className="muted">불러오는 중…</p> : books.length === 0 ? (
        <section className="card guide" aria-label="처음 쓰는 법">
          <strong>아직 서재가 비어 있습니다.</strong> 이렇게 시작하세요:
          <ol>
            <li>위 <b>&lsquo;+ 원서 추가&rsquo;</b>를 눌러 PDF나 한글 파일을 고릅니다.</li>
            <li>서재에 생긴 <b>책 제목</b>을 누릅니다.</li>
            <li><b>&lsquo;해석하기&rsquo;</b>를 누르면 한국어 해석이 나옵니다. 궁금한 건 &lsquo;질문&rsquo;에서 AI에게 물어보세요.</li>
          </ol>
        </section>
      ) : (
        <section className="books">
          {books.map((b) => {
            const hidden = b.pages.reduce((n, p) => n + p.hidden.length, 0);
            const last = Number(localStorage.getItem(`last:${b.id}`)) || 1;
            const scanned = b.kind === 'hwp' ? 0 : b.pages.filter(needsOcr).length;
            const est = translateEstimate(b.pages.map((p) => p.text), price);
            return (
              <article key={b.id} className="card book">
                <h3><Link href={`/book/${b.id}?p=${last}`}>{b.title}</Link></h3>
                <div className="row muted">
                  <span>파일 {b.pageCount}장{b.kind === 'hwp' && ' · 한글'}</span>
                  {last > 1 && <span>· 이어 읽기 {last}장</span>}
                </div>
                {est.pages > 0 && (
                  <p className="muted" style={{ margin: '6px 0 0' }}>
                    전체 해석 예상({est.pages}장): 약 {fmtTokens(est.tokens)} 토큰 · Claude 약 {fmtUsd(est.claudeUsd)} · Groq 무료
                  </p>
                )}
                <div className="row" style={{ marginTop: 8 }}>
                  {hidden > 0 && <span className="badge danger">숨은 글자 {hidden}곳</span>}
                  {b.kind !== 'hwp' && !withFile.has(b.id) && <span className="badge" title="다른 기기에서(백업·동기화) 가져온 책: 글자·해석·메모는 있고 원본 쪽 그림은 없음">원본 PDF 없음 · 같은 파일을 넣으면 붙음</span>}
                  {scanned > 0 && <span className="badge" title="책을 열면 이 기기에서 그림 속 글자를 읽습니다(무료, 파일은 올리지 않음)">스캔본: 글자 읽기 전 {scanned}장 · 열면 자동으로 읽음</span>}
                  <button className="link" style={{ marginLeft: 'auto' }} onClick={() => remove(b)}>지우기</button>
                </div>
              </article>
            );
          })}
        </section>
      )}
      <SyncPanel />
      <InstallCard />
      <section className="card stack" aria-label="다른 기기로 옮기기">
        <h2 style={{ fontSize: '1rem', margin: 0 }}>다른 기기로 옮기기 (백업 파일)</h2>
        <p className="muted">
          책의 글자, 해석, 용어집, 서지 정보, 형광펜·메모, 단어장, 요약을 한 파일로 저장합니다. PDF 파일은 넣지 않습니다(용량·저작권).
          다른 기기에서 &lsquo;불러오기&rsquo;를 하면 바로 읽고 해석을 볼 수 있고, 같은 PDF를 넣으면 원본 쪽 보기도 됩니다. 이미 있는 책은 기록만 합칩니다.
        </p>
        <div className="row">
          <button disabled={!books?.length} onClick={async () => {
            const text = await makeBackupText();
            saveFile(`원서읽기 백업 ${new Date().toISOString().slice(0, 10)}.json`, text, 'application/json');
            setBackupMsg({ text: `백업 파일을 만들었습니다 (${(text.length / 1048576).toFixed(1)}MB). 다른 기기로 보내 '백업 불러오기'로 넣으세요.` });
          }}>백업 파일 만들기</button>
          <label className="button-like">
            백업 불러오기
            <input type="file" accept="application/json,.json" className="visually-hidden" aria-label="백업 불러오기" onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                const { importBackup } = await import('@/lib/backup');
                const r = await importBackup(await f.text());
                setBackupMsg({ text: `불러왔습니다: 새 책 ${r.added}권${r.merged ? `, 이미 있던 책 ${r.merged}권은 기록을 합침` : ''}.` });
                reload();
                syncNow();
              } catch (err) {
                setBackupMsg({ text: (err as Error).name === 'QuotaExceededError' ? '기기 저장 공간이 부족합니다.' : (err as Error).message, error: true });
              }
            }} />
          </label>
        </div>
        {backupMsg && <p role={backupMsg.error ? 'alert' : 'status'} className={backupMsg.error ? 'error' : undefined}>{backupMsg.text}</p>}
      </section>
      <footer className="muted" style={{ marginTop: 24, fontSize: 13 }}><Link href="/admin" replace>관리자</Link></footer>
    </main>
  );
}
