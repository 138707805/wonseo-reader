'use client';
import { useState } from 'react';
import { findWork, KIND_LABEL, listWorks, paperMeta, type Kind, type Paper } from '@/lib/openalex';
import { reference } from '@/lib/cite';
import { saveFile } from '@/lib/save';

/** The open paper's references, the papers citing it and similar papers (OpenAlex), with free PDF links where they exist. */
export function RelatedPanel({ doi }: { doi?: string }) {
  const [work, setWork] = useState<(Paper & { refs: number }) | null>(null);
  const [kind, setKind] = useState<Kind | null>(null);
  const [lists, setLists] = useState<Partial<Record<Kind, Paper[]>>>({});
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label); setErr('');
    try { await fn(); } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  }
  const show = (k: Kind) => { setKind(k); if (!lists[k]) run(`${KIND_LABEL[k]} 불러오는 중…`, async () => { const l = await listWorks(k, work!.id); setLists((s) => ({ ...s, [k]: l })); }); };

  if (!doi) return <p className="muted">위에 DOI를 넣으면 이 논문의 참고문헌, 이 논문을 인용한 논문, 비슷한 논문을 찾아 줍니다(OpenAlex, 무료).</p>;
  const list = kind && lists[kind];
  const count = (k: Kind) => (k === 'refs' ? ` ${work!.refs}` : k === 'citing' ? ` ${work!.cited}` : '');

  return (
    <section className="card stack" aria-label="관련 논문">
      <div className="row">
        <strong>관련 논문</strong>
        {(!work || work.doi?.toLowerCase() !== doi.toLowerCase()) && (
          <button className="primary" style={{ marginLeft: 'auto' }} disabled={!!busy} onClick={() => run('OpenAlex에서 찾는 중…', async () => { setWork(await findWork(doi)); setKind(null); setLists({}); })}>OpenAlex에서 찾기</button>
        )}
      </div>
      <p className="muted">OpenAlex(전 세계 논문 목록, 무료)에서 찾습니다. 보내는 것은 DOI뿐입니다.</p>
      {busy && <p role="status" className="muted">{busy}</p>}
      {err && <p role="alert" className="error">{err}</p>}
      {work && work.doi?.toLowerCase() === doi.toLowerCase() && (
        <>
          <p className="muted">OpenAlex의 이 논문: {work.title} ({work.year ?? '연도 없음'}) · 인용 {work.cited}회</p>
          <div className="tabs" role="group" aria-label="관련 논문 종류">
            {(['refs', 'citing', 'similar'] as const).map((k) => (
              <button key={k} aria-pressed={kind === k} onClick={() => show(k)}>{KIND_LABEL[k]}{count(k)}</button>
            ))}
          </div>
          {list && (list.length ? (
            <>
              <div className="row">
                <span className="muted">{list.length}편{kind !== 'similar' && ' · 많이 인용된 순'}{list.length === 50 && ' (앞 50편)'}</span>
                <button style={{ marginLeft: 'auto' }} onClick={() => saveFile(`${KIND_LABEL[kind!]}.ris`, list.map((p) => reference(paperMeta(p), 'ris')).join('\n\n'), 'application/x-research-info-systems')}>이 목록 RIS 저장(Zotero)</button>
              </div>
              <ol className="papers">
                {list.map((p) => (
                  <li key={p.id}>
                    <a href={p.url} target="_blank" rel="noopener noreferrer" lang="en">{p.title}</a>
                    <div className="muted">
                      {[p.authors.slice(0, 3).join(', ') + (p.authors.length > 3 ? ' 외' : ''), p.year, p.venue].filter(Boolean).join(' · ')} · 인용 {p.cited}회
                      {p.pdf && <> · <a href={p.pdf} target="_blank" rel="noopener noreferrer">무료 PDF</a></>}
                    </div>
                  </li>
                ))}
              </ol>
            </>
          ) : <p>OpenAlex에 목록이 없습니다.</p>)}
        </>
      )}
    </section>
  );
}
