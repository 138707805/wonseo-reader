// Pure text helpers (no DOM) so they run under `node --test`.

/** One text line of a PDF page. y grows upward; x/x1 are where it starts and ends (PDF units). */
export type Line = { text: string; y: number; h: number; x?: number; x1?: number; split?: boolean; lo?: number; hi?: number }; // split: started at a column gutter; lo/hi: lowest baseline, highest top

// Soft hyphens (U+00AD) are kept until paragraphs are built: at a line end they mark a hyphenated word.
const ZERO_WIDTH = /[​-‍⁠﻿]/g;

export function hasZeroWidth(s: string): boolean {
  return /[​-‍⁠﻿]/.test(s);
}

export function stripZeroWidth(s: string): string {
  return s.replace(ZERO_WIDTH, '');
}

/** A text-layer item: baseline at (x, y), w wide, h high (PDF units); eol: a line break follows; skip: hidden text (only its line break counts). */
export type Bit = { str: string; x: number; y: number; w: number; h: number; eol: boolean; skip?: boolean };

// Small raised or lowered text as Unicode where it exists (E₀, v², ¹⁄₂), else ^(…) / _(…), so a formula in a sentence reads
// as one, not as "E0" or a fraction split over two lines. Math italic letters (𝑛, 𝑖) are looked up as plain letters.
const SUP: Record<string, string> = { ...Object.fromEntries([...'0123456789'].map((d, i) => [d, '⁰¹²³⁴⁵⁶⁷⁸⁹'[i]])), '+': '⁺', '−': '⁻', '-': '⁻', '–': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', n: 'ⁿ', i: 'ⁱ', '′': '′', '″': '″', '∗': '∗', '*': '*' };
const SUB: Record<string, string> = { ...Object.fromEntries([...'0123456789'].map((d, i) => [d, '₀₁₂₃₄₅₆₇₈₉'[i]])), '+': '₊', '−': '₋', '-': '₋', '–': '₋', '=': '₌', '(': '₍', ')': '₎',
  ...Object.fromEntries([...'aeoxhklmnpstijruv'].map((c, i) => [c, 'ₐₑₒₓₕₖₗₘₙₚₛₜᵢⱼᵣᵤᵥ'[i]])) };
for (const m of [SUP, SUB]) for (const v of Object.values(m)) m[v] = v; // already raised or lowered (a nested 𝑣²)
const plain = (c: string) => {
  const cp = c.codePointAt(0)!;
  return cp >= 0x1d434 && cp <= 0x1d467 ? String.fromCharCode(cp < 0x1d44e ? 65 + cp - 0x1d434 : 97 + cp - 0x1d44e) : cp === 0x210e ? 'h' : c;
};
function script(t: string, up: boolean): string {
  const m = up ? SUP : SUB, cs = [...t.replace(/\s+/g, '')], out = cs.map((c) => m[c] ?? m[plain(c)]);
  if (!out.every(Boolean) && !/[\p{L}\p{N}]/u.test(t)) return t; // a mark set small and high (®, †) reads as it is
  return out.every(Boolean) ? out.join('') : `${up ? '^' : '_'}${cs.length === 1 ? t : `(${t})`}`;
}
function fraction(num: string, den: string): string {
  if (/^\d+$/.test(num) && /^\d+$/.test(den)) return `${script(num, true)}⁄${script(den, false)}`;
  const wrap = (t: string) => (/[\s+−=·×/-]/.test(t) && !/^\(.*\)$/.test(t) ? `(${t})` : t);
  return `${wrap(num)}/${wrap(den)}`;
}

/** A piece of a line: k 0 text, 1 raised, -1 lowered, 2 a small fraction (s over d). */
type Part = { s: string; k: number; x: number; x1: number; y: number; h: number; d?: string };

function partsText(parts: Part[]): string {
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!p.k) { out += p.s; continue; }
    let t = p.k === 2 ? p.d! : p.s;
    while (p.k !== 2 && parts[i + 1]?.k === p.k) t += parts[++i].s;
    // A space inside a script is spacing, not a word break; one after it is (E₁ or H₁).
    out += (p.k === 2 ? fraction(p.s.trim(), t.trim()) : t.trim() ? script(t.trim(), p.k > 0) : '') + (/\s$/.test(t) ? ' ' : '');
  }
  return out;
}

/**
 * Text items in drawing order → lines. Shared by the import and the formula scan so both see the same line text.
 * A small item a little above or below the line is a superscript or subscript; a raised one with a lowered one under it
 * is a small fraction (½ in a sentence). pdf.js marks a line break before the lowered half of such a fraction, so a break
 * mark only ends the line when the next item sits elsewhere.
 */
