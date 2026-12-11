// 한글 문서(HWP 5.0 binary, HWPX) → pages of visible text plus text a reader cannot see.
// No DOM APIs, so it also runs under `node --test`.
import type { Hidden, Page } from './db.ts';
import { hasZeroWidth, stripZeroWidth } from './text.ts';

/** Colors are 0xRRGGBB. NONE = not set (inherit), UNKNOWN = an image or gradient we cannot judge. size is in 1/100 pt. */
type Run = { text: string; color: number; size: number; bg: number };
/** overlay: a floating picture/shape over or under the text sits in this paragraph, so colors on its page cannot be judged. */
type Para = { runs: Run[]; top: boolean; brk: boolean; note: boolean; bg: number; v: number[]; overlay?: boolean };
type Shape = { size: number; color: number; shade: number };

const NONE = -1;
const UNKNOWN = -2;
const WHITE = 0xffffff;
const PAGE_CHARS = 6000; // cut long stretches when a file has no stored layout

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const i32 = (b: Uint8Array, o: number) => u32(b, o) | 0;

export async function readHangul(data: ArrayBuffer): Promise<Page[]> {
  const b = new Uint8Array(data);
  if (b[0] === 0x50 && b[1] === 0x4b) return paginate(await hwpxParas(b));
  if (u32(b, 0) === 0xe011cfd0) return paginate(await hwpParas(b));
  throw new Error('한글(HWP·HWPX) 파일이 아닙니다.');
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const out = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(out).arrayBuffer());
}

/** Nearly the same color in every channel (red on blue differs in luminance little but is plainly visible). */
const near = (a: number, b: number) =>
  Math.max(Math.abs(((a >> 16) & 255) - ((b >> 16) & 255)), Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)), Math.abs((a & 255) - (b & 255))) < 40;

/** Same idea as the PDF check: invisible when it blends into its background, is too small, or uses zero-width characters. */
export function hiddenWhy(r: Run, overlay = false): string | null {
  if (r.size > 0 && r.size < 150) return '눈에 안 보일 만큼 작은 글자';
  // Background = character shade, else table-cell fill, else page fill, else white.
  // shortcut: text boxes, memos, image or gradient fills and pages with floating pictures are not judged, so white text there is missed.
  if (r.bg !== UNKNOWN && !overlay && near(r.color, r.bg === NONE ? WHITE : r.bg)) return '배경과 같은 색 글자';
  if (hasZeroWidth(r.text)) return '보이지 않는 특수문자 포함';
  return null;
}

/** Fill type bits: 1 solid, 2 image, 4 gradient. */
const fillOf = (type: number, solid: number) => (type & 6 ? UNKNOWN : type & 1 ? solid : NONE);
const runOf = (text: string, sh: Shape | undefined, bg: number): Run => ({
  text, color: sh && sh.color >= 0 ? sh.color : 0, size: sh?.size ?? 0, bg: sh && sh.shade !== NONE ? sh.shade : bg,
});
function pushRun(runs: Run[], run: Run) {
  const last = runs[runs.length - 1];
  if (last && last.color === run.color && last.size === run.size && last.bg === run.bg) last.text += run.text;
  else runs.push(run);
}

function paginate(paras: Para[]): Page[] {
  // 1) Split into pages. 한글 saves the last layout: a top-level line placed higher than the one before starts a new page.
  // shortcut: multi-column pages restart at each column's top, so each column becomes a page; check page height if users report it.
  const groups: Para[][] = [[]];
  let lastV = -1, len = 0;
  const cut = () => { if (groups[groups.length - 1].length) groups.push([]); len = 0; };
  for (const p of paras) {
    if (p.top && (p.brk || (p.v.length > 0 && p.v[0] < lastV) || len > PAGE_CHARS)) cut();
    if (p.top && p.v.length) lastV = p.v[p.v.length - 1];
    groups[groups.length - 1].push(p);
    len += p.runs.reduce((n, r) => n + r.text.length, 0);
    if (p.top && p.v.some((v, i) => i > 0 && v < p.v[i - 1])) { cut(); lastV = -1; } // this paragraph ran onto the next page
  }
  // 2) Sort each page's text into visible and hidden.
  const pages = groups.map((group): Page => {
    const overlay = group.some((p) => p.overlay);
    const text: string[] = [], hidden: Hidden[] = [];
    for (const p of group) {
      let vis = '', hid = '', why = '';
      const endHid = () => { if (hid.trim()) hidden.push({ text: hid.trim().replace(/\s+/g, ' '), reason: why, rect: [] }); hid = ''; };
      for (const r of p.runs) {
        const reason = p.note ? '숨은 설명(화면·인쇄에 안 나오는 글)' : r.text.trim() ? hiddenWhy(r, overlay) : null;
        if (reason) { if (reason !== why) endHid(); why = reason; hid += stripZeroWidth(r.text); }
        else { endHid(); vis += stripZeroWidth(r.text); }
      }
      endHid();
      vis = vis.replace(/\s+/g, ' ').trim();
      if (vis) text.push(vis);
    }
    return { text: text.join('\n\n'), hidden };
  }).filter((p) => p.text || p.hidden.length);
  return pages.length ? pages : [{ text: '', hidden: [] }];
}

