// A comparison table across papers in the library: one AI call per paper on a few of its pages, cells cite their page.
import { pageKind, rankPages } from './text.ts';
import { csvCell } from './study.ts';

export const DEFAULT_FIELDS = ['연구 질문', '방법', '자료·대상', '주요 결과', '한계'];
const HINTS = ['abstract', 'method', 'methods', 'methodology', 'data', 'sample', 'participants', 'we find', 'results', 'findings', 'discussion',
  'limitation', 'limitations', 'conclusion', 'future research', '요약', '방법', '자료', '대상', '결과', '논의', '한계', '결론'];
const PAGE = 2600;

/** The pages sent for one paper: its first two body pages (abstract, question) and those that talk most about method, results and
 *  limits, in page order and tagged [p.N]. Contents, index, copyright and reference pages are left out. */
export function excerpt(texts: string[], budget = 16000): string {
  const body = texts.map((t, i) => ({ t, i })).filter(({ t }) => t.trim().length > 40 && !pageKind(t));
  const order = [...new Set([...body.slice(0, 2).map((x) => x.i), ...rankPages(body.map((x) => x.t), HINTS, 10).map((k) => body[k].i)])];
  const out: number[] = [];
  let size = 0;
  for (const i of order) {
    const n = Math.min(texts[i].length, PAGE);
    if (size + n > budget) break;
    out.push(i);
    size += n;
  }
  return out.sort((a, b) => a - b).map((i) => `[p.${i + 1}]\n${texts[i].slice(0, PAGE)}`).join('\n\n');
}

/** "필드: 내용" lines from the AI → one cell per field ('—' when a field is missing). Tolerates list marks and **bold**. */
export function parseRow(text: string, fields: string[]): string[] {
  const lines = text.split('\n').map((l) => l.replace(/\*\*/g, '').replace(/^[\s>#*-]+/, '').trim());
  return fields.map((f) => {
    const l = lines.find((x) => x.startsWith(`${f}:`) || x.startsWith(`${f} :`));
    return l ? l.slice(l.indexOf(':') + 1).trim() || '—' : '—';
  });
}

/** [p.N] → the reader's page name, so an exported table says "3장 · 책 45쪽" like the screen. */
export const relabel = (s: string, label: (p: number) => string) => s.replace(/\[p\.\s?(\d+)\]/g, (_, n) => `[${label(Number(n))}]`);

export type Row = { title: string; cells: string[] };
export function tableMarkdown(fields: string[], rows: Row[]): string {
  const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
  return [`| 자료 | ${fields.map(esc).join(' | ')} |`, `|${' --- |'.repeat(fields.length + 1)}`, ...rows.map((r) => `| ${esc(r.title)} | ${r.cells.map(esc).join(' | ')} |`)].join('\n');
}
/** With a byte-order mark so Excel opens the Korean correctly. */
export const tableCsv = (fields: string[], rows: Row[]) => `﻿${[['자료', ...fields], ...rows.map((r) => [r.title, ...r.cells])].map((r) => r.map(csvCell).join(',')).join('\n')}`;