export function groupLines(items: Bit[]): Line[] {
  type Cur = Line & { parts: Part[]; size: number; eol: boolean; frac: Part | null };
  const lines: Line[] = [];
  let cur: Cur | null = null;
  const close = () => {
    if (!cur) return;
    const { parts, size, eol, frac, ...line } = cur;
    lines.push({ ...line, text: partsText(parts) });
    cur = null;
  };
  for (const it of items) {
    if (it.skip) { if (it.eol) close(); continue; }
    const str = stripZeroWidth(it.str), { x, y, h } = it, ink = !!str.trim();
    if (!str) { if (it.eol && cur) cur.eol = true; continue; } // pdf.js's empty break mark: only its break counts
    if (cur && ink && cur.size) {
      const c: Cur = cur;
      // Same row but far to the right: a column gutter (or a page number set far right); columnOrder decides which.
      const gutter = Math.abs(c.y - y) <= h * 0.5 && x - c.x1! > h * 2.5;
      const moved = c.eol && !(x >= c.x1! - 2 * c.size && Math.abs(y - c.y) < 0.6 * c.size);
      const off = Math.abs(c.y - y) > (h <= 0.8 * c.size ? 0.7 * c.size : Math.max(h, c.h) * 0.5); // a small item may sit higher: the exponent of an exponent
      if (off || gutter || moved) { close(); if (gutter && !c.eol) cur = newLine(x, y, h, true); } // after a break mark: a line of its own, as before
    } else if (cur?.eol && !ink) { if (it.eol) cur.eol = true; continue; } // a space after a break mark: the break is the space
    cur ??= newLine(x, y, h, false);
    const c: Cur = cur;
    if (ink) {
      if (!c.size) Object.assign(c, { y, h, x, x1: x, lo: y, hi: y + h });
      if (!c.size || h > c.size * 1.1) { // the first item or a bigger one sets the line's size and baseline (a leading footnote mark must not)
        c.size = h; c.y = y;
        for (const p of c.parts) if (p.k !== 2) p.k = level(c, p.y, p.h);
      }
      c.x1 = Math.max(c.x1!, x + it.w); c.h = Math.max(c.h, h);
      c.lo = Math.min(c.lo!, y); c.hi = Math.max(c.hi!, y + h);
      c.eol = false;
    }
    // Raised or lowered only right after the text before it: small text set under a big word is not its subscript.
    const base = c.parts.findLast((p) => !p.k && p.s.trim()), k = base && x < base.x1 - 0.3 * c.size ? 0 : level(c, y, h), part: Part = { s: str, k, x, x1: x + it.w, y, h };
    const last = c.parts.findLast((p) => p.s.trim());
    if (ink && k && last?.k && h <= 0.8 * last.h && x >= last.x1 - h) { // a script on a script (v² in a small fraction): it goes on the text before it
      const dy = y - last.y, s = dy > 0.2 * last.h ? script(str.trim(), true) : dy < -0.08 * last.h ? script(str.trim(), false) : str.trim();
      if (last.k === 2) last.d = last.d!.trimEnd() + s; else last.s = last.s.trimEnd() + s;
      last.x1 = Math.max(last.x1, x + it.w);
    } else if (k === -1 && c.frac) { c.frac.d += str; c.frac.x1 = Math.max(c.frac.x1, x + it.w); }
    else {
      c.frac = null;
      let i = c.parts.length;
      while (i > 0 && c.parts[i - 1].k === 1) i--;
      const num = c.parts.slice(i);
      // Lowered under raised text and well below the line: the denominator of a small fraction, not a subscript (x²ᵢ).
      if (ink && k === -1 && num.some((p) => p.s.trim()) && x < Math.max(...num.map((p) => p.x1)) && x + it.w > Math.min(...num.map((p) => p.x)) && c.y - y > 0.3 * c.size) {
        c.frac = { s: num.map((p) => p.s).join(''), d: str, k: 2, x: Math.min(x, ...num.map((p) => p.x)), x1: Math.max(x + it.w, ...num.map((p) => p.x1)), y, h };
        c.parts.splice(i, num.length, c.frac);
      } else {
        const prev = c.parts[c.parts.length - 1];
        if (ink && k && prev && !prev.k && !prev.s.trim() && prev.x1 - prev.x < 0.3 * c.size) c.parts.pop(); // spacing before an exponent (𝑉 ²), not a word break
        c.parts.push(part);
      }
    }
    if (it.eol) c.eol = true;
  }
  close();
  return lines;

  function newLine(x: number, y: number, h: number, split: boolean): Cur {
    return { text: '', y, h, x, x1: x, lo: y, hi: y + h, ...(split ? { split: true } : {}), parts: [], size: 0, eol: false, frac: null };
  }
  function level(c: Cur, y: number, h: number) {
    return !c.size || h > 0.8 * c.size || h < 0.4 * c.size ? 0 : y - c.y > 0.2 * c.size ? 1 : y - c.y < -0.08 * c.size ? -1 : 0;
  }
}

const MATH_SIGN = /[=<>≤≥≈≠≡∝∼→←↔⇒⇔∑∏∫∮√∂∇∞±∓×÷⋅∈∉⊂⊆∪∩∀∃+−α-ωΑ-Ω]/;
const MATH_WORD = /^(sin|cos|tan|cot|sec|csc|sinh|cosh|tanh|log|exp|lim|max|min|sup|inf|det|mod|arg|dim|ker|const)$/i;

