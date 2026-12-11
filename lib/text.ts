// Pure text helpers (no DOM) so they run under `node --test`.

export type Line = { text: string; y: number; h: number };

const ZERO_WIDTH = /[​-‍⁠﻿­]/g;

export function hasZeroWidth(s: string): boolean {
  return /[​-‍⁠﻿]/.test(s);
}

export function stripZeroWidth(s: string): string {
  return s.replace(ZERO_WIDTH, '');
}

/** Lines (top to bottom, PDF y grows upward) → paragraphs joined by blank lines. */
export function toParagraphs(lines: Line[]): string {
  const ls = lines.filter((l) => l.text.trim());
  if (!ls.length) return '';
  const gaps = ls.slice(1).map((l, i) => ls[i].y - l.y).filter((g) => g > 0).sort((a, b) => a - b);
  const typical = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 0;
  const paras: string[] = [];
  let cur = ls[0].text.trim();
  for (let i = 1; i < ls.length; i++) {
    const gap = ls[i - 1].y - ls[i].y;
    const t = ls[i].text.trim();
    // New paragraph on a clearly bigger gap, or when the line jumps up (new column).
    if (gap < 0 || (typical > 0 && gap > typical * 1.5)) {
      paras.push(cur);
      cur = t;
    } else if (/[A-Za-z]-$/.test(cur) && /^[a-z]/.test(t)) {
      cur = cur.slice(0, -1) + t; // re-join a hyphenated word
    } else {
      cur += ' ' + t;
    }
  }
  paras.push(cur);
  return paras.map((p) => p.replace(/\s+/g, ' ')).join('\n\n');
}

/** Spread of luminance inside a rect of RGBA pixels; near 0 means no visible ink. */
export function inkContrast(data: Uint8ClampedArray, width: number, height: number, rect: number[]): number {
  const x0 = Math.max(0, Math.floor(rect[0])), y0 = Math.max(0, Math.floor(rect[1]));
  const x1 = Math.min(width, Math.ceil(rect[2])), y1 = Math.min(height, Math.ceil(rect[3]));
  let min = 255, max = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (l < min) min = l;
      if (l > max) max = l;
    }
  }
  return max >= min ? max - min : 0;
}

/** Why a text item would be invisible to a reader, or null if it looks visible. */
export function hiddenReason(
  rect: number[], pageW: number, pageH: number, pxHeight: number, contrast: number, str: string,
): string | null {
  if (rect[2] <= 0 || rect[3] <= 0 || rect[0] >= pageW || rect[1] >= pageH) return '페이지 밖에 놓인 글자';
  if (pxHeight < 2) return '눈에 안 보일 만큼 작은 글자';
  if (contrast < 24) return '배경과 같은 색이거나 가려진 글자';
  if (hasZeroWidth(str)) return '보이지 않는 특수문자 포함';
  return null;
}

/** Mostly Korean (more Hangul syllables than Latin letters): no need to translate. */
export function isKorean(s: string): boolean {
  return (s.match(/[가-힣]/g)?.length ?? 0) > (s.match(/[A-Za-z]/g)?.length ?? 0);
}

/** Search words from a question: English words, and Korean words with a trailing particle also tried without it. */
export function questionWords(q: string): string[] {
  const words = q.match(/[A-Za-z][A-Za-z-]{2,}|[가-힣]{2,}/g) ?? [];
  return words.flatMap((w) => (/^[가-힣]{3,}$/.test(w) ? [w, w.slice(0, -1)] : [w]));
}

export type Hit = { page: number; snippet: string };

/** Case-insensitive substring search; page numbers are 1-based. */
export function searchPages(pages: string[], query: string, limit = 50): Hit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: Hit[] = [];
  pages.forEach((text, i) => {
    const lower = text.toLowerCase();
    let at = lower.indexOf(q);
    while (at >= 0 && hits.length < limit) {
      const s = Math.max(0, at - 60);
      hits.push({ page: i + 1, snippet: (s ? '…' : '') + text.slice(s, at + q.length + 60).replace(/\s+/g, ' ') + '…' });
      at = lower.indexOf(q, at + q.length);
    }
  });
  return hits;
}

/** Rank pages by keyword frequency weighted by rarity (simple tf-idf). Returns 0-based indices. */
export function rankPages(pages: string[], keywords: string[], top = 4): number[] {
  const kws = keywords.map((k) => k.trim().toLowerCase()).filter((k) => k.length > 1);
  const lower = pages.map((p) => p.toLowerCase());
  const count = (s: string, k: string) => s.split(k).length - 1;
  // BM25-style idf stays above 0, so a word on every page (or a one-page book) still counts.
  const idf = kws.map((k) => { const df = lower.filter((p) => p.includes(k)).length; return Math.log(1 + (pages.length - df + 0.5) / (df + 0.5)); });
  return lower
    .map((p, i) => ({ i, score: kws.reduce((sum, k, j) => sum + Math.log(1 + count(p, k)) * idf[j], 0) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, top)
    .map((r) => r.i);
}

/** Split page texts into chunks of at most `max` chars, each tagged with its page numbers. */
export function chunkPages(pages: { n: number; text: string }[], max: number): string[] {
  const chunks: string[] = [];
  let cur = '';
  for (const p of pages) {
    const part = `[p.${p.n}]\n${p.text.slice(0, max)}\n\n`;
    if (cur && cur.length + part.length > max) {
      chunks.push(cur);
      cur = '';
    }
    cur += part;
  }
  if (cur.trim()) chunks.push(cur);
  return chunks;
}
