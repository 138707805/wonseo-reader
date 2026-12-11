'use client';
import { useEffect, useState } from 'react';
import { getEngine, getStatus, setEngine, type Engine, type Status } from '@/lib/ai';

/** AI engine picker with this month's remaining allowance; also shows the server's notices (e.g. switched to Groq). */
export function EngineSelect() {
  const [status, setStatus] = useState<Status | null>(null);
  const [engine, setLocal] = useState<Engine | ''>('');
  const [notice, setNotice] = useState('');

  const refresh = (fresh = false) => getStatus(fresh).then((s) => {
    setStatus(s);
    const saved = getEngine();
    setLocal(saved && s[saved] ? saved : s.claude ? 'claude' : s.groq ? 'groq' : '');
  });

  useEffect(() => {
    refresh();
    const onNotice = (e: Event) => { setNotice((e as CustomEvent<string>).detail); refresh(true); };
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
