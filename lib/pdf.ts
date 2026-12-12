// Browser-only PDF handling (pdf.js). Imported dynamically so the server never loads it.
import * as pdfjs from 'pdfjs-dist';
import type { PDFPageProxy, TextItem } from 'pdfjs-dist/types/src/display/api';
import type { PageViewport } from 'pdfjs-dist/types/src/display/page_viewport';
import type { Hidden, Page } from './db';
import { columnOrder, edgeKey, edgeRepeats, formulaBlocks, groupLines, joinFormulas, hiddenReason, inkContrast, pageNumberIn, stripZeroWidth, toParagraphs, type Bit, type Formula, type Line } from './text';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

const SCAN_SCALE = 1.5;

export const openPdf = (data: ArrayBuffer) => pdfjs.getDocument({ data: new Uint8Array(data) }).promise;
export type Pdf = Awaited<ReturnType<typeof openPdf>>;

/** How readPages builds a page's text; a book read by an older version is read again once (readPages with `known`). */
export const TEXT_VERSION = 2; // 2: scripts and small fractions in a line (E₀, ¹⁄₂), a display formula's pieces kept together

/**
 * Extract visible text per page and find text a reader cannot see (white, tiny, covered, off-page). known: the hidden
 * texts found before, per page: the text is read again without drawing the pages (fast) and those stay left out.
 */
export async function readPages(pdf: Pdf, onProgress: (done: number) => void, known?: Hidden[][]): Promise<Page[]> {
  const raw: { lines: (Line & { edge: boolean })[]; hidden: Hidden[] }[] = [];
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const vp = page.getViewport({ scale: SCAN_SCALE });
    let px: Uint8ClampedArray | undefined;
    if (!known) {
      canvas.width = Math.ceil(vp.width);
      canvas.height = Math.ceil(vp.height);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
      px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    }

    const items = (await page.getTextContent()).items.filter((i): i is TextItem => 'str' in i);
    const [, bottom, , top] = page.view;
    const hidden: Hidden[] = known?.[n - 1] ?? [];
    const lines = groupLines(items.map((it) => {
      const bit = toBit(it);
      if (!px) return { ...bit, skip: !!it.str.trim() && hidden.some((h) => h.text === stripZeroWidth(it.str)) };
      if (it.str.trim()) {
        const r = [...vp.convertToViewportPoint(bit.x, bit.y), ...vp.convertToViewportPoint(bit.x + bit.w, bit.y + bit.h)];
        const rect = [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])];
        // shortcut: text hidden under an image still has ink there, so it is missed; add an image-layer check if users report it.
        const reason = hiddenReason(rect, canvas.width, canvas.height, bit.h * SCAN_SCALE, inkContrast(px, canvas.width, canvas.height, rect), it.str);
        if (reason) {
          hidden.push({ text: stripZeroWidth(it.str), reason, rect: rect.map((v) => v / SCAN_SCALE) });
          return { ...bit, skip: true };
        }
      }
      return bit;
    }));
    const margin = (top - bottom) * 0.08;
    raw.push({ lines: joinFormulas(columnOrder(lines)).map((l) => ({ ...l, edge: l.y > top - margin || l.y < bottom + margin })), hidden });
    page.cleanup();
    onProgress(n);
  }
  // Drop running headers/footers and page numbers so they do not interrupt the text sent for translation.
  const repeats = edgeRepeats(raw.map((r) => r.lines));
  return raw.map((r) => ({ text: toParagraphs(r.lines.filter((l) => !(l.edge && repeats.has(edgeKey(l.text))))), hidden: r.hidden, nums: edgeNumbers(r.lines) }));
}

function toBit(it: TextItem): Bit {
  const [, , c, d, x, y] = it.transform;
  return { str: it.str, x, y, w: it.width, h: Math.hypot(c, d), eol: it.hasEOL };
}

/**
 * The page's display formulas, read again from its text layer (fast: nothing is drawn), with their boxes at scale 1
 * (top-left origin) and the CSS px per PDF unit that shows them at the reader's text size. hidden: texts readPages left out.
 */
