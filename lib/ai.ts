export type AiTask = 'translate' | 'explain' | 'summarize' | 'keywords' | 'ask';

/** Call /api/ai, waiting out Groq free-tier rate limits (up to 3 times). */
export async function ai(
  task: AiTask, input: { text?: string; question?: string; context?: string }, onWait?: (sec: number) => void,
): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch('/api/ai', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ task, ...input }),
    });
    const data = await res.json().catch(() => ({ error: `서버 오류 (${res.status})` }));
    if (res.ok) return data.text;
    if (res.status === 429 && attempt < 3 && data.retryAfter <= 60) {
      onWait?.(data.retryAfter);
      await new Promise((r) => setTimeout(r, data.retryAfter * 1000));
      continue;
    }
    throw new Error(data.error || `오류 (${res.status})`);
  }
}
