'use client';
import { useEffect, useState } from 'react';

/** A tab left open keeps running the old code after a deploy; say so, and let the reader reload when it suits them. */
export function NewVersion() {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    const mine = process.env.NEXT_PUBLIC_BUILD;
    if (!mine || mine === 'dev') return;
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      fetch('/version.txt', { cache: 'no-store' }).then((r) => (r.ok ? r.text() : mine)).then((v) => setStale(v.trim() !== mine)).catch(() => {});
    };
    check();
    const t = setInterval(check, 10 * 60_000);
    document.addEventListener('visibilitychange', check);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', check); };
  }, []);
  if (!stale) return null;
  return (
    <p className="ocrbar row" role="status">
      <span>새 버전이 나왔습니다. 새로고침하면 바뀐 기능이 보입니다(서재·해석 기록은 그대로).</span>
      <button onClick={() => location.reload()}>새로고침</button>
    </p>
  );
}
