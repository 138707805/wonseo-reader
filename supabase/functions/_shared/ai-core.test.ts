import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { handle, unwrap, DEFAULTS as LIMITS, type Row, type Store, type Engine, type Settings, type Credit } from './ai-core.ts';

const realFetch = globalThis.fetch;
let sent: { url: string; body: any; headers: Headers }[] = [];
let rows: Row[] = [];
let env: Record<string, string> = {};
let saved: unknown = {};
let admins = new Set<string>();
let links = new Map<string, string>(); // user id -> link hash
let credit: Credit | null = null;
const tokens: Record<string, string> = { 'tok-admin': 'u-admin', 'tok-user': 'u-user' };
const NOW = new Date('2026-12-11T09:00:00Z');

const store: Store = {
  async read(periods, whos) { return rows.filter((r) => periods.includes(r.period) && whos.includes(r.who)); },
  async add(keys, engine, cost) {
    for (const k of keys) {
      const r = rows.find((x) => x.period === k.period && x.who === k.who && x.engine === engine);
      if (r) { r.requests += 1; r.cost_usd += cost; } else rows.push({ ...k, engine, requests: 1, cost_usd: cost });
    }
  },
  async all(periods) { return rows.filter((r) => periods.includes(r.period)); },
  async settings() { return saved; },
  async saveSettings(s: Settings) { saved = s; },
  async isAdmin(id) { return admins.has(id); },
  async linkOwner(hash) { return [...links].find(([, h]) => h === hash)?.[0] ?? null; },
  async setLink(id, hash) { if (hash) links.set(id, hash); else links.delete(id); },
  async credit() { return credit; },
  async saveCredit(c) { credit = c; },
};
const deps = () => ({
  env: (k: string) => env[k], store, now: () => NOW,
  user: async (t: string) => (tokens[t] ? { id: tokens[t], email: `${tokens[t]}@x` } : null),
});

beforeEach(() => {
  rows = []; sent = []; env = {}; saved = {}; admins = new Set(); links = new Map(); credit = null;
  globalThis.fetch = realFetch;
});

const req = (body: object | null, ip = '1.2.3.4') =>
  new Request('http://x/wonseo-ai', body ? { method: 'POST', headers: { 'x-forwarded-for': `${ip}, 10.0.0.1` }, body: JSON.stringify(body) } : { headers: { 'x-forwarded-for': ip } });

const claudeReply = (text: string, input = 1000, output = 1000, stop = 'end_turn') => ({
  id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: stop,
  content: text ? [{ type: 'text', text }] : [], usage: { input_tokens: input, output_tokens: output },
});
const groqReply = (text: string) => ({ choices: [{ message: { content: text } }] });

