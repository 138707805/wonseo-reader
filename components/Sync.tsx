'use client';
import { useEffect, useState } from 'react';
import { closeCode, cleanCode, codeFromLink, forget, getCode, newCode, shareLink, startSync, syncNow, syncState, type SyncState } from '@/lib/sync';

const ASK = '기기 사이 동기화를 켤까요? 이 기기의 책 글자·해석·메모도 암호화되어 서버에 올라갑니다(PDF 파일은 올리지 않음).';

/** Runs sync in the background on every page: at start, when the app comes back or goes away, every 2 minutes, when back online. */
export function SyncAgent() {
  useEffect(() => {
    const link = codeFromLink(); // a link from another device: …/#sync=CODE
    if (link && link !== getCode()) {
      if (confirm(getCode() ? `${ASK}\n\n지금 쓰는 다른 코드의 동기화는 이 기기에서 꺼집니다(책은 그대로).` : ASK)) startSync(link);
    } else syncNow();
    const kick = () => syncNow();
    const t = setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 120_000);
    document.addEventListener('visibilitychange', kick);
    addEventListener('online', kick);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', kick); removeEventListener('online', kick); };
  }, []);
  return null;
}

/** The library's sync card: turn on with a new code or another device's code, share the link, turn off. */
export function SyncPanel() {
  const [code, setCode] = useState<string | null>(null);
  const [st, setSt] = useState<SyncState>(syncState());
  const [typed, setTyped] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => {
    const on = () => { setSt(syncState()); setCode(getCode()); };
    on();
    addEventListener('sync-state', on);
    return () => removeEventListener('sync-state', on);
  }, []);
  const start = (c: string) => { setMsg(''); startSync(c); setCode(c); };
  const send = async () => {
    const url = shareLink(code!);
    if (navigator.share) { await navigator.share({ title: '원서 읽기 도우미 동기화', url }).catch(() => {}); return; }
    await navigator.clipboard.writeText(url).then(() => setMsg('연결 링크를 복사했습니다. 다른 기기로 보내 여세요.'), () => setMsg(url));
  };
  return (
    <section className="card stack" aria-label="기기 사이 동기화">
      <h2 style={{ fontSize: '1rem', margin: 0 }}>기기 사이 동기화</h2>
      {!code ? (
        <>
          <p className="muted" style={{ margin: 0 }}>
            휴대폰·태블릿·컴퓨터에서 같은 서재를 씁니다. 켜면 책 글자·해석·요약·용어집·메모·단어장·읽던 위치가 이 기기에서 <strong>암호화</strong>되어
            서버에 저장되고(코드 없이는 운영자도 읽을 수 없음), 같은 코드를 넣은 기기끼리 자동으로 맞춰집니다. PDF 파일은 올리지 않습니다 —
            다른 기기에서 같은 PDF를 넣으면 원본 쪽 보기도 됩니다.
          </p>
          <div className="row"><button className="primary" onClick={() => { if (confirm(ASK)) start(newCode()); }}>동기화 켜기 (새 코드)</button></div>
          <form className="row" onSubmit={(e) => {
            e.preventDefault();
            const c = cleanCode(typed);
            if (!c) { setMsg('코드는 글자 20개입니다(예: ABCDE-FGHJK-LMNPQ-RSTUV).'); return; }
            if (confirm(ASK)) { setTyped(''); start(c); }
          }}>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="다른 기기의 코드 XXXXX-XXXXX-…" aria-label="다른 기기의 동기화 코드" autoComplete="off" style={{ flex: '1 1 16em' }} />
            <button type="submit">이 코드로 연결</button>
          </form>
        </>
      ) : (
        <>
          <p style={{ margin: 0 }}>이 기기의 동기화 코드: <code aria-label="동기화 코드" style={{ whiteSpace: 'nowrap' }}>{code}</code></p>
          <p className="muted" style={{ margin: 0 }}>
            &lsquo;연결 링크 보내기&rsquo;로 링크를 다른 기기에 보내(카카오톡 &lsquo;나와의 채팅&rsquo; 등) 그 기기에서 열거나, 그 기기 서재의 이 칸에 코드를 넣으면 연결됩니다.
            코드를 아는 사람은 누구나 이 서재를 볼 수 있으니 비밀번호처럼 남에게 주지 마세요.
          </p>
          <p role="status" style={{ margin: 0 }}>
            {st.busy ? `동기화 중… (올림 ${st.sent} · 받음 ${st.got})`
              : st.error ? <span className="error">동기화하지 못했습니다: {st.error}</span>
              : st.at ? `마지막 동기화 ${new Date(st.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })} (올림 ${st.sent} · 받음 ${st.got})` : ''}
          </p>
          <div className="row">
            <button className="primary" onClick={send}>연결 링크 보내기</button>
            <button disabled={st.busy} onClick={() => syncNow()}>지금 동기화</button>
            <button className="link" onClick={async () => { await forget(); setCode(null); setMsg('이 기기의 동기화를 껐습니다. 책은 그대로 있습니다.'); }}>이 기기에서 끄기</button>
            <button className="link" onClick={async () => {
              if (!confirm('동기화를 끄고 서버에 올린 자료를 모두 지울까요? 각 기기의 책은 그대로 남고, 다른 기기도 다음 동기화 때 꺼집니다.')) return;
              try { await closeCode(); setCode(null); setMsg('서버의 동기화 자료를 지우고 동기화를 껐습니다.'); } catch (e) { setMsg((e as Error).message); }
            }}>끄고 서버에서 지우기</button>
          </div>
        </>
      )}
      {st.closed && !code && <p role="status" style={{ margin: 0 }}>다른 기기에서 동기화를 끄고 서버 자료를 지워서 이 기기도 꺼졌습니다. 책은 이 기기에 그대로 있습니다.</p>}
      {msg && <p role="status" style={{ margin: 0 }}>{msg}</p>}
    </section>
  );
}
