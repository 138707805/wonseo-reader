// Browser-only PDF handling (pdf.js). Imported dynamically so the server never loads it.
import * as pdfjs from 'pdfjs-dist';
import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import type { Hidden, Page } from './db';
import { columnOrder, edgeKey, edgeRepeats, hiddenReason, inkContrast, pageNumberIn, stripZeroWidth, toParagraphs, type Line } from './text';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

const SCAN_SCALE = 1.5;

export const openPdf = (data: ArrayBuffer) => pdfjs.getDocument({ data: new Uint8Array(data) }).promise;
export type Pdf = Awaited<ReturnType<typeof openPdf>>;

/** Extract visible text per page and find text a reader cannot see (white, tiny, covered, off-page). */
export async function readPages(pdf: Pdf, onProgress: (done: number) => void): Promise<Page[]> {
  const raw: { lines: (Line & { edge: boolean })[]; hidden: Hidden[] }[] = [];
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const vp = page.getViewport({ scale: SCAN_SCALE });
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
    const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

    const items = (await page.getTextContent()).items.filter((i): i is TextItem => 'str' in i);
    const [, bottom, , top] = page.view;
    const lines: Line[] = [];
    const hidden: Hidden[] = [];
    let cur: Line | null = null;
    for (const it of items) {
      const [, , c, d, x, y] = it.transform;
      const fontH = Math.hypot(c, d);
      if (it.str.trim()) {
        const r = [...vp.convertToViewportPoint(x, y), ...vp.convertToViewportPoint(x + it.width, y + fontH)];
        const rect = [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])];
        // shortcut: text hidden under an image still has ink there, so it is missed; add an image-layer check if users report it.
        const reason = hiddenReason(rect, canvas.width, canvas.height, fontH * SCAN_SCALE, inkContrast(px, canvas.width, canvas.height, rect), it.str);
        if (reason) {
          hidden.push({ text: stripZeroWidth(it.str), reason, rect: rect.map((v) => v / SCAN_SCALE) });
          if (it.hasEOL && cur) { lines.push(cur); cur = null; }
          continue;
        }
      }
      const str = stripZeroWidth(it.str);
      // Same row but far to the right: a column gutter (or a page number set far right); columnOrder decides which.
      const gutter: boolean = !!cur && !!str.trim() && Math.abs(cur.y - y) <= fontH * 0.5 && x - cur.x1! > fontH * 2.5;
      if (cur && ((Math.abs(cur.y - y) > fontH * 0.5 && str.trim()) || gutter)) { lines.push(cur); cur = null; }
      if (!cur) cur = { text: '', y, h: fontH, x, x1: x, ...(gutter ? { split: true } : {}) };
      cur.text += str;
      if (str.trim()) { cur.x1 = Math.max(cur.x1!, x + it.width); cur.h = Math.max(cur.h, fontH); } // a leading superscript must not set the size
      if (it.hasEOL) { lines.push(cur); cur = null; }
    }
    if (cur) lines.push(cur);
    const margin = (top - bottom) * 0.08;
    raw.push({ lines: columnOrder(lines).map((l) => ({ ...l, edge: l.y > top - margin || l.y < bottom + margin })), hidden });
    page.cleanup();
    onProgress(n);
  }
  // Drop running headers/footers and page numbers so they do not interrupt the text sent for translation.
  const repeats = edgeRepeats(raw.map((r) => r.lines));
  return raw.map((r) => ({ text: toParagraphs(r.lines.filter((l) => !(l.edge && repeats.has(edgeKey(l.text))))), hidden: r.hidden, nums: edgeNumbers(r.lines) }));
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

/** Draw page n into the canvas at a CSS width; returns CSS px per PDF unit, or null if superseded. */
export async function renderPage(pdf: Pdf, n: number, canvas: HTMLCanvasElement, width: number) {
  const page = await pdf.getPage(n);
  running.get(canvas)?.cancel(); // one render per canvas at a time
  const scale = width / page.getViewport({ scale: 1 }).width;
  const vp = page.getViewport({ scale: scale * devicePixelRatio });
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  canvas.style.width = `${width}px`;
  const task = page.render({ canvas, viewport: vp });
  running.set(canvas, task);
  try {
    await task.promise;
    return scale;
  } catch (e) {
    if ((e as Error).name === 'RenderingCancelledException') return null;
    throw e;
  }
}