// ---------- HWP 5.0: an OLE compound file of zlib record streams ----------

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const END = 0xfffffffa; // sector numbers at or above this end a chain

/** Minimal compound-file reader: returns a lookup from "Storage/Stream" path to bytes. */
export function readCfb(b: Uint8Array): (path: string) => Uint8Array | undefined {
  const size = 1 << u16(b, 30), miniSize = 1 << u16(b, 32), cutoff = u32(b, 56);
  const sec = (n: number) => b.subarray((n + 1) * size, (n + 2) * size);
  const fatSecs: number[] = [];
  for (let i = 0; i < 109; i++) fatSecs.push(u32(b, 76 + i * 4));
  for (let d = u32(b, 68), guard = 0; d < END && guard++ < 10_000; d = u32(sec(d), size - 4)) {
    for (let i = 0; i < size / 4 - 1; i++) fatSecs.push(u32(sec(d), i * 4));
  }
  const fat: number[] = [];
  for (const f of fatSecs.slice(0, u32(b, 44))) for (let i = 0; i < size; i += 4) fat.push(u32(sec(f), i));
  const chain = (start: number, table: number[]) => {
    const out: number[] = [];
    for (let n = start; n < END && out.length <= table.length; n = table[n]) out.push(n);
    return out;
  };
  const join = (start: number) => concat(chain(start, fat).map(sec));
  const toU32 = (x: Uint8Array) => Array.from({ length: x.length >> 2 }, (_, i) => u32(x, i * 4));

  const dir = join(u32(b, 48));
  const entries = Array.from({ length: dir.length >> 7 }, (_, k) => {
    const o = k * 128, nameLen = Math.max(0, u16(dir, o + 64) - 2);
    return {
      name: String.fromCharCode(...toU16(dir.subarray(o, o + nameLen))),
      type: dir[o + 66], left: u32(dir, o + 68), right: u32(dir, o + 72), child: u32(dir, o + 76),
      start: u32(dir, o + 116), size: u32(dir, o + 120),
    };
  });
  if (!entries.length) throw new Error('손상된 한글 파일입니다.');
  const mini = join(entries[0].start);
  const miniFat = toU32(join(u32(b, 60)));
  const paths = new Map<string, (typeof entries)[number]>();
  const seen = new Set<number>();
  const walk = (i: number, prefix: string) => {
    if (i >= entries.length || seen.has(i)) return;
    seen.add(i);
    const e = entries[i];
    walk(e.left, prefix); walk(e.right, prefix);
    paths.set(prefix + e.name, e);
    if (e.type === 1) walk(e.child, `${prefix}${e.name}/`);
  };
  walk(entries[0].child, '');
  return (path) => {
    const e = paths.get(path);
    if (!e || e.type !== 2) return undefined;
    if (e.size >= cutoff) return join(e.start).subarray(0, e.size);
    return concat(chain(e.start, miniFat).map((n) => mini.subarray(n * miniSize, (n + 1) * miniSize))).subarray(0, e.size);
  };
}

const toU16 = (x: Uint8Array) => Array.from({ length: x.length >> 1 }, (_, i) => u16(x, i * 2));

function* records(b: Uint8Array) {
  for (let o = 0; o + 4 <= b.length; ) {
    const h = u32(b, o);
    let size = h >>> 20;
    o += 4;
    if (size === 0xfff) { size = u32(b, o); o += 4; }
    yield { tag: h & 0x3ff, level: (h >>> 10) & 0x3ff, d: b.subarray(o, o + size) };
    o += size;
  }
}

