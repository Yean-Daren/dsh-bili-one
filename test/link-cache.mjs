// 直链缓存（TTL 30 分钟）+ CDN 优选（去 mcdn）测试（矩阵 :327）
import { test } from 'node:test';
import assert from 'node:assert';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeLinkCache, isMcdn, rankCdnUrls, deadlineFromUrl, LINK_TTL_MS } from '../lib/link-cache.mjs';

const dir = mkdtempSync(join(tmpdir(), 'lc-'));
const file = join(dir, 'audio-links.json');

test('LINK_TTL_MS = 30 分钟', () => {
  assert.equal(LINK_TTL_MS, 30 * 60 * 1000);
});

test('isMcdn：只认 .mcdn.bilivideo.cn 后缀', () => {
  assert.equal(isMcdn('https://cn-xxx.mcdn.bilivideo.cn:4483/a.m4s'), true);
  assert.equal(isMcdn('https://mcdn.bilivideo.cn/a.m4s'), true);
  assert.equal(isMcdn('https://upos-sz-estgoss.bilivideo.com/a.m4s'), false);
  assert.equal(isMcdn('https://upos-lcdn-cqgl01.solseed.cn/a.m4s'), false);
  assert.equal(isMcdn('not a url'), false);
  assert.equal(isMcdn(''), false);
});

test('rankCdnUrls：去重 + 非 mcdn 优先 + mcdn 垫底兜底', () => {
  const baseM = 'https://a.mcdn.bilivideo.cn:4483/x.m4s?deadline=1';
  const backG = 'https://upos-x.bilivideo.com/x.m4s?deadline=1';
  const backM2 = 'https://b.mcdn.bilivideo.cn/x.m4s?deadline=1';
  const r = rankCdnUrls(baseM, [backG, backG, backM2]);
  assert.deepEqual(r, [backG, baseM, backM2]);
  // 只有 mcdn 时原样保留，不丢候选
  assert.deepEqual(rankCdnUrls(baseM, []), [baseM]);
  // 坏值过滤
  assert.deepEqual(rankCdnUrls('', ['http://ok.example/a']), ['http://ok.example/a']);
  assert.deepEqual(rankCdnUrls(undefined, undefined), []);
});

test('deadlineFromUrl：认 deadline= 与 expire=，无则 0', () => {
  assert.equal(deadlineFromUrl('https://x/a.m4s?deadline=1797513959&b=1'), 1797513959 * 1000);
  assert.equal(deadlineFromUrl('https://x/a.m4s?expire=1700000000'), 1700000000 * 1000);
  assert.equal(deadlineFromUrl('https://x/a.m4s?foo=1'), 0);
  assert.equal(deadlineFromUrl(''), 0);
});

test('缓存：put 后可 get，字段原样保留', () => {
  let now = 1000;
  const c = makeLinkCache({ file, clock: () => now });
  assert.equal(c.get('BV1PUWX69EDC|30232'), null);
  c.put('BV1PUWX69EDC|30232', { url: 'https://g/a.m4s', urls: ['https://g/a.m4s'], data: { bvid: 'BV1PUWX69EDC' }, expireAtMs: 0 });
  const hit = c.get('BV1PUWX69EDC|30232');
  assert.equal(hit.url, 'https://g/a.m4s');
  assert.deepEqual(hit.urls, ['https://g/a.m4s']);
  assert.equal(hit.data.bvid, 'BV1PUWX69EDC');
});

test('缓存：30 分钟边界 —— ttlMs-1 命中、ttlMs 失效', () => {
  const f2 = join(dir, 'ttl.json');
  let now = 5000;
  const c = makeLinkCache({ file: f2, clock: () => now });
  c.put('k', { url: 'https://g/a', expireAtMs: 0 });
  now = 5000 + LINK_TTL_MS - 1;
  assert.ok(c.get('k'));
  now = 5000 + LINK_TTL_MS;
  assert.equal(c.get('k'), null);
});

test('缓存：deadline（expireAtMs）先到先失效，即使 TTL 未到', () => {
  const f3 = join(dir, 'dl.json');
  let now = 1000;
  const c = makeLinkCache({ file: f3, clock: () => now });
  c.put('k', { url: 'https://g/a', expireAtMs: 2000 });
  now = 1999;
  assert.ok(c.get('k'));
  now = 2000;
  assert.equal(c.get('k'), null);
});

test('缓存：落盘后新实例可读到（跨进程共享）', () => {
  const f4 = join(dir, 'persist.json');
  const c1 = makeLinkCache({ file: f4, clock: () => 100 });
  c1.put('k', { url: 'https://g/a', expireAtMs: 0 });
  assert.equal(existsSync(f4), true);
  const c2 = makeLinkCache({ file: f4, clock: () => 200 });
  assert.equal(c2.get('k')?.url, 'https://g/a');
});

test('缓存：maxEntries 上限按最旧淘汰', () => {
  const f5 = join(dir, 'max.json');
  let now = 0;
  const c = makeLinkCache({ file: f5, clock: () => now, maxEntries: 3 });
  for (const k of ['a', 'b', 'c', 'd']) { now += 1; c.put(k, { url: 'https://g/' + k, expireAtMs: 0 }); }
  assert.equal(c.get('a'), null);
  assert.ok(c.get('b') && c.get('c') && c.get('d'));
});

test('缓存：drop 与 stats', () => {
  const f6 = join(dir, 'stats.json');
  let now = 0;
  const c = makeLinkCache({ file: f6, clock: () => now });
  c.put('a', { url: 'https://g/a', expireAtMs: 0 });
  c.put('b', { url: 'https://g/b', expireAtMs: now + 10 });
  assert.deepEqual(c.stats(), { total: 2, valid: 2, ttlMs: LINK_TTL_MS });
  now = 10;
  assert.equal(c.stats().valid, 1);
  c.drop('a');
  assert.equal(c.get('a'), null);
});

test('缓存：file 不可写不抛（落盘失败当空缓存）', () => {
  const bad = makeLinkCache({ file: join(dir, 'nope', '\u0000bad', 'x.json'), clock: () => 1 });
  bad.put('k', { url: 'https://g/a', expireAtMs: 0 });
  assert.equal(bad.get('k')?.url, 'https://g/a'); // 内存里仍可用
});

test('接线：audioDirect 用 rankCdnUrls/deadlineFromUrl/linkCache（读源码钉死）', () => {
  const src = readFileSync(new URL('../lib/bili.mjs', import.meta.url), 'utf8');
  assert.match(src, /from '\.\/link-cache\.mjs'/);
  assert.match(src, /rankCdnUrls\(pick\.baseUrl, pick\.backupUrl\)/);
  assert.match(src, /deadlineFromUrl\(url\)/);
  assert.match(src, /linkCache\.get\(cacheKey\)/);
  assert.match(src, /linkCache\.put\(cacheKey,/);
  assert.match(src, /cached: true/);
  assert.match(src, /urls/);
});

test('接线：index.js 建缓存单例并传进 audioDirect', () => {
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  assert.match(src, /import \{ makeLinkCache \} from '\.\/lib\/link-cache\.mjs'/);
  assert.match(src, /makeLinkCache\(\{ file: join\(paths\.dir, 'audio-links\.json'\) \}\)/);
  assert.match(src, /audioDirect\(bvid, quality, \{ cred: readCred\(\), api, linkCache: audioLinkCache \}\)/);
});

test('清理', () => { rmSync(dir, { recursive: true, force: true }); });
