export type AiTask = 'translate' | 'explain' | 'summarize' | 'keywords' | 'ask' | 'quiz' | 'glossary' | 'word' | 'compare';
export type Engine = 'claude' | 'groq';

/** The AI proxy (Supabase Edge function): keys and per-IP allowances live there. */
export const AI_URL = process.env.NEXT_PUBLIC_AI_URL || 'https://scsbabdqfvwhdocibuup.supabase.co/functions/v1/wonseo-ai';

export type Price = { input: number; output: number }; // USD per million tokens
export type Status = { claude: boolean; groq: boolean; claudeLeftUsd: number; groqLeft: number; translateModel?: string; translatePrice?: Price };

let status: Promise<Status> | null = null;
/** The proxy's status: engines, allowance left, the translation model's price. fresh=true after a call may have changed it. */
export function getStatus(fresh = false): Promise<Status> {
  if (fresh || !status) {
    status = fetch(AI_URL).then((r) => r.json()).catch(() => ({ claude: false, groq: false, claudeLeftUsd: 0, groqLeft: 0 }));
  }
  return status;
}

export const getEngine = (): Engine | '' => (localStorage.getItem('engine') as Engine) || '';
export const setEngine = (e: Engine) => localStorage.setItem('engine', e);

/** Call the AI with the chosen engine, waiting out short rate limits (up to 3 times). Notices go to the 'ai-notice' event. */
export async function ai(
  task: AiTask, input: { text?: string; question?: string; context?: string; glossary?: string }, onWait?: (sec: number) => void,
): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(AI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task, engine: getEngine() || undefined, ...input }),
    });
    const data = await res.json().catch(() => ({ error: `서버 오류 (${res.status})` }));
    if (res.ok) {
      dispatchEvent(new CustomEvent('ai-notice', { detail: data.notice ?? '' }));
      return data.text;
    }
    if (res.status === 429 && attempt < 3 && data.retryAfter <= 60) {
      onWait?.(data.retryAfter);
      await new Promise((r) => setTimeout(r, data.retryAfter * 1000));
      continue;
    }
    throw new Error(data.error || `오류 (${res.status})`);
  }
}
