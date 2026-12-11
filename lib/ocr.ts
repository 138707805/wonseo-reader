// Browser-only OCR for scanned pages: Tesseract runs on this device, so the book is not uploaded anywhere.
// Its files are served from /ocr (copied from node_modules by scripts/copy-ocr.mjs before build/dev).
import { createWorker, PSM } from 'tesseract.js';
import type { Pdf } from './pdf';
import { ocrText } from './text';

const WIDTH = 2200; // px across the page: about 250-300 dpi for a textbook, enough for small print

/** Read pages in order (2 at a time on faster devices); onPage gets each page's paragraphs as soon as it is done. */
export async function ocrPages(pdf: Pdf, pages: number[], onPage: (n: number, text: string) => Promise<void>, stopped: () => boolean) {
  const base = `${location.origin}/ocr`;
  const queue = [...pages];
  const lanes = Math.min(queue.length, (navigator.hardwareConcurrency ?? 2) >= 4 ? 2 : 1);
  await Promise.all(Array.from({ length: lanes }, async () => {
    const worker = await createWorker('eng', 1, { workerPath: `${base}/worker.min.js`, corePath: base, langPath: base });
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO }); // find columns; the default reads the page as one block and mixes them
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
        const { data } = await worker.recognize(canvas, {}, { blocks: true });
        await onPage(n, ocrText(data.blocks ?? []));
      }
    } finally {
      await worker.terminate();
    }
  }));
}
