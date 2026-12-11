export type AiTask = 'translate' | 'explain' | 'summarize' | 'keywords' | 'ask';
export type Engine = 'claude' | 'groq';

export const getEngine = (): Engine | '' => (localStorage.getItem('engine') as Engine) || '';
export const setEngine = (e: Engine) => localStorage.setItem('engine', e);

/** Call /api/ai with the chosen engine; asks for the app password once, waits out rate limits (up to 3 times). */
export async function ai(
  task: AiTask, input: { text?: string; question?: string; context?: string }, onWait?: (sec: number) => void,
): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch('/api/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-app-password': localStorage.getItem('appPassword') ?? '' },
      body: JSON.stringify({ task, engine: getEngine() || undefined, ...input }),
    });
    const data = await res.json().catch(() => ({ error: `서버 오류 (${res.status})` }));
    if (res.ok) return data.text;
    if (res.status === 401 && data.needPassword && attempt < 2) {
      const pw = prompt('접속 비밀번호를 입력하세요');
      if (pw === null) throw new Error('비밀번호가 필요합니다.');
      localStorage.setItem('appPassword', pw);
      continue;
    }
    if (res.status === 429 && attempt < 3 && data.retryAfter <= 60) {
      onWait?.(data.retryAfter);
      await new Promise((r) => setTimeout(r, data.retryAfter * 1000));
      continue;
    }
    throw new Error(data.error || `오류 (${res.status})`);
  }
}
