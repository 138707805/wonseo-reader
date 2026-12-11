import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readHangul, hiddenWhy } from './hwp.ts';

const load = (name: string) => {
  const b = readFileSync(new URL(`../tests/fixtures/${name}`, import.meta.url));
  return readHangul(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
};
const hiddenOf = (pages: Awaited<ReturnType<typeof readHangul>>) => pages.flatMap((p) => p.hidden.map((h) => `${h.text}|${h.reason}`));

test('HWP: white and tiny text hidden, white on a dark shade kept, table text read', async () => {
  const pages = await load('hidden.hwp');
  assert.deepEqual(hiddenOf(pages), ['ABC|배경과 같은 색 글자', 'DEF|눈에 안 보일 만큼 작은 글자']);
  const text = pages.map((p) => p.text).join('\n\n');
  assert.match(text, /GHI/);
  assert.match(text, /표/);
  assert.ok(!text.includes('ABC') && !text.includes('DEF'));
});

test('HWPX: white and tiny text hidden, white on a dark cell kept', async () => {
  const pages = await load('hidden.hwpx');
  assert.deepEqual(hiddenOf(pages), ['칠득이|배경과 같은 색 글자', '팔푼이|눈에 안 보일 만큼 작은 글자']);
  const text = pages.map((p) => p.text).join('\n\n');
  assert.match(text, /C반 기말고사/);
  assert.match(text, /육손이/);
});

test('HWP: 숨은 설명 (hidden comments) are reported, not read', async () => {
  const pages = await load('hidden-comment.hwp');
  assert.deepEqual(hiddenOf(pages), ['우리는 우리다.|숨은 설명(화면·인쇄에 안 나오는 글)', '그것은 그것이다.|숨은 설명(화면·인쇄에 안 나오는 글)']);
});

test('distribution (copy-protected) and non-Hangul files get a clear message', async () => {
  await assert.rejects(load('distribution.hwp'), /배포용/);
  await assert.rejects(readHangul(new TextEncoder().encode('hello').buffer as ArrayBuffer), /한글\(HWP·HWPX\) 파일이 아닙니다/);
});

test('hiddenWhy: colors judged by channel, unknown backgrounds and floating pictures skipped', () => {
  const run = (color: number, bg: number, size = 1000) => ({ text: 'x', color, size, bg });
  assert.equal(hiddenWhy(run(0xffffff, -1)), '배경과 같은 색 글자'); // white on (default) white
  assert.equal(hiddenWhy(run(0xf2f2f2, 0xffffff)), '배경과 같은 색 글자');
  assert.equal(hiddenWhy(run(0xff0000, 0x315f97)), null); // red on blue: similar luminance, plainly visible
  assert.equal(hiddenWhy(run(0xffffff, -2)), null); // image/gradient background
  assert.equal(hiddenWhy(run(0xffffff, -1), true), null); // page has a floating picture
  assert.equal(hiddenWhy(run(0, -1, 100)), '눈에 안 보일 만큼 작은 글자');
});
