'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AI_URL } from '@/lib/ai';
import { adminAuth, logout, sendLink, takeLinkSession } from '@/lib/auth';
import { fmtUsd, translateEstimate } from '@/lib/text';

type Settings = { claudeUsdPerIpMonth: number; claudeUsdAllMonth: number; groqPerIpDay: number; groqPerIpMonth: number; translateModel: string };
type NumKey = Exclude<keyof Settings, 'translateModel'>;
type Admin = {
  email: string;
  settings: Settings;
  defaults: Settings;
  bounds: Record<NumKey, number>;
  models: Record<string, { label: string; input: number; output: number }>;
  link?: string;
  credit: { usd: number; at: string } | null;
  platform: { configured: boolean; error?: string; monthUsd?: number; refreshedAt?: string | null; spentSinceCredit?: number; remainingUsd?: number };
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
  const [link, setLink] = useState('');
  const [creditInput, setCreditInput] = useState('');

  async function request(action: 'get' | 'save' | 'link' | 'unlink' | 'credit', extra: object = {}) {
    const auth = await adminAuth();
    if (!auth) { setPhase('login'); return; }
    const res = await fetch(AI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: auth },
      body: JSON.stringify({ task: 'admin', action, ...extra }),
    });
    const d = await res.json().catch(() => ({ error: `서버 오류 (${res.status})` }));
    if (res.status === 401) { await logout(); setMsg(d.error); setPhase('login'); return; }
    if (res.status === 403) { setDenied({ email: d.email ?? '', userId: d.userId ?? '' }); setPhase('denied'); return; }
    if (!res.ok) { setMsg(d.error); return; }
    setData(d); setPhase('ready');
    if (action === 'get' || action === 'save') setForm(d.settings);
    if (action === 'save') setMsg('저장했습니다. 다음 AI 요청부터 적용됩니다.');
    if (action === 'link') setLink(`${location.origin}/admin#key=${d.link}`);
    if (action === 'unlink') { setLink(''); setMsg('저장했습니다. 관리자 링크를 껐습니다.'); }
    if (action === 'credit') setMsg('저장했습니다. 입력한 잔액에서 이후 사용액을 빼서 보여 줍니다.');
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
        <Link href="/" replace style={{ marginLeft: 'auto' }}>← 서재</Link>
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

            <section className="card stack" aria-label="Claude API 잔액">
              <h2 style={{ margin: 0 }}>Claude API 잔액</h2>
              {!data.platform.configured ? (
                <>
                  <p>Claude 플랫폼과 아직 연결되지 않았습니다. 연결하면 이번 달 API 비용(이 앱과 같은 키를 쓰는 다른 앱 포함)과 남은 잔액을 계산합니다.</p>
                  <ol className="muted">
                    <li><a href="https://platform.claude.com/settings/admin-keys" target="_blank" rel="noreferrer">Claude Console의 Admin keys</a>에서 키를 만듭니다. <b>sk-ant-admin</b>으로 시작해야 합니다(일반 API 키 sk-ant-api…는 안 됨). 조직 관리자만 만들 수 있고, 개인 계정이면 먼저 조직 설정이 필요합니다.</li>
                    <li><a href="https://supabase.com/dashboard/project/scsbabdqfvwhdocibuup/functions/secrets" target="_blank" rel="noreferrer">Supabase의 Edge Function Secrets</a>에 이름 <code>ANTHROPIC_ADMIN_KEY</code>로 그 키를 넣습니다. 키는 채팅에 붙여 넣지 마세요.</li>
                    <li>이 페이지를 새로고침합니다.</li>
                  </ol>
                </>
              ) : data.platform.error ? (
                <p className="muted">자동 잔액 확인은 꺼져 있습니다(넣은 키가 Admin 키가 아님). 남은 크레딧은 <a href="https://platform.claude.com/settings/billing" target="_blank" rel="noreferrer">Console 결제 화면</a>에서 보세요. 이 앱이 쓴 금액은 위 &lsquo;이번 달 사용량&rsquo;에 나옵니다.
                  <br /><small>({data.platform.error})</small></p>
              ) : (() => {
                const p = data.platform;
                const left = p.remainingUsd;
                return (
                  <>
                    <p>이번 달 Claude API 비용(조직 전체): <b>${(p.monthUsd ?? 0).toFixed(2)}</b>
                      {p.refreshedAt && <span className="muted"> · {new Date(p.refreshedAt).toLocaleString('ko-KR')}까지 반영(보통 4시간쯤 늦음)</span>}</p>
                    {left !== undefined && data.credit ? (
                      <p>추정 잔액: <b>${left.toFixed(2)}</b>
                        <span className="muted"> = 입력한 잔액 ${data.credit.usd.toFixed(2)}({new Date(data.credit.at).toLocaleString('ko-KR')}) − 그 뒤 사용 ${(p.spentSinceCredit ?? 0).toFixed(2)}</span>
                        <br />남은 잔액으로 지금 모델 해석 약 <b>{Math.max(0, Math.floor(left / perPage)).toLocaleString('ko-KR')}쪽</b>(한 쪽 3,500자 기준)</p>
                    ) : (
                      <p className="muted">잔액은 API로 알 수 없어, Console 결제 화면(Billing)의 남은 크레딧을 한 번 입력하면 그 뒤 사용액을 빼서 계속 계산합니다.</p>
                    )}
                  </>
                );
              })()}
              {data.platform.configured && !data.platform.error && (
                <form className="row" onSubmit={(e) => { e.preventDefault(); run(() => request('credit', { usd: Number(creditInput) })); }}>
                  <label className="field" style={{ flex: 1 }}>Console의 남은 크레딧($)
                    <input type="number" min={0} max={100000} step={0.01} required value={creditInput} onChange={(e) => setCreditInput(e.target.value)} />
                  </label>
                  <button disabled={busy} style={{ alignSelf: 'end' }}>잔액 저장</button>
                </form>
              )}
            </section>

            <form className="card stack" aria-label="설정" onSubmit={(e) => { e.preventDefault(); run(() => request('save', { settings: form })); }}>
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

            <section className="card stack" aria-label="관리자 링크">
              <h2 style={{ margin: 0 }}>계속 쓰는 관리자 링크</h2>
              <p className="muted">이 링크를 북마크하거나 나에게 보내 두면 메일 없이 언제든 바로 들어옵니다. 링크를 아는 사람은 누구나 관리자가 되니 남에게 보내지 마세요.
                새 링크를 만들면 이전 링크는 바로 꺼집니다.</p>
              {link && (
                <div className="stack">
                  <input readOnly value={link} aria-label="새 관리자 링크" onFocus={(e) => e.target.select()} style={{ width: '100%' }} />
                  <div className="row">
                    <button type="button" onClick={() => navigator.clipboard.writeText(link).then(() => setMsg('저장했습니다. 링크를 복사했습니다.'))}>복사</button>
                    <span className="muted">이 화면을 떠나면 다시 볼 수 없습니다(필요하면 새로 만드세요).</span>
                  </div>
                </div>
              )}
              <div className="row">
                <button type="button" className="primary" disabled={busy} onClick={() => run(() => request('link'))}>{link ? '다시 만들기' : '링크 만들기'}</button>
                <button type="button" className="link" disabled={busy} onClick={() => run(() => request('unlink'))}>링크 끄기</button>
              </div>
            </section>
          </>
        );
      })()}
    </main>
  );
}
