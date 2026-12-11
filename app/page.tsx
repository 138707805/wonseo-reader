'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { all, deleteBook, put, type Book } from '@/lib/db';
import { fmtTokens, fmtUsd, needsOcr, searchPages, translateEstimate, type Hit } from '@/lib/text';
import { EngineSelect } from '@/components/EngineSelect';
import { getStatus, type Price } from '@/lib/ai';

type Job = { name: string; done: number; total: number; error?: string; same?: Book };

export default function Library() {
  const [books, setBooks] = useState<Book[] | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [query, setQuery] = useState('');
  const [over, setOver] = useState(false);
  const [price, setPrice] = useState<Price>();
  useEffect(() => { getStatus().then((s) => setPrice(s.translatePrice)); }, []);

  const reload = () => all<Book>('books').then((bs) => setBooks(bs.sort((a, b) => b.addedAt - a.addedAt)));
  useEffect(() => {
    reload();
    navigator.storage?.persist?.(); // ask the browser not to evict saved books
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
          const { openPdf, readPages } = await import('@/lib/pdf');
          const pdf = await openPdf(await file.arrayBuffer());
          if (same(pdf.numPages)) { await pdf.loadingTask.destroy(); update({ same: same(pdf.numPages) }); continue; }
          update({ total: pdf.numPages });
          const pages = await readPages(pdf, (done) => update({ done }));
          await put('files', id, file);
          await put('books', id, { id, title, fileName: file.name, addedAt: Date.now(), pageCount: pdf.numPages, pages, kind: 'pdf', size: file.size } satisfies Book);
          await pdf.loadingTask.destroy();
        }
        setJobs((js) => js.filter((j) => j.name !== file.name));
        await reload();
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
    if (!confirm(`"${b.title}"을(를) 서재에서 지울까요? 해석·요약 기록도 함께 지워집니다.`)) return;
    await deleteBook(b.id);
    reload();
  }

  const results: { book: Book; hits: Hit[] }[] =
    query.trim().length > 1 && books
      ? books.map((book) => ({ book, hits: searchPages(book.pages.map((p) => p.text), query, 20) })).filter((r) => r.hits.length)
      : [];

  return (
    <main className="wrap stack">
      <div className="row">
        <h1 style={{ margin: 0 }}>원서 읽기 도우미</h1>
        <span className="row" style={{ marginLeft: 'auto' }}><Link href="/compare">논문 비교표</Link><EngineSelect /></span>
      </div>
      <p className="muted">
        PDF 원서와 한글(HWP·HWPX) 문서를 여러 권 넣어 두고 한국어 해석·요약·질문·찾기로 공부하세요. 책은 이 기기의 브라우저에만 저장되고,
        AI 기능을 쓸 때만 해당 부분의 글자가 AI로 보내집니다.
      </p>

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
          {j.name}: {j.same ? <>이미 서재에 있는 책이라 새로 넣지 않았습니다. 해석한 기록은 그 책에 그대로 있습니다. <Link href={`/book/${j.same.id}`}>그 책 열기</Link></>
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
        <p className="muted">아직 서재가 비어 있습니다.</p>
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
                  {scanned > 0 && <span className="badge" title="책을 열면 이 기기에서 그림 속 글자를 읽습니다(무료, 파일은 올리지 않음)">스캔본: 글자 읽기 전 {scanned}장 · 열면 자동으로 읽음</span>}
                  <button className="link" style={{ marginLeft: 'auto' }} onClick={() => remove(b)}>지우기</button>
                </div>
              </article>
            );
          })}
        </section>
      )}
      <footer className="muted" style={{ marginTop: 24, fontSize: 13 }}><Link href="/admin">관리자</Link></footer>
    </main>
  );
}
