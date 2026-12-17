// 帧缓存三键一致性 + 跨进程锁 测试（注入 fs=tmpdir 真文件/clock=fake）
import { test } from 'node:test';
import assert from 'node:assert';
import { mkdtempSync, writeFileSync, existsSync, utimesSync, readdirSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeFrameCache, frameKey, isLegacyFrameName } from '../lib/frame-cache.mjs';

const fs = await import('node:fs');
const dir = mkdtempSync(join(tmpdir(), 'fc-'));
let now = 1000000;
const clock = () => (now += 50, now); // 每次调用推进 50ms，模拟时间流逝（等锁循环靠它到 deadline）
const fc = makeFrameCache({ fs, cacheDir: dir, clock, lockWaitMs: 400, lockStaleMs: 1000, sleep: async () => {} });

test('frameKey: 三键齐才出键', () => {
  assert.match(frameKey({ bvid: 'BV1PUWX69EDC', cid: 1, at: 12.34 }), /^v2:BV1PUWX69EDC:1:12\.3$/);
  assert.equal(frameKey({ bvid: 'BV1PUWX69EDC', at: 1 }), null);           // 缺 cid
  assert.equal(frameKey({ bvid: 'BV1PUWX69EDC', cid: 1 }), null);          // 缺 at
  assert.equal(frameKey({ bvid: 'abc', cid: 1, at: 1 }), null);           // 坏 bvid
  assert.equal(frameKey({ bvid: 'BV1PUWX69EDC', cid: 1, at: NaN }), null); // 坏 at
});

