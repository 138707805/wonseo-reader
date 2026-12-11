'use client';
import { useEffect, useState } from 'react';
import { AI_URL, getEngine, setEngine, type Engine } from '@/lib/ai';

type Status = { claude: boolean; groq: boolean; claudeLeftUsd: number; groqLeft: number };

/** AI engine picker with this month's remaining allowance; also shows the server's notices (e.g. switched to Groq). */
export function EngineSelect() {
  const [status, setStatus] = useState<Status | null>(null);
  const [engine, setLocal] = useState<Engine | ''>('');
  const [notice, setNotice] = useState('');

  const refresh = () => fetch(AI_URL).then((r) => r.json()).then((s: Status) => {
    setStatus(s);
    const saved = getEngine();
    setLocal(saved && s[saved] ? saved : s.claude ? 'claude' : s.groq ? 'groq' : '');
  }).catch(() => setStatus({ claude: false, groq: false, claudeLeftUsd: 0, groqLeft: 0 }));

  useEffect(() => {
    refresh();
    const onNotice = (e: Event) => { setNotice((e as CustomEvent<string>).detail); refresh(); };
    addEventListener('ai-notice', onNotice);
    return () => removeEventListener('ai-notice', onNotice);
  }, []);

  if (!status) return null;
  if (!status.claude && !status.groq) return <span className="muted">AI를 지금 쓸 수 없습니다</span>;
  return (
    <span className="row muted">
      <label className="row">
        AI
        <select value={engine} onChange={(e) => { const v = e.target.value as Engine; setLocal(v); setEngine(v); }} aria-label="AI 엔진">
          {status.claude && <option value="claude">Claude (고품질 · 이번 달 남은 ${status.claudeLeftUsd.toFixed(2)})</option>}
          {status.groq && <option value="groq">Groq (무료 · 오늘 {status.groqLeft}회 남음)</option>}
        </select>
      </label>
      {notice && <span role="status">{notice}</span>}
    </span>
  );
}