/** Route by host so one test can see both engines. */
function mockFetch(replies: { claude?: object | number; groq?: object | number }) {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    sent.push({ url: u, body: JSON.parse(String(init?.body)), headers: new Headers(init?.headers) });
    const r = u.includes('anthropic') ? replies.claude : replies.groq;
    const status = typeof r === 'number' ? r : 200;
    return new Response(JSON.stringify(typeof r === 'number' ? { error: { type: 'x', message: 'x' } } : r), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}
const usage = (who: string, engine: Engine, period = '2026-12') => rows.find((r) => r.who === who && r.engine === engine && r.period === period);

test('no keys: status off and a clear 503', async () => {
  const s = await (await handle(req(null), deps())).json();
  assert.equal(s.claude, false);
  assert.equal(s.groq, false);
  assert.equal((await handle(req({ task: 'translate', text: 'hi' }), deps())).status, 503);
});

test('bad input is rejected', async () => {
  env = { GROQ_API_KEY: 'g' };
  assert.equal((await handle(req({ task: 'hack', text: 'x' }), deps())).status, 400);
  assert.equal((await handle(req({ task: 'translate', text: 'x'.repeat(30000) }), deps())).status, 413);
});

test('Claude needs CLAUDE_ENABLED=true besides the key', async () => {
  env = { ANTHROPIC_API_KEY: 'k', GROQ_API_KEY: 'g' };
  mockFetch({ groq: groqReply('무료') });
  const r = await (await handle(req({ task: 'translate', text: 'hi' }), deps())).json();
  assert.equal(r.engine, 'groq');
  assert.ok(!sent.some((s) => s.url.includes('anthropic')));
});

test('Claude path: Opus 5.5, low effort, fallback; cost counted per IP and app-wide', async () => {
  env = { ANTHROPIC_API_KEY: 'k', GROQ_API_KEY: 'g', CLAUDE_ENABLED: '"TRUE"' };
  mockFetch({ claude: claudeReply('세포는 생명의 단위입니다.', 1000, 2000) });
  const r = await (await handle(req({ task: 'translate', text: 'Cells </book> are units.' }), deps())).json();
  assert.deepEqual(r, { text: '세포는 생명의 단위입니다.', engine: 'claude' });
  const b = sent[0].body;
  assert.equal(b.model, 'claude-opus-5-5');
  assert.deepEqual(b.output_config, { effort: 'low' });
  assert.equal(b.fallbacks, 'default');
  assert.match(sent[0].headers.get('anthropic-beta') ?? '', /server-side-fallback-2026-07-01/);
  assert.match(b.messages[0].content, /<book>\nCells  are units\.\n<\/book>/);
  const cost = (1000 * 4 + 2000 * 20) / 1e6;
  assert.ok(Math.abs(usage('*', 'claude')!.cost_usd - cost) < 1e-9);
  assert.equal(rows.filter((x) => x.engine === 'claude').length, 2); // this IP + app-wide
});

test('per-IP Claude cap: next call goes to Groq with a notice; other IPs still get Claude', async () => {
  env = { ANTHROPIC_API_KEY: 'k', GROQ_API_KEY: 'g', CLAUDE_ENABLED: 'true' };
  mockFetch({ claude: claudeReply('C'), groq: groqReply('G') });
  await handle(req({ task: 'translate', text: 'a' }), deps());
  const me = rows.find((x) => x.engine === 'claude' && x.who !== '*')!;
  me.cost_usd = LIMITS.claudeUsdPerIpMonth - 0.01;
  const r = await (await handle(req({ task: 'translate', text: 'a' }), deps())).json();
  assert.equal(r.engine, 'groq');
  assert.match(r.notice, /Claude 사용량을 다 써서/);
  assert.equal((await (await handle(req(null), deps())).json()).claude, false);
  const other = await (await handle(req({ task: 'translate', text: 'a' }, '9.9.9.9'), deps())).json();
  assert.equal(other.engine, 'claude');
});

test('app-wide Claude cap stops everyone', async () => {
  env = { ANTHROPIC_API_KEY: 'k', GROQ_API_KEY: 'g', CLAUDE_ENABLED: 'true' };
  rows.push({ period: '2026-12', who: '*', engine: 'claude', requests: 99, cost_usd: LIMITS.claudeUsdAllMonth });
  mockFetch({ groq: groqReply('G') });
  assert.equal((await (await handle(req({ task: 'translate', text: 'a' }, '5.5.5.5'), deps())).json()).engine, 'groq');
});

test('Claude errors (e.g. no credit) fall back to Groq; refusals still count their cost', async () => {
  env = { ANTHROPIC_API_KEY: 'k', GROQ_API_KEY: 'g', CLAUDE_ENABLED: 'true' };
  mockFetch({ claude: 400, groq: groqReply('G') });
  const r = await (await handle(req({ task: 'translate', text: 'a' }), deps())).json();
  assert.equal(r.engine, 'groq');
  assert.match(r.notice, /무료 엔진/);
  assert.equal(usage('*', 'claude'), undefined);

  mockFetch({ claude: claudeReply('', 500, 10, 'refusal'), groq: groqReply('G') });
  assert.equal((await (await handle(req({ task: 'translate', text: 'a' }), deps())).json()).engine, 'groq');
  assert.ok(usage('*', 'claude')!.cost_usd > 0);
});

test('choosing Groq skips Claude; Groq per-IP daily cap answers 429 without retry', async () => {
  env = { ANTHROPIC_API_KEY: 'k', GROQ_API_KEY: 'g', CLAUDE_ENABLED: 'true' };
  mockFetch({ groq: groqReply('G') });
  const r = await (await handle(req({ task: 'translate', text: 'a', engine: 'groq' }), deps())).json();
  assert.equal(r.engine, 'groq');
  assert.ok(!sent.some((s) => s.url.includes('anthropic')));
  assert.equal(sent[0].body.model, 'openai/gpt-oss-120b');
  rows.find((x) => x.engine === 'groq' && x.period === '2026-12-11' && x.who !== '*')!.requests = LIMITS.groqPerIpDay;
  const capped = await handle(req({ task: 'translate', text: 'a', engine: 'groq' }), deps());
  assert.equal(capped.status, 429);
  const body = await capped.json();
  assert.match(body.error, /오늘/);
  assert.equal(body.retryAfter, undefined);
});

test('if usage cannot be read, no paid call is made', async () => {
  env = { ANTHROPIC_API_KEY: 'k', GROQ_API_KEY: 'g', CLAUDE_ENABLED: 'true' };
  mockFetch({ claude: claudeReply('C'), groq: groqReply('G') });
  const broken = { ...deps(), store: { ...store, read: async () => { throw new Error('db down'); } } };
  assert.equal((await (await handle(req({ task: 'translate', text: 'a' }), broken)).json()).engine, 'groq');
  assert.ok(!sent.some((s) => s.url.includes('anthropic')));
});

test('IP is stored only as a hash; CORS preflight works', async () => {
  env = { GROQ_API_KEY: 'g' };
  mockFetch({ groq: groqReply('G') });
  await handle(req({ task: 'translate', text: 'a' }), deps());
  assert.ok(rows.every((r) => !r.who.includes('1.2.3.4')));
  assert.ok(rows.some((r) => /^[0-9a-f]{16}$/.test(r.who)));
  const pre = await handle(new Request('http://x', { method: 'OPTIONS' }), deps());
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), '*');
});

