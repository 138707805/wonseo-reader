'use client';
import { useEffect, useState } from 'react';

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let deferred: InstallPrompt | null = null; // Chrome/Samsung Internet offer installing once per page load: keep the offer for the button

/** On every page: the service worker (opens the app without a network) and the browser's install offer. */
export function Pwa() {
  useEffect(() => {
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') navigator.serviceWorker.register('/sw.js').catch(() => {});
    const keep = (e: Event) => { e.preventDefault(); deferred = e as InstallPrompt; dispatchEvent(new Event('install-ready')); };
    addEventListener('beforeinstallprompt', keep);
    return () => removeEventListener('beforeinstallprompt', keep);
  }, []);
  return null;
}

/** The library's "install as an app" card; hidden inside the installed app. */
export function InstallCard() {
  const [mode, setMode] = useState<'app' | 'prompt' | 'ios' | 'other' | null>(null);
  useEffect(() => {
    const pick = () => setMode(matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone ? 'app'
      : deferred ? 'prompt' : /iPhone|iPad|iPod/.test(navigator.userAgent) ? 'ios' : 'other');
    pick();
    addEventListener('install-ready', pick);
    addEventListener('appinstalled', pick);
    return () => { removeEventListener('install-ready', pick); removeEventListener('appinstalled', pick); };
  }, []);
  if (!mode || mode === 'app') return null;
  return (
    <section className="card stack" aria-label="앱으로 설치">
      <h2 style={{ fontSize: '1rem', margin: 0 }}>앱으로 설치</h2>
      <p className="muted" style={{ margin: 0 }}>
        홈 화면에 아이콘을 두고 앱처럼 엽니다(주소창 없이 전체 화면, 한 번 연 화면은 인터넷이 없어도 열림). 설치해도 서재는 이 브라우저의 것과 같습니다.
      </p>
      {mode === 'prompt' ? (
        <div className="row"><button className="primary" onClick={async () => { await deferred?.prompt(); deferred = null; setMode('other'); }}>홈 화면에 설치</button></div>
      ) : mode === 'ios' ? (
        <p style={{ margin: 0 }}>iPhone·iPad: Safari 아래쪽의 <strong>공유</strong> 버튼 → <strong>홈 화면에 추가</strong>.</p>
      ) : (
        <p style={{ margin: 0 }}>
          갤럭시(삼성 인터넷): 아래 메뉴 ≡ → <strong>현재 페이지 추가</strong> → <strong>홈 화면</strong>. Chrome: 오른쪽 위 ⋮ → <strong>홈 화면에 추가</strong>(또는 <strong>앱 설치</strong>).
          컴퓨터 Chrome·Edge: 주소창 오른쪽의 설치 아이콘.
        </p>
      )}
    </section>
  );
}
