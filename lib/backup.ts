// Moving study data to another device without an account: a backup file with each book's text and everything made from it
// (translations, glossary, citation data, notes, vocabulary, summaries) but never the PDF itself. Add the same PDF on the
// new device to get the page images back (app/page.tsx attaches it to the imported book).
import { all, cacheEntries, get, put, type Book } from './db.ts';

export type BackupBook = { book: Book; cache: [string, unknown][]; last?: number }; // cache keys without the "<id>:" prefix
export type Backup = { app: 'wonseo-reader'; version: 1; exportedAt: string; books: BackupBook[] };

export async function makeBackup(): Promise<string> {
  const books = await all<Book>('books');
  const out: BackupBook[] = [];
  for (const book of books) {
    const cache = (await cacheEntries(book.id)).map(([k, v]): [string, unknown] => [k.slice(book.id.length + 1), v]);
    out.push({ book, cache, last: Number(localStorage.getItem(`last:${book.id}`)) || undefined });
  }
  return JSON.stringify({ app: 'wonseo-reader', version: 1, exportedAt: new Date().toISOString(), books: out } satisfies Backup);
}

/** A backup file read back, checked enough that a wrong or damaged file is refused before anything is written. */
export function parseBackup(text: string): Backup {
  let d: Backup;
  try { d = JSON.parse(text); } catch { throw new Error('백업 파일이 아니거나 손상된 파일입니다.'); }
  const ok = d?.app === 'wonseo-reader' && d.version === 1 && Array.isArray(d.books) && d.books.every((x) =>
    typeof x?.book?.id === 'string' && typeof x.book.title === 'string' && typeof x.book.fileName === 'string' && Number.isInteger(x.book.pageCount)
    && Array.isArray(x.book.pages) && x.book.pages.length === x.book.pageCount && x.book.pages.every((p) => typeof p?.text === 'string' && Array.isArray(p.hidden))
    && Array.isArray(x.cache) && x.cache.every((e) => Array.isArray(e) && typeof e[0] === 'string'));
  if (!ok) throw new Error('원서 읽기 도우미의 백업 파일이 아닙니다.');
  return d;
}

/** The same book on both devices: same file name and page count, and the same size when both know it. */
export const sameBook = (a: Book, b: Book) => a.fileName === b.fileName && a.pageCount === b.pageCount && (a.size === undefined || b.size === undefined || a.size === b.size);

type Stamped = { at: number };
/** What to store for a key both devices may have: this device's value wins, except notes and words, which are combined. */
export function mergeValue(key: string, mine: unknown, theirs: unknown): unknown {
  if (mine === undefined) return theirs;
  if ((key === 'notes' || key === 'vocab') && Array.isArray(mine) && Array.isArray(theirs)) {
    const have = new Set((mine as Stamped[]).map((x) => x.at));
    const add = (theirs as Stamped[]).filter((x) => !have.has(x.at));
    return add.length ? [...mine, ...add] : undefined;
  }
  return undefined; // keep mine
}

export async function importBackup(text: string): Promise<{ added: number; merged: number }> {
  const data = parseBackup(text);
  const have = await all<Book>('books');
  let added = 0, merged = 0;
  for (const { book, cache, last } of data.books) {
    const mine = have.find((b) => sameBook(b, book));
    const id = mine?.id ?? (have.some((b) => b.id === book.id) ? crypto.randomUUID() : book.id);
    if (mine) merged++;
    else {
      const b = { ...book, id };
      await put('books', id, b);
      have.push(b);
      added++;
      if (last && !localStorage.getItem(`last:${id}`)) localStorage.setItem(`last:${id}`, String(last));
    }
    for (const [k, v] of cache) {
      const next = mergeValue(k, await get('cache', `${id}:${k}`), v);
      if (next !== undefined) await put('cache', `${id}:${k}`, next);
    }
  }
  return { added, merged };
}