/** A display formula line: has a math sign and hardly any words (a prose line with a formula in it stays text). */
export function isMathLine(text: string): boolean {
  const t = text.replace(/\s+/g, '');
  if (t.length < 4 || !MATH_SIGN.test(t)) return false;
  const words = (text.match(/[A-Za-z]{3,}|[가-힣]{2,}|[\u3040-\u30ff\u4e00-\u9fff]{2,}/g) ?? []).filter((w) => !MATH_WORD.test(w)); // Korean words count too ("수요 증가 → 가격 상승" is prose)
  return words.length <= 1 && words.join('').length < t.length * 0.25;
}

export type Formula = { lines: string[]; rect: number[] }; // rect: [x0, y0, x1, y1] in PDF units (y up)

/**
 * Display formulas of a page: each formula line with the pieces set around it (a numerator, a brace part, an integral's
 * limits, a stray exponent) and its equation number, and the box to show from the page image. The PDF text of a formula
 * is often wrong (fractions flattened, symbols from fonts without a character map, e.g. a subscript 0 read as '#'), so the
 * reader shows that box instead. Pieces are grouped by where they sit on the page, not by reading order: the text layer
 * lists a formula's pieces in any order.
 */
export function formulaBlocks(lines: Line[]): Formula[] {
  return blocks(lines).map((ls) => ({ lines: ls.map((l) => l.text), rect: ls.map((l) => { const pad = l.h * 0.3; return [(l.x ?? 0) - pad, (l.lo ?? l.y) - pad, (l.x1 ?? 0) + pad, (l.hi ?? l.y + l.h) + pad]; }) // italic letters reach past their box
    .reduce((r, b) => [Math.min(r[0], b[0]), Math.min(r[1], b[1]), Math.max(r[2], b[2]), Math.max(r[3], b[3])]) }));
}

/**
 * Lines with each display formula's lines made one line where its first line was, so a formula's pieces are never cut
 * into paragraphs of their own and its text reads in one place.
 */
export function joinFormulas<T extends Line>(lines: T[]): T[] {
  const groups = blocks(lines), first = new Map(groups.map((g) => [g[0], g])), inside = new Set(groups.flat());
  return lines.flatMap((l) => {
    const g = first.get(l);
    if (!g) return inside.has(l) ? [] : [l];
    const m = g.find((x) => isMathLine(x.text)) ?? l;
    return [{ ...m, text: g.map((x) => x.text.trim()).join(' '), x: Math.min(...g.map((x) => x.x ?? 0)), x1: Math.max(...g.map((x) => x.x1 ?? 0)),
      lo: Math.min(...g.map((x) => x.lo ?? x.y)), hi: Math.max(...g.map((x) => x.hi ?? x.y + x.h)) }];
  });
}