/** COLORREF 0x00BBGGRR → 0xRRGGBB; a set high byte means "none". */
const rgb = (c: number) => (c >>> 24 ? NONE : ((c & 255) << 16) | (c & 0xff00) | ((c >>> 16) & 255));
const ctrlId = (d: Uint8Array) => String.fromCharCode(d[3], d[2], d[1], d[0]);

// Record tags (HWPTAG_BEGIN = 16)
const BORDER_FILL = 20, CHAR_SHAPE = 21, PARA_HEADER = 66, PARA_TEXT = 67, PARA_CHAR_SHAPE = 68, PARA_LINE_SEG = 69,
  CTRL_HEADER = 71, LIST_HEADER = 72, PAGE_BORDER_FILL = 75, SHAPE_COMPONENT = 76;
// Floating pictures can sit under or over text, so text colors on that page cannot be judged.
// (An opaque box in front of the text is left alone: judging what it covers needs the page geometry.)
const OVERLAY_SHAPES = new Set(['$pic', '$con', '$ole']);
// Control characters that are one code unit; the other codes below 32 take eight.
const ONE_UNIT = new Set([0, 10, 13, 24, 25, 26, 27, 28, 29, 30, 31]);

async function hwpParas(b: Uint8Array): Promise<Para[]> {
  const cfb = readCfb(b);
  const header = cfb('FileHeader');
  if (!header) throw new Error('손상된 한글 파일입니다.');
  const flags = u32(header, 36);
  if (flags & 2) throw new Error('암호가 걸린 한글 문서입니다. 한글에서 암호를 풀고 다시 저장해 넣어 주세요.');
  if (flags & 4) throw new Error('배포용(복사·인쇄 제한) 한글 문서는 열 수 없습니다.');
  const read = async (name: string) => { const s = cfb(name); return s && (flags & 1 ? inflate(s) : s); };

  const info = [...records((await read('DocInfo')) ?? new Uint8Array())];
  const fills = info.filter((r) => r.tag === BORDER_FILL).map((r) => fillOf(u32(r.d, 32), rgb(u32(r.d, 36))));
  const shapes: Shape[] = info.filter((r) => r.tag === CHAR_SHAPE).map((r) => {
    const shade = rgb(u32(r.d, 60));
    // 글자 배경 (border fill id at 68, files from 5.0.2.1 on) counts when no shade color is set.
    return { size: i32(r.d, 42), color: rgb(u32(r.d, 52)), shade: shade !== NONE || r.d.length < 70 ? shade : (fills[u16(r.d, 68) - 1] ?? NONE) };
  });

  const paras: Para[] = [];
  for (let s = 0; ; s++) {
    const sec = await read(`BodyText/Section${s}`);
    if (!sec) break;
    const recs = [...records(sec)];
    const pbf = recs.find((r) => r.tag === PAGE_BORDER_FILL);
    const pageBg = pbf ? (fills[u16(pbf.d, 12) - 1] ?? NONE) : NONE;
    const ctrlAt = new Map<number, string>(), listBg = new Map<number, number>();
    let front: { level: number; para?: Para } | undefined;
    let noteLevel = -1, cur: Para | undefined, top: Para | undefined, units: number[] = [], pos: [number, number][] = [], first = true;
    const finish = () => { if (cur) cur.runs = decode(units, pos, shapes, cur.bg); units = []; pos = []; };
    for (const r of recs) {
      if (noteLevel >= 0 && r.level <= noteLevel) noteLevel = -1;
      if (r.tag === CTRL_HEADER) {
        const id = ctrlId(r.d);
        ctrlAt.set(r.level, id);
        for (const k of listBg.keys()) if (k > r.level) listBg.delete(k);
        if (id === 'tcmt' && noteLevel < 0) noteLevel = r.level; // 숨은 설명
        const wrap = id === 'gso ' && !(u32(r.d, 4) & 1) ? (u32(r.d, 4) >>> 21) & 7 : 0; // 4 behind text, 5 in front of text
        if (wrap === 4 && top) top.overlay = true;
        front = wrap === 5 ? { level: r.level, para: top } : undefined;
      } else if (r.tag === SHAPE_COMPONENT && front && r.level === front.level + 1) {
        if (front.para && OVERLAY_SHAPES.has(ctrlId(r.d))) front.para.overlay = true;
        front = undefined;
      } else if (r.tag === LIST_HEADER) {
        const parent = ctrlAt.get(r.level - 1);
        const own = parent === 'gso ' ? UNKNOWN : parent === 'tbl ' && r.d.length >= 34 ? (fills[u16(r.d, 32) - 1] ?? NONE) : NONE;
        listBg.set(r.level, own !== NONE ? own : (listBg.get(r.level - 2) ?? pageBg));
      } else if (r.tag === PARA_HEADER) {
        finish();
        cur = { runs: [], top: r.level === 0, brk: r.level === 0 && first && s > 0, note: noteLevel >= 0, bg: listBg.get(r.level) ?? pageBg, v: [] };
        if (r.level === 0) { cur.brk ||= (r.d[11] & 0x05) !== 0; first = false; top = cur; } // 0x04 쪽 나누기, 0x01 구역 나누기
        paras.push(cur);
      } else if (r.tag === PARA_TEXT && cur) units = toU16(r.d);
      else if (r.tag === PARA_CHAR_SHAPE && cur) pos = Array.from({ length: r.d.length >> 3 }, (_, i) => [u32(r.d, i * 8), u32(r.d, i * 8 + 4)]);
      else if (r.tag === PARA_LINE_SEG && cur?.top) for (let o = 0; o + 36 <= r.d.length; o += 36) cur.v.push(i32(r.d, o + 4));
    }
    finish();
  }
  return paras;
}

