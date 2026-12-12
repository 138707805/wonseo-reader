// Books live in this browser (IndexedDB): nothing is uploaded except the text sent for AI, and, only if sync is turned on,
// each book's text and study data encrypted on this device (lib/sync.ts). The PDF itself never leaves the device.

export type Hidden = { text: string; reason: string; rect: number[] }; // rect at scale 1, top-left origin; [] for 한글 files
// ocr: text was read from the page image (scanned page). nums: numbers in its header/footer, from which the printed
// page number is worked out (text.ts detectPageNumbers); missing on books added before that, which the reader then scans once.
export type Page = { text: string; hidden: Hidden[]; ocr?: boolean; nums?: number[] };
export type Book = {
  id: string; title: string; fileName: string; addedAt: number;
  pageCount: number; pages: Page[];
  kind?: 'pdf' | 'hwp'; // missing on books saved before 한글 support: PDF
  size?: number; // file bytes; missing on books saved before re-adding was checked
  textVersion?: number; // how its PDF text was read (pdf.ts TEXT_VERSION); an older book's text is read again once
};

type Store = 'books' | 'files' | 'cache';

let dbp: Promise<IDBDatabase> | undefined;
function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('wonseo-reader', 1);
    req.onupgradeneeded = () => {
      for (const s of ['books', 'files', 'cache']) req.result.createObjectStore(s);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

async function run<T>(store: Store, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const tx = (await db()).transaction(store, mode);
  const req = fn(tx.objectStore(store));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req.result as T);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const get = <T>(store: Store, key: string) => run<T | undefined>(store, 'readonly', (s) => s.get(key));
/** Books written since sync last looked (lib/sync.ts). In memory only, so the first sync after a page load checks every book. */
export const touched = new Set<string>();
export const put = (store: Store, key: string, value: unknown) => {
  if (store !== 'files') touched.add(key.split(':')[0]);
  return run(store, 'readwrite', (s) => s.put(value, key));
};
export const del = (store: Store, key: string | IDBKeyRange) => run(store, 'readwrite', (s) => s.delete(key));
export const all = <T>(store: Store) => run<T[]>(store, 'readonly', (s) => s.getAll());

export async function deleteBook(id: string) {
  await run('books', 'readwrite', (s) => s.delete(id));
  await run('files', 'readwrite', (s) => s.delete(id));
  const range = IDBKeyRange.bound(`${id}:`, `${id}:￿`);
  await run('cache', 'readwrite', (s) => s.delete(range));
}

/** Everything cached for one book (translations, glossary, notes, …) as [key, value] pairs. */
export async function cacheEntries(id: string): Promise<[string, unknown][]> {
  const range = IDBKeyRange.bound(`${id}:`, `${id}:￿`);
  const [keys, values] = await Promise.all([
    run<IDBValidKey[]>('cache', 'readonly', (s) => s.getAllKeys(range)),
    run<unknown[]>('cache', 'readonly', (s) => s.getAll(range)),
  ]);
  return keys.map((k, i) => [String(k), values[i]]);
}
export const keys = (store: Store) => run<IDBValidKey[]>(store, 'readonly', (s) => s.getAllKeys());
