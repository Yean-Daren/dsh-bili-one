// ASR 转写缓存尾哨兵测试（node:test + tmpdir 真文件）
import { test } from 'node:test';
import assert from 'node:assert';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeAsrCache, SENTINEL } from '../lib/asr-cache.mjs';

const fs = await import('node:fs');

test('write→read 完整往返：正文+meta+哨兵齐全', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ac-'));
  const ac = makeAsrCache({ fs, dir, clock: () => 1700000000000 });
  ac.write('BV1PUWX69EDC', '第一句台词。第二句台词。', { source: 'asr-local' });
  const r = ac.read('BV1PUWX69EDC');
  assert.equal(r.hit, true);
  assert.equal(r.text, '第一句台词。第二句台词。');
  assert.equal(r.meta.source, 'asr-local');
  assert.ok(readFileSync(r.path, 'utf8').includes(SENTINEL));
});

test('半截产物（无哨兵）= miss，绝不当缓存命中', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ac2-'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'asr-BV1PUWX69EDC.txt'), '{"bvid":"BV1PUWX69EDC"}\n讲到一半就断了'); // 无哨兵
  const r = makeAsrCache({ fs, dir }).read('BV1PUWX69EDC');
  assert.equal(r.hit, false);
  assert.match(r.why, /半截/);
});

test('sweep 只挑半截，完整缓存不动', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ac3-'));
  const ac = makeAsrCache({ fs, dir });
  ac.write('BV1PUWX69EDC', '完整的');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'asr-BV1ZZZZZZZZ.txt'), 'half way'); // 半截
  const bad = ac.sweep();
  assert.equal(bad.length, 1);
  assert.match(bad[0], /BV1ZZZZZZZZ/);
  assert.equal(ac.read('BV1PUWX69EDC').hit, true); // 完整的还在
});

test('坏 bvid 字符清洗（含符号）不落非法文件名', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ac4-'));
  const ac = makeAsrCache({ fs, dir });
  const p = ac.pathFor('BV../evil');
  assert.ok(!p.includes('..'), '路径穿越被清洗');
});
