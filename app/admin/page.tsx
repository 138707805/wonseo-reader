'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AI_URL } from '@/lib/ai';
import { getToken, logout, sendLink, takeLinkSession } from '@/lib/auth';
import { fmtUsd, translateEstimate } from '@/lib/text';

type Settings = { claudeUsdPerIpMonth: number; claudeUsdAllMonth: number; groqPerIpDay: number; groqPerIpMonth: number; translateModel: string };
type NumKey = Exclude<keyof Settings, 'translateModel'>;
type Admin = {
  email: string;
  settings: Settings;
  defaults: Settings;
  bounds: Record<NumKey, number>;
  models: Record<string, { label: string; input: number; output: number }>;
  usage: {
    month: string; claudeUsd: number; claudeRequests: number; groqRequests: number; groqToday: number; ips: number;
    top: { who: string; claudeUsd: number; claudeRequests: number; groqRequests: number }[];
  };
};

const FIELDS: { key: NumKey; label: string; unit: string; step: number }[] = [
  { key: 'claudeUsdPerIpMonth', label: 'Claude 한도 (IP 하나당, 한 달)', unit: '$', step: 0.5 },
  { key: 'claudeUsdAllMonth', label: 'Claude 한도 (앱 전체, 한 달) — 실제로 낼 수 있는 최대 금액', unit: '$', step: 1 },
  { key: 'groqPerIpDay', label: 'Groq 무료 (IP 하나당, 하루)', unit: '회', step: 10 },
  { key: 'groqPerIpMonth', label: 'Groq 무료 (IP 하나당, 한 달)', unit: '회', step: 100 },
];
const SAMPLE_PAGE = ['a'.repeat(3500)]; // a typical textbook page, for "about N pages"