/** Each display formula's lines, in reading order. */
function blocks<T extends Line>(lines: T[]): T[][] {
  const ls = lines.filter((l) => l.text.trim());
  const hs = ls.map((l) => l.h).sort((a, b) => a - b), body = hs[Math.floor(hs.length / 2)] ?? 10;
  // Glyph box: from the lowest descender to the highest ascender (a font's size is a little more than its letters).
  const box = (l: Line) => [l.x ?? 0, (l.lo ?? l.y) - 0.2 * l.h, l.x1 ?? 0, (l.hi ?? l.y + l.h) - 0.2 * l.h];
  const NUM = /^[.,;:]?\s*\(\s*[\w.′'-]{1,6}\s*\)$/; // an equation number "(3)", ".  (4)", "(2.1a)"
  // A piece: no word, short. One with letters ("n", "dx") only beside the formula, so the end of a sentence ("is 0.") stays text.
  const piece = (t: string) => !/[A-Za-z]{3,}|[가-힣]{2,}|[\u3040-\u30ff\u4e00-\u9fff]{2,}/.test(t) && t.replace(/\s+/g, '').length <= 8;
  type Group = { ids: number[]; b: number[]; num: boolean };
  const groups: Group[] = [], taken = new Set<number>();
  ls.forEach((l, i) => { if (isMathLine(l.text)) { groups.push({ ids: [i], b: box(l), num: NUM.test(l.text.trim()) }); taken.add(i); } });
  const gapY = (a: number[], b: number[]) => Math.max(a[1] - b[3], b[1] - a[3]); // < 0: they overlap
  const gapX = (a: number[], b: number[]) => Math.max(a[0] - b[2], b[0] - a[2]);
  const close = (a: number[], b: number[]) => gapY(a, b) <= 0.5 * body && gapX(a, b) <= 4 * body;
  const add = (g: Group, b: number[]) => { g.b = [Math.min(g.b[0], b[0]), Math.min(g.b[1], b[1]), Math.max(g.b[2], b[2]), Math.max(g.b[3], b[3])]; };
  for (let changed = true; changed;) {
    changed = false;
    for (let a = 0; a < groups.length; a++) for (let b = groups.length - 1; b > a; b--) {
      if (!close(groups[a].b, groups[b].b) || (groups[a].num && groups[b].num)) continue; // two numbered equations stay two
      const g = groups[a], h = groups.splice(b, 1)[0];
      g.ids.push(...h.ids); g.num ||= h.num; add(g, h.b); changed = true;
    }
    ls.forEach((l, i) => {
      if (taken.has(i)) return;
      const t = l.text.trim(), b = box(l), num = NUM.test(t);
      // An equation number goes with the formula on its row however far right it is set.
      const g = num ? groups.find((g) => gapY(g.b, b) < -0.3 * l.h) : piece(t) ? groups.find((g) => close(g.b, b)) : undefined;
      if (!g || (num && g.num)) return;
      g.ids.push(i); g.num ||= num; add(g, b); taken.add(i); changed = true;
    });
  }
  return groups.map((g) => g.ids.sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]).map((ids) => ids.map((i) => ls[i]));
}

type Span = { s: number; e: number; f: number };

/**
 * Where formulas sit in a paragraph: each formula line is found ignoring spaces, as offsets into p. A formula counts only
 * where one of its formula lines is, or where the paragraph is nothing but its lines: an equation number alone ("(3)") also
 * turns up in prose that cites it. shortcut: a one-line formula whose exact text also sits in an earlier sentence is found
 * there too; compare where each match is if users report it.
 */
function formulaSpans(p: string, formulas: { lines: string[] }[]): Span[] {
  const at: number[] = [];
  let flat = '';
  for (let i = 0; i < p.length; i++) if (!/\s/.test(p[i])) { at.push(i); flat += p[i]; }
  const spans: Span[] = [];
  const free = (s: number, e: number) => !spans.some((x) => s < x.e && x.s < e);
  // A whole formula in one place (its lines are kept together on import, and a translation gets them back together):
  // the longest first, so a formula that holds another's line keeps it.
  const whole = formulas.map((f, k) => ({ t: f.lines.join('').replace(/\s+/g, ''), k })).sort((a, b) => b.t.length - a.t.length);
  for (const { t, k } of whole) {
    const i = t.length >= 3 ? flat.indexOf(t) : -1;
    if (i >= 0 && free(at[i], at[i + t.length - 1] + 1)) spans.push({ s: at[i], e: at[i + t.length - 1] + 1, f: k });
  }
  formulas.forEach((f, k) => {
    if (spans.some((x) => x.f === k)) return;
    const ns = f.lines.map((l) => l.replace(/\s+/g, ''));
    // The paragraph is nothing but a run of this formula's lines: the rest of it, or a piece cut into a paragraph of its own.
    // shortcut: a paragraph that is only "1" also matches a numerator "1" of a formula on the same page; check where it sits if users report it
    if (flat && ns.some((_, a) => { let run = ''; for (let b = a; b < ns.length && run.length < flat.length; b++) if ((run += ns[b]) === flat) return true; return false; })) {
      if (free(at[0], at[at.length - 1] + 1)) spans.push({ s: at[0], e: at[at.length - 1] + 1, f: k });
      return;
    }
    const mine: Span[] = [];
    let from = 0, math = false;
    for (let j = 0; j < ns.length; j++) {
      if (ns[j].length < 3) continue; // a lone "2" would match anywhere: short pieces only go with a line next to them
      const line = f.lines[j];
      let i = flat.indexOf(ns[j], from), e = i + ns[j].length;
      if (i < 0) continue;
      for (let b = j - 1; b >= 0 && ns[b].length < 3 && i - ns[b].length >= from && flat.startsWith(ns[b], i - ns[b].length); b--) i -= ns[b].length;
      while (j + 1 < ns.length && ns[j + 1].length < 3 && flat.startsWith(ns[j + 1], e)) e += ns[++j].length;
      const span = { s: at[i], e: at[e - 1] + 1, f: k };
      if (!free(span.s, span.e) || mine.some((x) => span.s < x.e && x.s < span.e)) continue;
      mine.push(span);
      from = e;
      math ||= isMathLine(line);
    }
    if (math) spans.push(...mine);
  });
  return spans.sort((a, b) => a.s - b.s);
}

/**
 * Paragraphs split around formulas: a string is text, a number is the formula to show there. The first place a formula is
 * found shows it; later ones (the rest of it, cut into the next paragraph) are dropped. Each formula is shown once.
 * Unmatched lines (e.g. a translation that rewrote the formula) stay as text.
 */
export function withFormulas(paras: string[], formulas: { lines: string[] }[]): (string | number)[][] {
  const shown = new Set<number>();
  return paras.map((p) => {
    const out: (string | number)[] = [];
    let pos = 0;
    for (const { s, e, f } of formulaSpans(p, formulas)) {
      if (s > pos && p.slice(pos, s).trim()) out.push(p.slice(pos, s));
      if (!shown.has(f)) { out.push(f); shown.add(f); }
      pos = e;
    }
    if (pos < p.length && (p.slice(pos).trim() || !out.length)) out.push(p.slice(pos));
    return out;
  });
}

/**
 * A page's text for the AI with each formula replaced by a marker ⟦F1⟧ (the AI cannot garble a formula it never gets), and
 * restore() to put each formula's own text back into the translation, where withFormulas then shows the same picture as in
 * the original. Lines of one formula make one marker; a paragraph holding only the rest of a formula keeps a marker so the
 * paragraphs still pair up.
 */
export function protectFormulas(text: string, formulas: { lines: string[] }[]) {
  const sent = text.split('\n\n').map((p) => {
    let out = '', pos = 0, last = -1;
    for (const { s, e, f } of formulaSpans(p, formulas)) {
      const gap = p.slice(pos, s);
      out += f === last && !gap.trim() ? '' : `${gap}⟦F${f + 1}⟧`;
      pos = e;
      last = f;
    }
    return out + p.slice(pos);
  }).join('\n\n');
  return { text: sent, restore: (t: string) => t.replace(/⟦\s*F\s*(\d+)\s*⟧/g, (m, n) => formulas[Number(n) - 1]?.lines.join(' ') ?? m) };
}

/** A translation without stray <translation> tags (the AI's wrapper; older saved pages may still have one). */
export const untag = (t: string) => t.replace(/<\/?translation>/g, '').trim();

/** Lines in reading order → paragraphs joined by blank lines. */
export function toParagraphs(lines: Line[]): string {
  const ls = lines.filter((l) => l.text.trim());
  if (!ls.length) return '';
  const gaps = ls.slice(1).map((l, i) => ls[i].y - l.y).filter((g) => g > 0).sort((a, b) => a - b);
  const typical = gaps.length ? gaps[Math.floor((gaps.length - 1) / 2)] : 0;
  // Right edge of each line's column: where most same-size lines starting near it end (a wide title must not count).
  const right = ls.map((l) => {
    const ends = ls.filter((o) => Math.abs((o.x ?? 0) - (l.x ?? 0)) < 3 * l.h && Math.abs(o.h - l.h) < 0.2 * l.h).map((o) => o.x1 ?? 0).sort((a, b) => a - b);
    return ends[Math.floor((ends.length - 1) * 0.75)];
  });
  const paras: string[] = [];
  let cur = ls[0].text.trim();
  for (let i = 1; i < ls.length; i++) {
    const prev = ls[i - 1], l = ls[i];
    const gap = prev.y - l.y;
    const t = l.text.trim();
    const hasX = prev.x !== undefined && l.x !== undefined && prev.x1 !== undefined;
    const newPara =
      (gap < 0 && !(/[^.!?:"”)]$/.test(cur) && /^[a-z]/.test(t))) || // jumped up: next column, unless a sentence carries over
      (typical > 0 && gap > typical * 1.5) || // extra space between paragraphs
      Math.abs(l.h - prev.h) > prev.h * 0.2 || // heading, caption or footnote size
      (hasX && gap > 0 && l.x! - prev.x! > l.h * 0.8) || // first-line indent
      (hasX && prev.x1! < right[i - 1] - Math.max(2 * prev.h, 0.2 * (right[i - 1] - prev.x!))); // previous line stopped short
    if (newPara) {
      paras.push(cur);
      cur = t;
    } else if (/[A-Za-z][-‐­]$/.test(cur) && /^[a-z]/.test(t)) {
      cur = cur.slice(0, -1) + t; // re-join a hyphenated word
    } else {
      cur += ' ' + t;
    }
  }
  paras.push(cur);
  return paras.map((p) => p.replace(/­/g, '').replace(/\s+/g, ' ')).join('\n\n');
}

/**
 * Rough Claude cost of translating pages, from a measured page (3,674 chars: ~1,200 tokens in, ~1,840 out incl. thinking, $0.041).
 * Korean and empty pages are not translated, so they are not counted. price: the translation model's (from the proxy status), Opus by default.
 */
export function translateEstimate(texts: string[], price = { input: 4, output: 20 }) {
  const ts = texts.filter((t) => t.trim() && !isKorean(t));
  const chars = ts.reduce((n, t) => n + t.length, 0);
  const input = chars / 4 + 300 * ts.length, output = chars / 2;
  return { pages: ts.length, tokens: Math.round(input + output), claudeUsd: (input * price.input + output * price.output) / 1e6 };
}

export const fmtTokens = (n: number) => (n >= 10_000 ? `${(n / 10_000).toFixed(1).replace(/\.0$/, '')}만` : n.toLocaleString('ko-KR'));

export const fmtUsd = (usd: number) => (usd < 0.01 ? '$0.01 미만' : `$${usd.toFixed(2)}`);

export const edgeKey = (t: string) => t.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();

/** Running headers/footers and page numbers: keys of lines near the top or bottom edge that repeat across pages (digits ignored). */
export function edgeRepeats(pages: { text: string; edge: boolean }[][]): Set<string> {
  const count = new Map<string, number>();
  for (const page of pages) for (const k of new Set(page.filter((l) => l.edge).map((l) => edgeKey(l.text)))) count.set(k, (count.get(k) ?? 0) + 1);
  const out = new Set<string>();
  for (const [k, n] of count) if (/^(page )?(#|[ivxlc]+)$/.test(k) || (n >= 3 && n >= pages.length * 0.4)) out.add(k);
  return out;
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

type OcrLine = { text: string; confidence: number; bbox: { x0: number; y0: number; y1: number; x1: number }; rowAttributes: { rowHeight: number; descenders: number } };
/**
 * OCR blocks → paragraphs by the same layout rules as a PDF text layer (size, spacing, indent, short last line, column jump).
 * OCR's own block/paragraph breaks are not used: the browser build splits paragraphs at short lines where the Node build does not.
 */
export function ocrText(blocks: { paragraphs: { lines: OcrLine[] }[] }[], height = 0): { text: string; nums: number[] } {
  const all = blocks.flatMap((b) => b.paragraphs.flatMap((p) => p.lines)).filter((l) => l.text.trim() && l.confidence >= 30); // below 30: junk from pictures
  const edge = (l: OcrLine) => height > 0 && (l.bbox.y1 < height * 0.08 || l.bbox.y0 > height * 0.92);
  const nums = all.filter(edge).map((l) => pageNumberIn(l.text)).filter((n) => n !== null);
  const lines: Line[] = all
    .filter((l) => !(edge(l) && BARE_NUMBER.test(l.text.trim()))) // a page number alone on its line is not book text
    .map((l) => ({ text: l.text.trim(), y: -(l.bbox.y1 - l.rowAttributes.descenders), h: l.rowAttributes.rowHeight, x: l.bbox.x0, x1: l.bbox.x1 }));
  return { text: toParagraphs(lines), nums };
}

const BARE_NUMBER = /^(?:page\s*|p\.\s*)?[-–—(]?\s*(\d{1,4})\s*[-–—)]?\s*(?:쪽|페이지)?$/i;

/**
 * The page number printed in a header or footer line: the line itself ("12", "- 12 -", "Page 12", "12쪽"),
 * or a number at the start or end of a short running title ("12 | Chapter 1", "Thinking Like an Economist   13").
 */
export function pageNumberIn(line: string): number | null {
  const t = line.trim();
  if (t.length > 60) return null; // a sentence (a footnote), not a header
  const m = t.match(BARE_NUMBER) ?? t.match(/^(\d{1,4})\s*[|·•:]?\s+(?=.*[A-Za-z가-힣]).{2,}$/) ?? t.match(/^(?=.*[A-Za-z가-힣]).{2,}?\s[|·•:]?\s*(\d{1,4})$/);
  return m ? Number(m[1]) : null;
}

/** Printed page numbers per file page: one entry per PDF page, `step` 2 when one sheet holds two book pages (a scanned spread). */
export type Printed = { n: number; step: 1 | 2 } | null;

/**
 * Printed page numbers from each file page's header/footer number candidates. A candidate counts only when nearby pages
 * continue it (12, 13, 14 … or 12, 14, 16 for spreads), so chapter numbers, years and footnote marks drop out.
 * Pages without a number (chapter openers, figures) between two pages that agree are filled in.
 */
export function detectPageNumbers(cands: number[][]): Printed[] {
  const out: Printed[] = cands.map(() => null);
  const has = (j: number, v: number) => j >= 0 && j < cands.length && cands[j].includes(v);
  cands.forEach((cs, i) => {
    let best = 0;
    for (const c of [...cs].sort((a, b) => a - b)) {
      for (const step of cs.includes(c + 1) ? [2, 1] as const : [1, 2] as const) { // c and c+1 on one sheet: a spread
        let support = 0;
        for (let d = -3; d <= 3; d++) if (d && has(i + d, c + step * d)) support++;
        if (support > best) { best = support; out[i] = { n: c, step }; }
      }
    }
  });
  let last = -1;
  out.forEach((p, i) => {
    if (!p) return;
    const prev = last >= 0 ? out[last]! : null;
    if (prev && i - last > 1 && prev.step === p.step && p.n - prev.n === p.step * (i - last)) {
      for (let k = last + 1; k < i; k++) out[k] = { n: prev.n + p.step * (k - last), step: p.step };
    }
    last = i;
  });
  return out;
}

/** "5" or, for a spread, "12–13". */
export const printedLabel = (p: Printed) => (p ? (p.step === 2 ? `${p.n}–${p.n + 1}` : String(p.n)) : '');

/** The file page (1-based) that shows printed page `want`; `exact` false when it is estimated from the nearest numbered page. */
export function fileForPrinted(printed: Printed[], want: number): { page: number; exact: boolean } | null {
  const i = printed.findIndex((p) => p && want >= p.n && want < p.n + p.step);
  if (i >= 0) return { page: i + 1, exact: true };
  let near = -1;
  printed.forEach((p, k) => { if (p && (near < 0 || Math.abs(p.n - want) < Math.abs(printed[near]!.n - want))) near = k; });
  if (near < 0) return null;
  const p = printed[near]!;
  return { page: Math.min(printed.length, Math.max(1, near + 1 + Math.round((want - p.n) / p.step))), exact: false };
}

/**
 * Text layer that is not real text: fonts without a character map come out as symbols, private-use or replacement characters,
 * or stray Chinese characters. Letters, Hangul and digits are normally most of a page, even one full of formulas.
 */
export function brokenText(text: string): boolean {
  const chars = text.replace(/\s/g, '');
  if (chars.length < 30) return false;
  const good = (chars.match(/[A-Za-z0-9가-힣]/g) ?? []).length;
  const junk = (chars.match(/[\uE000-\uF8FF\uFFFD\u0000-\u001F]/g) ?? []).length;
  return good / chars.length < 0.5 || junk / chars.length > 0.1;
}

/** A PDF page to read by OCR: its text layer is (nearly) empty, as in a scan, or broken. */
export const needsOcr = (p: { text: string; ocr?: boolean }) => !p.ocr && (p.text.replace(/\s/g, '').length < 30 || brokenText(p.text));

/** Mostly Korean (more Hangul syllables than Latin letters): no need to translate. */
export function isKorean(s: string): boolean {
  return (s.match(/[가-힣]/g)?.length ?? 0) > (s.match(/[A-Za-z]/g)?.length ?? 0);
}

// Question and quiz wording that says nothing about the topic (it would pull in random pages).
const STOP = new Set(('the and are was were for with that this which what who whom whose when where why how does did not from into ' +
  'about according following true false statement statements best describes describe correct incorrect except author passage text ' +
  'chapter answer question choose select their there these those than then also can will would should most least all none both ' +
  '다음 중 것은 것을 옳은 옳지 않은 맞는 틀린 아닌 무엇 무엇인가 고르시오 설명 설명으로 내용 내용으로 본문 저자').split(' '));

/** Search words from a question: English words, and Korean words with a trailing particle also tried without it. */
export function questionWords(q: string): string[] {
  const words = (q.match(/[A-Za-z][A-Za-z-]{2,}|[가-힣]{2,}/g) ?? []).filter((w) => !STOP.has(w.toLowerCase()));
  return words.flatMap((w) => (/^[가-힣]{3,}$/.test(w) ? [w, w.slice(0, -1)] : [w]));
}

const CHOICE = /^\s*(?:[a-eA-E][.)]|\([a-eA-E1-9]\)|[①-⑨]|[ㄱ-ㅎ][.)])/;
const QNUM = /^\s*(?:Q\.?\s*|문제\s*)?(\d{1,3})\s*[.)번]/i;

/**
 * Pasted quiz → one string per question (its choices kept with it).
 * Blank lines separate questions when there are any (a block of only choices joins the question above);
 * otherwise a line numbered 1., 2., … in order starts the next question.
 */
export function splitQuiz(text: string): string[] {
  const blocks = text.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  if (blocks.length > 1) {
    const out: string[] = [];
    for (const b of blocks) {
      if (out.length && b.split('\n').every((l) => CHOICE.test(l))) out[out.length - 1] += '\n' + b;
      else out.push(b);
    }
    return out;
  }
  const out: string[] = [];
  let next = 0; // the number the next question must carry (0: not numbered yet)
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const n = Number(line.match(QNUM)?.[1] ?? NaN);
    if (out.length && n === next) { out.push(line.trim()); next++; continue; }
    if (!out.length) { out.push(line.trim()); next = Number.isNaN(n) ? -1 : n + 1; continue; }
    out[out.length - 1] += '\n' + line.trim();
  }
  return out;
}

/** The sentence of a page with the most search words in it (for a quick look before opening the page). */
export function bestSentence(text: string, words: string[]): string {
  const ws = words.map((w) => w.toLowerCase()).filter((w) => w.length > 1);
  let best = '', score = 0;
  for (const s of text.replace(/\s+/g, ' ').split(/(?<=[.!?。])\s+/)) {
    const l = s.toLowerCase();
    const sc = ws.reduce((n, w) => n + (l.includes(w) ? 1 : 0), 0);
    if (sc > score) { best = s; score = sc; }
  }
  return best.length > 300 ? best.slice(0, 300) + '…' : best;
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

/**
 * Cut a book into parts to summarize one by one while reading on: at its chapters (the PDF's table of contents) when it
 * has them, pages before the first chapter as a part of their own, and every part at most `max` pages.
 */
export function sections(pageCount: number, chapters: { page: number; title: string }[], max = 10): { from: number; to: number; title: string }[] {
  const starts: [number, string][] = [];
  for (const c of chapters.filter((c) => c.page >= 1 && c.page <= pageCount).sort((a, b) => a.page - b.page)) if (starts.at(-1)?.[0] !== c.page) starts.push([c.page, c.title]);
  if (starts[0]?.[0] !== 1) starts.unshift([1, '']);
  const out: { from: number; to: number; title: string }[] = [];
  starts.forEach(([from, title], i) => {
    const end = (starts[i + 1]?.[0] ?? pageCount + 1) - 1;
    for (let a = from; a <= end; a += max) out.push({ from: a, to: Math.min(end, a + max - 1), title });
  });
  return out;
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

/**
 * Some PDFs store two-column text row by row (left line, right line, ...); readPages then starts a new line at the gutter
 * (split). When enough of the page's text sits right of that gutter, read the left column top to bottom, then the right one.
 * Otherwise (a table row, a contents line with its page number far right) the pieces are joined back as before.
 */
export function columnOrder<T extends Line>(lines: T[]): T[] {
  const splits = lines.filter((l) => l.split);
  if (splits.length >= 3) {
    const xs = splits.map((l) => l.x ?? 0).sort((a, b) => a - b);
    const gutter = xs[Math.floor(xs.length / 2)];
    const right = lines.filter((l) => (l.x ?? 0) >= gutter - l.h);
    const chars = (ls: T[]) => ls.reduce((n, l) => n + l.text.trim().length, 0);
    if (chars(right) >= 0.3 * chars(lines)) {
      const top = (a: T, b: T) => b.y - a.y;
      return [...lines.filter((l) => !right.includes(l)).sort(top), ...right.sort(top)];
    }
  }
  const out: T[] = [];
  for (const l of lines) {
    const prev = out[out.length - 1];
    if (l.split && prev) out[out.length - 1] = { ...prev, text: `${prev.text} ${l.text}`, x1: l.x1 };
    else out.push(l);
  }
  return out;
}

/**
 * Pages a reader rarely needs translated: copyright, contents, index, reference list. Range translation skips them
 * (each can still be translated on its own). shortcut: text patterns only (English and Korean headings); a page that
 * mixes body text and references counts as body.
 */
export type PageKind = 'copyright' | 'contents' | 'index' | 'references' | null;
export const PAGE_KIND_LABEL: Record<Exclude<PageKind, null>, string> = { copyright: '판권', contents: '목차', index: '찾아보기', references: '참고문헌' };
export function pageKind(text: string): PageKind {
  const t = text.trim();
  if (t.length < 10) return null;
  const head = t.slice(0, 60);
  const count = (re: RegExp) => (t.match(re) ?? []).length;
  if (count(/all rights reserved|ISBN[\s:‐-]*[\dX‐-]{10,}|©|first published|catalogue record|printed (?:and bound )?in|저작권법|무단 ?전재/gi) >= 2) return 'copyright';
  if (/^(?:table of )?contents\b|^(?:목차|차례)(?:\s|$)/i.test(head)) return 'contents';
  if (/^index\b|^찾아보기(?:\s|$)/i.test(head)) return 'index';
  const words = t.split(/\s+/).length;
  if (words > 40 && count(/[A-Za-z][A-Za-z ’'-]*,\s*\d{1,4}(?:[–-]\d{1,4})?/g) >= 15 && count(/\b\d{1,4}\b/g) / words > 0.2) return 'index';
  const refs = count(/(?:^|\s)\[\d{1,3}\]\s+[A-Z]/g) + count(/\b[A-Z][A-Za-z’'-]+,\s(?:[A-Z]\.\s?){1,3}(?=[,&(]|\s(?:and|&)\s)/g);
  const refHead = /^(?:references|bibliography|works cited|참고\s?문헌)(?:\s|$)/i.test(head);
  if ((refHead && refs >= 3) || (refs >= 6 && refs >= t.length / 400)) return 'references';
  return null;
}

/** A glossary as the AI writes it and the reader edits it: one "English => 한국어" per line. */
export type Term = { en: string; ko: string };
export const parseGlossary = (s: string): Term[] =>
  s.split('\n').map((l) => l.match(/^\s*[-*\d.)\s]*(.+?)\s*=>\s*(.+?)\s*$/)).filter((m): m is RegExpMatchArray => !!m && m[1].length <= 80 && m[2].length <= 80)
    .map((m) => ({ en: m[1], ko: m[2] }));
/** The glossary lines whose English term occurs on this page (case-insensitive), for the translation prompt. */
export function glossaryFor(terms: Term[], text: string): string {
  const t = text.toLowerCase();
  return terms.filter((g) => t.includes(g.en.toLowerCase())).slice(0, 60).map((g) => `${g.en} => ${g.ko}`).join('\n');
}
/** Up to ~20,000 characters spread across the body pages, for building a glossary in one call. */
export function glossarySample(texts: string[]): string {
  const body = texts.filter((t) => t.length > 60 && !pageKind(t) && !isKorean(t));
  const step = Math.max(1, body.length / 20);
  const picks: string[] = [];
  for (let i = 0; i < body.length && picks.length < 20; i += step) picks.push(body[Math.floor(i)].slice(0, 1000));
  return picks.join('\n\n');
}

/** The end of the previous page and the start of the next one, so a sentence cut at a page edge can be translated whole. */
export function pageEdges(prev = '', next = ''): string {
  const tail = prev.trim().split(/\n{2,}/).pop()?.slice(-500) ?? '';
  const head = next.trim().split(/\n{2,}/)[0]?.slice(0, 300) ?? '';
  return [tail && `[end of the previous page] ${tail}`, head && `[start of the next page] ${head}`].filter(Boolean).join('\n');
}

const TAG = String.raw`(?:#\d+ )?p\.\s?\d+`;
const CITES = new RegExp(String.raw`(\*\*[^*]+\*\*|[\[【［]${TAG}(?:\s*[,;]\s*${TAG})*[\]】］])`, 'g');
export type RichPart = string | { bold: string } | { cites: { page: number; book?: number }[] };
/**
 * AI text cut into plain text, **bold** and page citations. Citations come as [p.12] or [#2 p.12] (as asked), but models also
 * write 【p.12】 or several in one bracket, [p.3, p.5]; all of them become citations.
 */
export function richParts(text: string): RichPart[] {
  // split with one capturing group: odd items are the matches, even items the text between them
  return text.split(CITES).flatMap((part, i): RichPart[] => {
    if (!part) return [];
    if (i % 2 === 0) return [part];
    if (!part.startsWith('**')) {
      return [{ cites: part.slice(1, -1).split(/\s*[,;]\s*/).map((t) => { const m = /^(?:#(\d+) )?p\.\s?(\d+)$/.exec(t)!; return { page: Number(m[2]), ...(m[1] ? { book: Number(m[1]) } : {}) }; }) }];
    }
    return [{ bold: part.slice(2, -2) }];
  });
}