function decode(units: number[], pos: [number, number][], shapes: Shape[], bg: number): Run[] {
  const runs: Run[] = [];
  let k = 0;
  for (let i = 0; i < units.length; ) {
    const c = units[i];
    while (k + 1 < pos.length && pos[k + 1][0] <= i) k++;
    let ch = '', w = 1;
    if (c >= 32) ch = String.fromCharCode(c);
    else if (c === 9) { ch = ' '; w = 8; } // tab
    else if (c === 10 || c === 30 || c === 31) ch = ' ';
    else if (c === 24) ch = '-';
    else if (!ONE_UNIT.has(c)) w = 8; // tables, pictures, fields… (their text, if any, comes in later records)
    i += w;
    if (!ch) continue;
    pushRun(runs, runOf(ch, shapes[pos[k]?.[1] ?? 0], bg));
  }
  return runs;
}

// ---------- HWPX: a zip of XML parts ----------

async function unzip(b: Uint8Array): Promise<Map<string, () => Promise<Uint8Array>>> {
  let eocd = -1;
  for (let o = b.length - 22; o >= Math.max(0, b.length - 66_000); o--) if (u32(b, o) === 0x06054b50) { eocd = o; break; }
  if (eocd < 0) throw new Error('손상된 HWPX 파일입니다.');
  const files = new Map<string, () => Promise<Uint8Array>>();
  for (let o = u32(b, eocd + 16), n = u16(b, eocd + 10); n-- > 0 && u32(b, o) === 0x02014b50; ) {
    const method = u16(b, o + 10), csize = u32(b, o + 20), nameLen = u16(b, o + 28);
    const local = u32(b, o + 42);
    const name = new TextDecoder().decode(b.subarray(o + 46, o + 46 + nameLen));
    const start = local + 30 + u16(b, local + 26) + u16(b, local + 28);
    const raw = b.subarray(start, start + csize);
    files.set(name, async () => (method === 8 ? inflate(raw) : raw));
    o += 46 + nameLen + u16(b, o + 30) + u16(b, o + 32);
  }
  return files;
}