export default function AdminPage() {
  const [phase, setPhase] = useState<'loading' | 'login' | 'sent' | 'denied' | 'ready'>('loading');
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState('');
  const [denied, setDenied] = useState({ email: '', userId: '' });
  const [data, setData] = useState<Admin | null>(null);
  const [form, setForm] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);

  async function request(action: 'get' | 'save', settings?: Settings) {
    const token = await getToken();
    if (!token) { setPhase('login'); return; }
    const res = await fetch(AI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ task: 'admin', action, settings }),
    });
    const d = await res.json().catch(() => ({ error: `서버 오류 (${res.status})` }));
    if (res.status === 401) { await logout(); setMsg(d.error); setPhase('login'); return; }
    if (res.status === 403) { setDenied({ email: d.email ?? '', userId: d.userId ?? '' }); setPhase('denied'); return; }
    if (!res.ok) { setMsg(d.error); return; }
    setData(d); setForm(d.settings); setPhase('ready');
    if (action === 'save') setMsg('저장했습니다. 다음 AI 요청부터 적용됩니다.');
  }

  useEffect(() => {
    const err = takeLinkSession();
    if (err) setMsg(err);
    request('get').catch((e) => { setMsg(String(e.message ?? e)); setPhase('login'); });
  }, []);

  const run = (f: () => Promise<void>) => { setBusy(true); setMsg(''); f().catch((e) => setMsg(String(e.message ?? e))).finally(() => setBusy(false)); };

  return (
    <main className="wrap stack">
      <div className="row">
        <h1 style={{ margin: 0 }}>관리자</h1>
        <Link href="/" style={{ marginLeft: 'auto' }}>← 서재</Link>
      </div>
      {msg && <p role="status" className={/저장했습니다/.test(msg) ? 'muted' : 'error'}>{msg}</p>}

      {phase === 'loading' && <p className="muted">확인하는 중…</p>}

      {phase === 'login' && (
        <form className="card stack" onSubmit={(e) => { e.preventDefault(); run(async () => { await sendLink(email.trim()); setPhase('sent'); }); }}>
          <label className="field">관리자 이메일
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
          </label>
          <button className="primary" disabled={busy}>로그인 링크 받기</button>
          <p className="muted">메일로 온 링크를 누르면 이 페이지로 돌아와 로그인됩니다. 비밀번호는 없습니다.
            로그인은 <b>링크가 열린 브라우저</b>에만 저장됩니다(예: Gmail 앱 안의 화면). 다른 브라우저에서 쓰려면 그 브라우저에서 링크를 다시 받으세요.
            메일은 한 시간에 2통까지 보낼 수 있습니다.</p>
        </form>
      )}

      {phase === 'sent' && (
        <section className="card stack">
          <p>{email}로 로그인 링크를 보냈습니다. 메일의 링크를 누르세요(안 보이면 스팸함도 확인해 주세요).</p>
          <button className="link" onClick={() => setPhase('login')}>다른 이메일로 다시 받기</button>
        </section>
      )}

      {phase === 'denied' && (
        <section className="card stack">
          <p>이 계정({denied.email})은 아직 관리자로 지정되지 않았습니다.</p>
          <p className="muted">계정 ID: <code>{denied.userId}</code> — 운영자가 이 계정을 관리자로 지정한 뒤 아래 &quot;다시 확인&quot;을 누르세요.</p>
          <button className="primary" disabled={busy} onClick={() => run(() => request('get'))}>다시 확인</button>
          <button onClick={() => run(async () => { await logout(); setPhase('login'); })}>로그아웃</button>
        </section>
      )}

      {phase === 'ready' && data && form && (() => {
        const u = data.usage;
        const page = (model: string) => translateEstimate(SAMPLE_PAGE, data.models[model]).claudeUsd;
        const perPage = page(form.translateModel);
        return (
          <>
            <section className="card stack" aria-label="이번 달 사용량">
              <h2 style={{ margin: 0 }}>이번 달 사용량 ({u.month})</h2>
              <p>Claude: <b>${u.claudeUsd.toFixed(2)}</b> / 한도 ${data.settings.claudeUsdAllMonth} ({u.claudeRequests}회)</p>
              <p>Groq(무료): 이번 달 {u.groqRequests}회 · 오늘 {u.groqToday}회 · 사용한 IP {u.ips}곳</p>
              {u.top.length > 0 && (
                <table>
                  <thead><tr><th>IP(암호화)</th><th>Claude 비용</th><th>Claude 요청</th><th>Groq 요청</th></tr></thead>
                  <tbody>
                    {u.top.map((t) => (
                      <tr key={t.who}><td><code>{t.who}</code></td><td>${t.claudeUsd.toFixed(3)}</td><td>{t.claudeRequests}</td><td>{t.groqRequests}</td></tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="muted">IP는 암호화된 값만 저장되어 누구인지는 알 수 없습니다. 많이 쓰는 순서로 20곳까지 보입니다.</p>
            </section>

            <form className="card stack" aria-label="설정" onSubmit={(e) => { e.preventDefault(); run(() => request('save', form)); }}>
              <h2 style={{ margin: 0 }}>설정</h2>
              <label className="field">해석에 쓸 Claude 모델
                <select value={form.translateModel} onChange={(e) => setForm({ ...form, translateModel: e.target.value })}>
                  {Object.entries(data.models).map(([id, m]) => <option key={id} value={id}>{m.label} — 한 쪽 약 {fmtUsd(page(id))}</option>)}
                </select>
              </label>
              <p className="muted">질문·요약·선택 해석은 항상 Opus를 씁니다. Haiku는 Claude가 처리를 거절하면 Groq로 넘어갑니다.</p>
              {FIELDS.map((f) => (
                <label key={f.key} className="field">{f.label} (최대 {f.unit === '$' ? `$${data.bounds[f.key]}` : `${data.bounds[f.key]}회`})
                  <input type="number" min={0} max={data.bounds[f.key]} step={f.step} value={form[f.key]} required
                    onChange={(e) => setForm({ ...form, [f.key]: Number(e.target.value) })} />
                </label>
              ))}
              <p className="muted">
                이 설정이면 Claude 해석은 IP 하나당 한 달 약 {Math.floor(form.claudeUsdPerIpMonth / perPage)}쪽, 앱 전체로 약 {Math.floor(form.claudeUsdAllMonth / perPage)}쪽입니다
                (한 쪽 3,500자 기준). 한도를 넘으면 무료 Groq로 이어집니다.
              </p>
              <div className="row">
                <button className="primary" disabled={busy}>저장</button>
                <button type="button" className="link" onClick={() => setForm(data.defaults)}>처음 값으로</button>
                <span className="muted" style={{ marginLeft: 'auto' }}>{data.email}</span>
                <button type="button" onClick={() => run(async () => { await logout(); setData(null); setPhase('login'); })}>로그아웃</button>
              </div>
            </form>
          </>
        );
      })()}
    </main>
  );
}
