// Browser-only OCR for scanned pages: Tesseract runs on this device, so the book is not uploaded anywhere.
// Its files are served from /ocr (copied from node_modules by scripts/copy-ocr.mjs before build/dev).
import { createWorker, PSM, type Page as OcrResult, type Worker } from 'tesseract.js';
import type { Pdf } from './pdf';
import { isKorean, ocrText } from './text';

const WIDTH = 2200; // px across the page: about 250-300 dpi for a textbook, enough for small print
// Measured: Korean+English reads English pages as well as English alone (99.6% of words); on Korean textbook pages Korean alone
// does better (91-92% vs 81-90%: the mix misreads some Hangul as Latin), though it turns English terms into digits.
// So every page is read with both, and a Korean page is read again with Korean alone.
async function makeWorker(langs = ['kor', 'eng']): Promise<Worker> {
  const base = `${location.origin}/ocr`;
  const worker = await createWorker(langs, 1, { workerPath: `${base}/worker.min.js`, corePath: base, langPath: base });
  await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO }); // find columns; the default reads the page as one block and mixes them
  return worker;
}

function rotated(src: HTMLCanvasElement, deg: number) {
  const c = document.createElement('canvas');
  [c.width, c.height] = deg % 180 ? [src.height, src.width] : [src.width, src.height];
  const ctx = c.getContext('2d')!;
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

/** Read a canvas; a page that has words but reads poorly (upright pages score ~90+, upside-down ~45) is tried turned around. */
async function read(worker: Worker, canvas: HTMLCanvasElement): Promise<{ data: OcrResult; height: number }> {
  let best = { data: (await worker.recognize(canvas, {}, { blocks: true })).data, height: canvas.height };
  if (best.data.confidence >= 60 || best.data.text.replace(/\s/g, '').length < 40) return best; // good, or a picture with (almost) no text
  for (const deg of [180, 90, 270]) {
    const c = rotated(canvas, deg);
    const data = (await worker.recognize(c, {}, { blocks: true })).data;
    if (data.confidence > best.data.confidence) best = { data, height: c.height };
    if (best.data.confidence >= 80) break;
  }
  return best;
}

/** Read pages in order (2 at a time on faster devices); onPage gets each page's paragraphs as soon as it is done. */
export async function ocrPages(pdf: Pdf, pages: number[], onPage: (n: number, text: string, nums: number[]) => Promise<void>, stopped: () => boolean) {
  const queue = [...pages];
  const lanes = Math.min(queue.length, (navigator.hardwareConcurrency ?? 2) >= 4 ? 2 : 1);
  await Promise.all(Array.from({ length: lanes }, async () => {
    const worker = await makeWorker();
    let korean: Worker | undefined; // made on the first Korean page
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;
    try {
      for (let n = queue.shift(); n !== undefined && !stopped(); n = queue.shift()) {
        const page = await pdf.getPage(n);
        const vp = page.getViewport({ scale: Math.min(4, WIDTH / page.getViewport({ scale: 1 }).width) });
        canvas.width = Math.ceil(vp.width);
        canvas.height = Math.ceil(vp.height);
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
        page.cleanup();
        let r = await read(worker, canvas);
        if (isKorean(r.data.text)) r = await read((korean ??= await makeWorker(['kor'])), canvas);
        const { text, nums } = ocrText(r.data.blocks ?? [], r.height);
        if (!stopped()) await onPage(n, text, nums);
      }
    } finally {
      await worker.terminate();
      await korean?.terminate();
    }
  }));
}

/** Text of a photo or screenshot (a quiz), line by line as printed. Kept Korean+English: quizzes mix both. */
export async function ocrImage(file: Blob): Promise<string> {
  const img = await createImageBitmap(file);
  const scale = Math.min(3, Math.max(1, 1600 / img.width)); // small screenshots read better enlarged
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  img.close();
  const worker = await makeWorker();
  try {
    return (await read(worker, canvas)).data.text.replace(/[ \t]+\n/g, '\n').trim();
  } finally {
    await worker.terminate();
  }
}