const attr = (s: string, name: string) => s.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
const hex = (s: string | undefined) => (s && /^#[0-9a-f]{6}$/i.test(s) ? parseInt(s.slice(1), 16) : NONE);
const unescape = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (_, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
      : ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" } as Record<string, string>)[e.toLowerCase()]);

async function hwpxParas(b: Uint8Array): Promise<Para[]> {
  const files = await unzip(b);
  const text = async (name: string) => new TextDecoder().decode(await files.get(name)!());
  const manifest = files.has('META-INF/manifest.xml') ? await text('META-INF/manifest.xml') : '';
  if (/encryption-data/.test(manifest)) throw new Error('암호가 걸리거나 배포용인 HWPX 문서는 열 수 없습니다.');
  const header = files.has('Contents/header.xml') ? await text('Contents/header.xml') : '';
  const fills = new Map<string, number>();
  for (const [, a, body] of header.matchAll(/<(?:\w+:)?borderFill\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?borderFill>/g)) {
    fills.set(attr(a, 'id') ?? '', fillOf((/imgBrush/.test(body) ? 2 : 0) | (/gradation/.test(body) ? 4 : 0) | 1, hex(body.match(/\bfaceColor="([^"]*)"/)?.[1])));
  }
  const shapes = new Map<string, Shape>();
  for (const [, a] of header.matchAll(/<(?:\w+:)?charPr\b([^>]*)>/g)) {
    const shade = hex(attr(a, 'shadeColor'));
    shapes.set(attr(a, 'id') ?? '', {
      size: Number(attr(a, 'height') ?? 0), color: hex(attr(a, 'textColor')),
      shade: shade !== NONE ? shade : (fills.get(attr(a, 'borderFillIDRef') ?? '') ?? NONE),
    });
  }

  const sections = [...files.keys()].filter((n) => /^Contents\/section\d+\.xml$/i.test(n))
    .sort((x, y) => Number(x.match(/\d+/)![0]) - Number(y.match(/\d+/)![0]));
  if (!sections.length) throw new Error('HWPX 본문을 찾지 못했습니다.');
  const paras: Para[] = [];
  for (const [si, name] of sections.entries()) {
    const xml = await text(name);
    const pageBg = fills.get(attr(xml.match(/<(?:\w+:)?pageBorderFill\b[^>]*>/)?.[0] ?? '', 'borderFillIDRef') ?? '') ?? NONE;
    // Open elements; bg / p / shape / note are inherited from the nearest element that sets them.
    type El = { tag: string; bg?: number; p?: Para; shape?: string; note?: true };
    const stack: El[] = [];
    const inherit = <K extends keyof El>(k: K): El[K] | undefined => stack.findLast((e) => e[k] !== undefined)?.[k];
    let inT = 0, first = true;
    const add = (t: string) => {
      const p = inherit('p');
      if (p && inT && t) pushRun(p.runs, runOf(t, shapes.get(inherit('shape') ?? ''), p.bg));
    };
    for (const [, close, tag, a, self, chars] of xml.matchAll(/<(\/?)(?:\w+:)?(\w+)([^>]*?)(\/?)>|([^<]+)/g)) {
      if (chars !== undefined) { add(unescape(chars)); continue; }
      if (close) {
        const at = stack.findLastIndex((e) => e.tag === tag);
        if (at >= 0) { if (stack.slice(at).some((e) => e.tag === 't')) inT = 0; stack.length = at; }
        continue;
      }
      if (tag === 'tab' || tag === 'lineBreak' || tag === 'fwSpace' || tag === 'nbSpace') { add(' '); continue; }
      const el: El = { tag };
      const wrap = attr(a, 'textWrap');
      if (wrap === 'BEHIND_TEXT' || (wrap === 'IN_FRONT_OF_TEXT' && OVERLAY_SHAPES.has(`$${tag.slice(0, 3)}`))) {
        const p = stack.find((e) => e.p)?.p;
        if (p) p.overlay = true;
      }
      if (tag === 'p') {
        const top = !stack.some((e) => e.p);
        el.p = { runs: [], top, brk: top && ((first && si > 0) || attr(a, 'pageBreak') === '1'), note: !!inherit('note'), bg: inherit('bg') ?? pageBg, v: [] };
        if (top) first = false;
        paras.push(el.p);
      } else if (tag === 'run') el.shape = attr(a, 'charPrIDRef') ?? '';
      else if (tag === 't') { if (!self) inT++; }
      else if (tag === 'hiddenComment') el.note = true;
      else if (tag === 'tc') { const f = fills.get(attr(a, 'borderFillIDRef') ?? '') ?? NONE; if (f !== NONE) el.bg = f; }
      else if (tag === 'drawText' || (tag === 'fieldBegin' && attr(a, 'type') === 'MEMO')) el.bg = UNKNOWN; // text boxes, memo balloons
      else if (tag === 'lineseg' && stack.filter((e) => e.p).length === 1) inherit('p')!.v.push(Number(attr(a, 'vertpos') ?? 0));
      if (!self) stack.push(el);
    }
  }
  return paras;
}
