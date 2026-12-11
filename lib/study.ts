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