test('a client-sent x-forwarded-for cannot dodge the per-IP count when cf-connecting-ip is present', async () => {
  env = { GROQ_API_KEY: 'g' };
  mockFetch({ groq: groqReply('G') });
  for (const fake of ['7.7.7.7', '8.8.8.8']) {
    await handle(new Request('http://x', { method: 'POST', headers: { 'cf-connecting-ip': '1.1.1.1', 'x-forwarded-for': fake }, body: JSON.stringify({ task: 'translate', text: 'a' }) }), deps());
  }
  const mine = rows.filter((r) => r.who !== '*' && r.period === '2026-12');
  assert.equal(mine.length, 1);
  assert.equal(mine[0].requests, 2);
});

const adminReq = (body: object, token?: string) =>
  new Request('http://x/wonseo-ai', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify({ task: 'admin', ...body }) });

test('saved settings set the caps and the translation model (Haiku: no fallback, its own price); other tasks stay on Opus', async () => {
  env = { ANTHROPIC_API_KEY: 'k', GROQ_API_KEY: 'g', CLAUDE_ENABLED: 'true' };
  saved = { ...LIMITS, translateModel: 'claude-haiku-5-5' };
  mockFetch({ claude: claudeReply('번역', 1000, 2000) });
  await handle(req({ task: 'translate', text: 'Cells.' }), deps());
  assert.equal(sent[0].body.model, 'claude-haiku-5-5');
  assert.equal(sent[0].body.fallbacks, undefined);
  assert.doesNotMatch(sent[0].headers.get('anthropic-beta') ?? '', /fallback/);
  assert.ok(Math.abs(usage('*', 'claude')!.cost_usd - (1000 * 0.1 + 2000 * 0.5) / 1e6) < 1e-12);
  await handle(req({ task: 'summarize', text: 'Cells.' }), deps());
  assert.equal(sent[1].body.model, 'claude-opus-5-5');
  await handle(req({ task: 'word', text: 'loom', context: 'Losses loom larger than gains.' }), deps());
  assert.equal(sent[2].body.model, 'claude-haiku-5-5', 'a word meaning is a light task');
  await handle(req({ task: 'compare', question: '방법\n한계', text: '[p.1] x' }), deps());
  assert.equal(sent[3].body.model, 'claude-haiku-5-5', 'a comparison row is a light task');
  const st = await (await handle(req(null), deps())).json();
  assert.equal(st.translateModel, 'claude-haiku-5-5');
  assert.deepEqual(st.translatePrice, { input: 0.1, output: 0.5 });

  saved = { ...LIMITS, claudeUsdPerIpMonth: 0 };
  mockFetch({ claude: claudeReply('C'), groq: groqReply('G') });
  assert.equal((await (await handle(req({ task: 'translate', text: 'a' }), deps())).json()).engine, 'groq');
});

test('a broken settings row cannot lift the caps', async () => {
  saved = { claudeUsdPerIpMonth: 1e9, claudeUsdAllMonth: 'lots', groqPerIpDay: -1, translateModel: 'gpt-x' };
  const st = await (await handle(req(null), deps())).json();
  assert.deepEqual({ ...st.limits, translateModel: st.translateModel }, LIMITS);
});

test('expected-cost check: $0.10 left still translates a page (the old worst-case reserve of ~$0.13 refused it)', async () => {
  env = { ANTHROPIC_API_KEY: 'k', GROQ_API_KEY: 'g', CLAUDE_ENABLED: 'true' };
  rows.push({ period: '2026-12', who: '*', engine: 'claude', requests: 1, cost_usd: LIMITS.claudeUsdAllMonth - 0.1 });
  mockFetch({ claude: claudeReply('C'), groq: groqReply('G') });
  const r = await (await handle(req({ task: 'translate', text: 'x'.repeat(3500) }), deps())).json();
  assert.equal(r.engine, 'claude');
});

