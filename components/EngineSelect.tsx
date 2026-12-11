'use client';
import { useEffect, useState } from 'react';
import { getEngine, setEngine, type Engine } from '@/lib/ai';

type Status = { claude: boolean; groq: boolean; claudeModel: string };

/** AI engine picker; only shows engines the server has keys for. */
export function EngineSelect() {
  const [status, setStatus] = useState<Status | null>(null);
  const [engine, setLocal] = useState<Engine | ''>('');

  useEffect(() => {
    fetch('/api/ai').then((r) => r.json()).then((s: Status) => {
      setStatus(s);
      const saved = getEngine();
      setLocal(saved && s[saved] ? saved : s.claude ? 'claude' : s.groq ? 'groq' : '');
    }).catch(() => setStatus({ claude: false, groq: false, claudeModel: '' }));
  }, []);

  if (!status) return null;
  if (!status.claude && !status.groq) return <span className="muted">AI 키가 아직 설정되지 않았습니다</span>;
  return (
    <label className="row muted">
      AI
      <select value={engine} onChange={(e) => { const v = e.target.value as Engine; setLocal(v); setEngine(v); }} aria-label="AI 엔진">
        {status.claude && <option value="claude">Claude (고품질 · 유료)</option>}
        {status.groq && <option value="groq">Groq (무료 · 한도 있음)</option>}
      </select>
    </label>
  );
}