test('frameKey: 0.1s 量化 — 12.34 与 12.31 同键，12.4 与 12.31 异键', () => {
  const a = frameKey({ bvid: 'BV1PUWX69EDC', cid: 1, at: 12.34 });
  const b = frameKey({ bvid: 'BV1PUWX69EDC', cid: 1, at: 12.31 });
  const c = frameKey({ bvid: 'BV1PUWX69EDC', cid: 1, at: 12.4 });
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('put/get 命中往返 + 换 cid/at 拿不到别的帧', () => {
  fc.put({ bvid: 'BV1PUWX69EDC', cid: 1, at: 5, data: Buffer.from('frame-p1-t5') });
  const hit = fc.get({ bvid: 'BV1PUWX69EDC', cid: 1, at: 5.04 }); // 量化同键
  assert.equal(hit.hit, true);
  assert.equal(fs.readFileSync(hit.path, 'utf8'), 'frame-p1-t5');
  assert.equal(fc.get({ bvid: 'BV1PUWX69EDC', cid: 2, at: 5 }).hit, false); // 换页码 miss
  assert.equal(fc.get({ bvid: 'BV1PUWX69EDC', cid: 1, at: 6 }).hit, false); // 换时间点 miss
});

test('legacy 旧键识别：裸名媒体文件=失效不复用', () => {
  writeFileSync(join(dir, 'BV1PUWX69EDC.png'), 'old');           // 旧形态：裸 bvid
  assert.equal(isLegacyFrameName('BV1PUWX69EDC.png'), true);
  assert.equal(fc.scanLegacy().length, 1);
  assert.equal(fc.get({ bvid: 'BV1PUWX69EDC', cid: 1, at: 5 }).legacy, false); // v2 键不受 legacy 干扰
});

test('锁：并发第二把降级不卡死', async () => {
  const r = await fc.withFrameLock('BV1PUWX69E11', async () => {
    const t0 = clock();
    const r2 = await fc.withFrameLock('BV1PUWX69E11', async () => 'should-not-run');
    assert.equal(r2.locked, false);
    assert.equal(r2.degraded, true);
    assert.ok(clock() - t0 >= 400, 'waited until deadline');
    return 'first';
  });
  assert.equal(r.locked, true);
  assert.equal(r.result, 'first');
});

test('锁：死锁残留（mtime 超时）可被抢占', async () => {
  const stalePath = join(dir, '.lock-BV1PUWX69E22');
  writeFileSync(stalePath, 'dead');
  const old = new Date(clock() - 5000); // mtime 早于 lockStaleMs
  utimesSync(stalePath, old, old);
  const r = await fc.withFrameLock('BV1PUWX69E22', async () => 'took-over');
  assert.equal(r.locked, true);
  assert.equal(r.result, 'took-over');
  assert.equal(existsSync(stalePath), false); // 释放后锁文件删掉
});

test('锁：释放后可再次获取', async () => {
  await fc.withFrameLock('BV1PUWX69E33', async () => 1);
  const r = await fc.withFrameLock('BV1PUWX69E33', async () => 2);
  assert.equal(r.result, 2);
});

test('锁：cacheDir 不存在也要能拿（openSync wx 不造目录，ENOENT 会炸）', async () => {
  const fresh = join(mkdtempSync(join(tmpdir(), 'fc-fresh-')), 'nested', 'frames');
  assert.equal(existsSync(fresh), false);
  const f2 = makeFrameCache({ fs, cacheDir: fresh, clock, lockWaitMs: 400, lockStaleMs: 1000, sleep: async () => {} });
  const r = await f2.withFrameLock('BV1PUWX69E44', async () => 'ok');
  assert.equal(r.locked, true);
  assert.equal(r.result, 'ok');
  assert.equal(existsSync(fresh), true);
  rmSync(join(fresh, '..'), { recursive: true, force: true });
});

test('接线：lib/ocr.mjs 单帧抽取真的走缓存+锁（不是只测库）', () => {
  const src = readFileSync(join(import.meta.dirname, '..', 'lib', 'ocr.mjs'), 'utf8');
  assert.match(src, /import \{ makeFrameCache \} from '\.\/frame-cache\.mjs'/, '没 import frame-cache');
  assert.match(src, /withFrameLock\(bvid/, '没套跨进程锁');
  assert.match(src, /fc\.get\(\{ bvid, cid: fp, at: sec \}\)/, '没按 bvid+指纹+at 查缓存');
  assert.match(src, /fc\.put\(\{ bvid, cid: fp, at: sec/, '没写缓存');
  // 两处单帧分支都必须走 frameAt，不能绕过缓存直抽
  const grabs = src.split('grabFrame(file, at, out)').length - 1;
  assert.equal(grabs, 2, `frameAt 内部应只有降级与写缓存两处直抽，实际 ${grabs} 处`);
  assert.ok(src.includes('frameAt({ bvid, file, at })'), '单帧分支没走 frameAt');
  // 多帧分支改走 framesAt：一次拿锁、锁内并发。不能 Promise.all 套 frameAt ——
  // frameAt 内部是跨进程文件锁，同一 bvid 的并发调用会 EEXIST 卡到超时降级，既没并发又丢缓存。
  assert.ok(src.includes('framesAt({ bvid, file, ts: plan })'), '多帧分支没走批量取帧（会退化成逐帧串行）');
  const from = src.indexOf('async function framesAt(');
  const to = src.indexOf('* 读画面里的字');
  const fnBody = from >= 0 && to > from ? src.slice(from, to) : '';
  assert.ok(fnBody.length > 200, 'framesAt 函数体没找到');
  assert.ok(fnBody.includes('withFrameLock(bvid'), 'framesAt 没拿锁');
  assert.ok(fnBody.includes('Promise.all('), 'framesAt 没并发');
  assert.ok(!/Promise\.all\(\s*(plan|timestamps)/.test(src), '不能 Promise.all 套 plan 逐帧调 frameAt —— 跨进程锁会把它串行化');
});

test('TTL：超期帧报 stale 当 miss（不悄悄复用旧画面）', () => {
  const dir2 = mkdtempSync(join(tmpdir(), 'fc-ttl-'));
  const base = Date.now();
  const c2 = makeFrameCache({ fs, cacheDir: dir2, ttlMs: 60_000, clock: () => base, sleep: async () => {} });
  const r = c2.put({ bvid: 'BV1PUWX69EDC', cid: 1, at: 5, data: Buffer.from('x') });
  const old = new Date(base - 120_000);
  utimesSync(r.path, old, old);
  const g = c2.get({ bvid: 'BV1PUWX69EDC', cid: 1, at: 5 });
  assert.equal(g.hit, false);
  assert.equal(g.stale, true);
  assert.equal(g.why, 'expired');
  // 未过期照常命中
  const r2 = c2.put({ bvid: 'BV1PUWX69EDC', cid: 1, at: 6, data: Buffer.from('y') });
  utimesSync(r2.path, new Date(base), new Date(base));
  assert.equal(c2.get({ bvid: 'BV1PUWX69EDC', cid: 1, at: 6 }).hit, true);
});

test('prune：删过期 v2 帧 + 死锁残留，留新鲜帧与未超时锁', () => {
  const dir3 = mkdtempSync(join(tmpdir(), 'fc-prune-'));
  const base = Date.now();
  const c3 = makeFrameCache({ fs, cacheDir: dir3, ttlMs: 60_000, lockStaleMs: 30_000, clock: () => base, sleep: async () => {} });
  const dead = c3.put({ bvid: 'BV1PUWX69EDC', cid: 1, at: 5, data: Buffer.from('x') });
  const live = c3.put({ bvid: 'BV1PUWX69EDC', cid: 1, at: 6, data: Buffer.from('y') });
  const old = new Date(base - 120_000);
  utimesSync(dead.path, old, old);
  utimesSync(live.path, new Date(base), new Date(base));
  const oldLock = join(dir3, '.lock-BV1OLD0000001');
  const newLock = join(dir3, '.lock-BV1NEW0000002');
  writeFileSync(oldLock, ''); utimesSync(oldLock, old, old);
  writeFileSync(newLock, ''); utimesSync(newLock, new Date(base), new Date(base));
  const legacy = join(dir3, 'BV1LEGACY1.png');
  writeFileSync(legacy, 'legacy'); utimesSync(legacy, old, old);
  const pr = c3.prune();
  assert.equal(pr.removed.length, 1);
  assert.ok(pr.removed[0].startsWith('v2_'));
  assert.equal(existsSync(dead.path), false);
  assert.equal(existsSync(live.path), true);
  assert.equal(existsSync(oldLock), false);
  assert.equal(existsSync(newLock), true);
  assert.equal(existsSync(legacy), true); // legacy 不归 prune 管
  assert.equal(pr.kept, 1);
  assert.deepEqual(pr.locksRemoved, ['.lock-BV1OLD0000001']);
});

test('接线：ocr.mjs 给帧缓存传 ttlMs 并调 prune（不是只测库）', () => {
  const src = readFileSync(new URL('../lib/ocr.mjs', import.meta.url), 'utf8');
  assert.match(src, /makeFrameCache\(\{[^}]*ttlMs:/);
  assert.match(src, /BILI_FRAME_TTL_HOURS/);
  assert.match(src, /\.prune\(\)/);
});