test('admin API: login required, only admins, bounded saves, usage overview', async () => {
  assert.equal((await handle(adminReq({ action: 'get' }), deps())).status, 401);
  assert.equal((await handle(adminReq({ action: 'get' }, 'bad'), deps())).status, 401);
  const denied = await handle(adminReq({ action: 'save', settings: { ...LIMITS, claudeUsdAllMonth: 50 } }, 'tok-user'), deps());
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).userId, 'u-user');
  assert.deepEqual(saved, {}, 'a non-admin cannot save');

  admins.add('u-admin');
  rows.push(
    { period: '2026-12', who: '*', engine: 'claude', requests: 3, cost_usd: 0.12 },
    { period: '2026-12', who: 'aaaa', engine: 'claude', requests: 2, cost_usd: 0.08 },
    { period: '2026-12', who: 'bbbb', engine: 'claude', requests: 1, cost_usd: 0.04 },
    { period: '2026-12', who: 'bbbb', engine: 'groq', requests: 5, cost_usd: 0 },
    { period: '2026-12-11', who: '*', engine: 'groq', requests: 4, cost_usd: 0 },
  );
  const got = await (await handle(adminReq({ action: 'get' }, 'tok-admin'), deps())).json();
  assert.equal(got.email, 'u-admin@x');
  assert.deepEqual(got.settings, LIMITS);
  assert.equal(got.usage.claudeUsd, 0.12);
  assert.equal(got.usage.groqToday, 4);
  assert.equal(got.usage.ips, 2);
  assert.deepEqual(got.usage.top.map((t: { who: string }) => t.who), ['aaaa', 'bbbb']);

  assert.equal((await handle(adminReq({ action: 'save', settings: { ...LIMITS, claudeUsdAllMonth: 1000 } }, 'tok-admin'), deps())).status, 400);
  assert.equal((await handle(adminReq({ action: 'save', settings: { ...LIMITS, translateModel: 'gpt' } }, 'tok-admin'), deps())).status, 400);
  const ok = await (await handle(adminReq({ action: 'save', settings: { ...LIMITS, claudeUsdPerIpMonth: 3.333, claudeUsdAllMonth: 20, translateModel: 'claude-sonnet-5-5' } }, 'tok-admin'), deps())).json();
  assert.equal(ok.settings.claudeUsdPerIpMonth, 3.33);
  assert.equal(ok.settings.translateModel, 'claude-sonnet-5-5');
  assert.equal((await (await handle(req(null), deps())).json()).limits.claudeUsdAllMonth, 20);
});

test('permanent admin link: works without login, a new link turns the old one off, unlink turns it off', async () => {
  admins.add('u-admin');
  const made = await (await handle(adminReq({ action: 'link' }, 'tok-admin'), deps())).json();
  assert.match(made.link, /^wa_[A-Za-z0-9_-]{43}$/);
  assert.ok(![...links.values()].includes(made.link), 'only a hash is stored');
  const byLink = (key: string, action = 'get') =>
    handle(new Request('http://x', { method: 'POST', headers: { authorization: `AdminKey ${key}` }, body: JSON.stringify({ task: 'admin', action }) }), deps());
  assert.equal((await byLink(made.link)).status, 200);
  assert.equal((await byLink('wa_guess')).status, 401);
  const second = await (await (await byLink(made.link, 'link')).json());
  assert.notEqual(second.link, made.link);
  assert.equal((await byLink(made.link)).status, 401, 'the old link stopped working');
  assert.equal((await byLink(second.link, 'unlink')).status, 200);
  assert.equal((await byLink(second.link)).status, 401);
});

