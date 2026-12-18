// What a student keeps from a book: highlights with notes, and a vocabulary list reviewed as flashcards. Stored per book in
// the 'cache' store (`${id}:notes`, `${id}:vocab`), so deleting the book deletes them too.

export type Note = { at: number; page: number; text: string; note?: string }; // at: when made, also its id
export type Word = { at: number; page: number; word: string; meaning: string; sentence: string; box: number; due: number };

/** Days until a card comes back, by how many times in a row it was known (a simple Leitner schedule). */
export const BOX_DAYS = [0, 1, 3, 7, 14, 30];
const DAY = 86_400_000;

export const review = (w: Word, knew: boolean, now: number): Word => {
  const box = knew ? Math.min(w.box + 1, BOX_DAYS.length - 1) : 0;
  return { ...w, box, due: now + BOX_DAYS[box] * DAY };
};
export const dueWords = (ws: Word[], now: number) => ws.filter((w) => w.due <= now).sort((a, b) => a.due - b.due || a.at - b.at);

/** One word from a book's vocabulary, for the library-wide 오늘의 5개 복습. */
export type WordRef = { bookId: string; bookTitle: string; word: Word };

/**
 * Today's five: words whose review is due (oldest due first), then the soonest-due words to fill up to `limit`.
 * `due` is how many are due right now; `total` is the whole vocabulary over the books.
 */
export function dailyWords(refs: WordRef[], now: number, limit = 5): { items: WordRef[]; due: number; total: number } {
  const all = [...refs].sort(
    (a, b) =>
      a.word.due - b.word.due ||
      a.word.at - b.word.at ||
      a.word.word.localeCompare(b.word.word) ||
      a.bookId.localeCompare(b.bookId),
  );
  const due = all.filter((r) => r.word.due <= now);
  return { items: [...due, ...all.filter((r) => r.word.due > now)].slice(0, limit), due: due.length, total: all.length };
}

/** Reviewing a word before its due day: knowing it does not move the schedule forward (no cramming). */
export function reviewWord(w: Word, knew: boolean, now: number): Word {
  if (knew && w.due > now) return w;
  return review(w, knew, now);
}

/** Today's finished review, kept on this device (localStorage `wonseo-daily-5`). */
export type DailyDone = { day: string; reviewed: number; knew: number; at: string };
export const DAILY_KEY = 'wonseo-daily-5';

export const dayKey = (now: number) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const isDailyDone = (v: unknown): v is DailyDone => {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.day) &&
    typeof r.reviewed === 'number' && Number.isFinite(r.reviewed) &&
    typeof r.knew === 'number' && Number.isFinite(r.knew) &&
    typeof r.at === 'string'
  );
};

/** Stored results by day (YYYY-MM-DD). Broken entries are dropped. */
export function parseDailyDone(text: string | null): Record<string, DailyDone> {
  try {
    const v = JSON.parse(text ?? 'null');
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const out: Record<string, DailyDone> = {};
      for (const [day, r] of Object.entries(v)) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(day) && isDailyDone(r) && r.day === day) out[day] = r;
      }
      return out;
    }
  } catch {}
  return {};
}

export function loadDailyDone(now: number): DailyDone | null {
  try {
    return parseDailyDone(localStorage.getItem(DAILY_KEY))[dayKey(now)] ?? null;
  } catch {
    return null;
  }
}

/** Adds a finished review to today's record (calling it again the same day adds up) and keeps the latest 60 days. */
export function saveDailyDone(done: DailyDone): boolean {
  try {
    const store = parseDailyDone(localStorage.getItem(DAILY_KEY));
    const days = [...new Set([...Object.keys(store), done.day])].sort();
    const next: Record<string, DailyDone> = {};
    for (const d of days.slice(-60)) next[d] = d === done.day ? done : store[d];
    localStorage.setItem(DAILY_KEY, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}

/** The sentence of `text` that holds `part` (the selection), or the selection itself if it spans sentences. */
export function sentenceAround(text: string, part: string): string {
  const t = text.replace(/\s+/g, ' '), p = part.replace(/\s+/g, ' ').trim();
  const i = t.toLowerCase().indexOf(p.toLowerCase());
  if (i < 0) return p;
  const start = Math.max(t.lastIndexOf('. ', i), t.lastIndexOf('? ', i), t.lastIndexOf('! ', i)) + 1;
  const m = t.slice(i + p.length).match(/[.?!](?=\s|$)/);
  return t.slice(start, m ? i + p.length + m.index! + 1 : t.length).trim();
}

/** Highlights and notes as Markdown, by page; `label` gives the page name ("12장 · 책 5쪽"), `cite` the in-text citation. */
export function notesMarkdown(title: string, notes: Note[], label: (p: number) => string, cite: (n: Note) => string): string {
  const out = [`# ${title} — 형광펜·메모`, ''];
  for (const n of [...notes].sort((a, b) => a.page - b.page || a.at - b.at)) {
    out.push(`## ${label(n.page)}`, '', ...n.text.trim().split('\n').map((l) => `> ${l}`), '', `${cite(n)}`, '');
    if (n.note?.trim()) out.push(n.note.trim(), '');
  }
  return out.join('\n');
}

export const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
/** word,meaning,sentence rows: Anki and Quizlet both import this. */
export const vocabCsv = (ws: Word[]) => ws.map((w) => [w.word, w.meaning, w.sentence].map(csvCell).join(',')).join('\n');