export async function scanFormulas(pdf: Pdf, n: number, hidden: string[]): Promise<{ scale: number; formulas: Formula[] }> {
  const page = await pdf.getPage(n);
  const vp = page.getViewport({ scale: 1 });
  const items = (await page.getTextContent()).items.filter((i): i is TextItem => 'str' in i);
  const lines = columnOrder(groupLines(items.map((it) => ({ ...toBit(it), skip: !!it.str.trim() && hidden.includes(stripZeroWidth(it.str)) }))));
  const hs = lines.filter((l) => l.text.trim()).map((l) => l.h).sort((a, b) => a - b);
  const body = hs[Math.floor(hs.length / 2)] || 10;
  const formulas = formulaBlocks(lines).map((f) => {
    const r = [...vp.convertToViewportPoint(f.rect[0], f.rect[1]), ...vp.convertToViewportPoint(f.rect[2], f.rect[3])];
    return { ...f, rect: [Math.max(0, Math.min(r[0], r[2])), Math.max(0, Math.min(r[1], r[3])), Math.min(vp.width, Math.max(r[0], r[2])), Math.min(vp.height, Math.max(r[1], r[3]))] };
  });
  page.cleanup();
  return { scale: Math.min(2.5, Math.max(1, 17 / body)), formulas };
}

/**
 * Draw a formula's box of page n (scale-1 units, top-left origin) into the canvas at `scale` CSS px per unit. Only the box
 * is drawn (the viewport is shifted onto it), so a phone holds a few hundred kilobytes, not a whole page at 5x.
 */
export async function drawFormula(pdf: Pdf, n: number, rect: number[], scale: number, canvas: HTMLCanvasElement) {
  const [x0, y0, x1, y1] = rect, w = x1 - x0, h = y1 - y0;
  const s = Math.min(scale * devicePixelRatio, Math.sqrt(4e6 / (w * h))); // at most ~4M pixels even for a huge block
  const page = await pdf.getPage(n);
  canvas.width = Math.max(1, Math.round(w * s));
  canvas.height = Math.max(1, Math.round(h * s));
  canvas.style.width = `${w * scale}px`;
  await paint(page, canvas, page.getViewport({ scale: s, offsetX: -x0 * s, offsetY: -y0 * s }));
}

const edgeNumbers = (lines: { text: string; edge: boolean }[]) => lines.filter((l) => l.edge).map((l) => pageNumberIn(l.text)).filter((n) => n !== null);

/** Header/footer number candidates of every page from the text layer alone (fast: nothing is drawn). For books added before page numbers. */
export async function scanNumbers(pdf: Pdf): Promise<number[][]> {
  const out: number[][] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const [, bottom, , top] = page.view;
    const margin = (top - bottom) * 0.08;
    const rows = new Map<number, string>(); // text items on the same baseline make one line
    for (const it of (await page.getTextContent()).items) {
      if (!('str' in it) || !it.str.trim()) continue;
      const y = Math.round(it.transform[5]);
      if (y > top - margin || y < bottom + margin) rows.set(y, `${rows.get(y) ?? ''} ${it.str}`);
    }
    out.push(edgeNumbers([...rows.values()].map((text) => ({ text, edge: true }))));
    page.cleanup();
  }
  return out;
}

const running = new WeakMap<HTMLCanvasElement, { cancel(): void }>();

/** Render into a canvas, cancelling a render still running there (pdf.js allows one per canvas); false if superseded. */
async function paint(page: PDFPageProxy, canvas: HTMLCanvasElement, viewport: PageViewport): Promise<boolean> {
  running.get(canvas)?.cancel();
  const task = page.render({ canvas, viewport });
  running.set(canvas, task);
  try {
    await task.promise;
    return true;
  } catch (e) {
    if ((e as Error).name === 'RenderingCancelledException') return false;
    throw e;
  }
}

/**
 * The PDF's own table of contents (bookmarks) as chapter starts. A single top entry (often the paper's title) is
 * looked into for its parts. Empty when there is none; a broken entry is left out.
 */
export async function chapters(pdf: Pdf): Promise<{ page: number; title: string }[]> {
  let items = (await pdf.getOutline().catch(() => null)) ?? [];
  while (items.length === 1 && items[0].items?.length) items = items[0].items;
  const out: { page: number; title: string }[] = [];
  for (const it of items) {
    try {
      const dest = typeof it.dest === 'string' ? await pdf.getDestination(it.dest) : it.dest;
      const ref = dest?.[0];
      const i = typeof ref === 'number' ? ref : ref ? await pdf.getPageIndex(ref) : -1;
      if (i >= 0) out.push({ page: i + 1, title: it.title.trim() });
    } catch { /* an entry pointing nowhere */ }
  }
  return out;
}

/** Draw page n into the canvas sharp for a CSS width (CSS sizes it); returns the page size in PDF units, or null if superseded. */
export async function renderPage(pdf: Pdf, n: number, canvas: HTMLCanvasElement, width: number) {
  const page = await pdf.getPage(n);
  running.get(canvas)?.cancel(); // before resizing, which clears the canvas
  const { width: w, height: h } = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: (width / w) * devicePixelRatio });
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  return (await paint(page, canvas, vp)) ? { w, h } : null;
}