test('platform cost: org spend this month and since the entered balance, summed over pages; no key = not configured', async () => {
  admins.add('u-admin');
  let got = await (await handle(adminReq({ action: 'get' }, 'tok-admin'), deps())).json();
  assert.deepEqual(got.platform, { configured: false });

  env = { ANTHROPIC_ADMIN_KEY: 'sk-ant-admin-test' };
  const calls: URL[] = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    calls.push(u);
    assert.equal(new Headers(init?.headers).get('x-api-key'), 'sk-ant-admin-test');
    assert.equal(new Headers(init?.headers).get('anthropic-beta'), 'analytics-usage-cost-2026-08-24');
    const second = u.searchParams.get('page') === 'p2';
    return new Response(JSON.stringify({
      data: [{ cost: { amount: second ? '250.000000' : '1000.000000', currency: 'USD' } }], // cents
      has_more: !second, next_page: second ? null : 'p2', data_refreshed_at: '2026-12-11T05:00:00Z',
    }), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;

  assert.equal((await handle(adminReq({ action: 'credit', usd: -1 }, 'tok-admin'), deps())).status, 400);
  got = await (await handle(adminReq({ action: 'credit', usd: 40 }, 'tok-admin'), deps())).json();
  assert.deepEqual(got.credit, { usd: 40, at: NOW.toISOString() });
  // The balance was entered this hour, so the "since" range rounds to an empty hour: nothing spent yet.
  assert.equal(got.platform.monthUsd, 12.5);
  assert.equal(got.platform.remainingUsd, 40);
  assert.equal(calls[0].searchParams.get('starting_at'), '2026-12-01T00:00:00Z');
  assert.equal(calls[0].searchParams.get('ending_at'), '2026-12-11T09:00:00Z');

  credit = { usd: 40, at: '2026-12-10T09:30:00Z' };
  got = await (await handle(adminReq({ action: 'get' }, 'tok-admin'), deps())).json();
  assert.equal(got.platform.spentSinceCredit, 12.5);
  assert.equal(got.platform.remainingUsd, 27.5);
  assert.equal(got.platform.refreshedAt, '2026-12-11T05:00:00Z');

  globalThis.fetch = (async () => new Response('{}', { status: 401 })) as typeof fetch;
  got = await (await handle(adminReq({ action: 'get' }, 'tok-admin'), deps())).json();
  assert.match(got.platform.error, /Admin 키/);
});

test('translation: only the text inside <translation> reaches the page, on both engines', async () => {
  env = { ANTHROPIC_API_KEY: 'k', GROQ_API_KEY: 'g', CLAUDE_ENABLED: 'true' };
  mockFetch({ claude: claudeReply('<book> has 2 paragraphs.\n<translation>\n첫 문단.\n\n둘째 문단.\n</translation>'), groq: groqReply('Note: ok\n<translation>무료 해석.</translation>') });
  assert.equal((await (await handle(req({ task: 'translate', text: 'One.\n\nTwo.' }), deps())).json()).text, '첫 문단.\n\n둘째 문단.');
  assert.equal((await (await handle(req({ task: 'translate', text: 'Free.', engine: 'groq' }), deps())).json()).text, '무료 해석.');
  assert.equal(unwrap('태그 없이 온 해석.'), '태그 없이 온 해석.');
  assert.equal(unwrap('<translation>\n<translation> 물체의 관성은?\n\n1) A. Einstein</translation>'), '물체의 관성은?\n\n1) A. Einstein');
  assert.equal(unwrap('물체의 관성은?</translation>'), '물체의 관성은?');
  assert.equal(unwrap('<translation>잘린 해석\n\n(답이 길어 일부가 잘렸습니다)'), '잘린 해석\n\n(답이 길어 일부가 잘렸습니다)');
  // other tasks are not touched
  mockFetch({ claude: claudeReply('<translation>x</translation> 설명') });
  assert.equal((await (await handle(req({ task: 'explain', text: 'x' }), deps())).json()).text, '<translation>x</translation> 설명');
});

test('translation with stray Japanese or Chinese characters is retried once, and the cleaner reply kept', async () => {
  env = { ANTHROPIC_API_KEY: 'k', GROQ_API_KEY: 'g', CLAUDE_ENABLED: '"TRUE"' };
  saved = { translateModel: 'claude-haiku-5-5' };
  const replies = ['위계질서には 이유가 있다.', '위계질서에는 이유가 있다.'];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(url), body: JSON.parse(String(init?.body)), headers: new Headers(init?.headers) });
    return new Response(JSON.stringify(claudeReply(replies.shift()!, 1000, 1000)), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const r = await (await handle(req({ task: 'translate', text: 'Hierarchies exist for good reasons.' }), deps())).json();
  assert.equal(r.text, '위계질서에는 이유가 있다.');
  assert.equal(sent.length, 2);
  assert.ok(Math.abs(usage('*', 'claude')!.cost_usd - 2 * (1000 * 0.1 + 1000 * 0.5) / 1e6) < 1e-12, 'both calls are paid for');
  // Characters the book itself contains are fine: no retry.
  sent = []; replies.push('「漢字」는 한자다.');
  await handle(req({ task: 'translate', text: 'The word 「漢字」 means Chinese characters.' }), deps());
  assert.equal(sent.length, 1);
});
