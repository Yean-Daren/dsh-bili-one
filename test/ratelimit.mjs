import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeRatelimit, RateLimitedError, LIMITS, DAILY_LIMITS } from '../lib/ratelimit.mjs';

const tmpDir = () => mkdtempSync(join(tmpdir(), 'rl-'));

test('首次调用通过，record 后 used 变 1', () => {
  const dir = tmpDir();
  const rl = makeRatelimit({ dir });
  assert.doesNotThrow(() => rl.check('like'));
  assert.equal(rl.used('like'), 0);
  rl.record('like');
  assert.equal(rl.used('like'), 1);
  rl._reset();
  rmSync(dir, { recursive: true, force: true });
});

test('like 连发两次被拦，retryAfter 落在 1..3', () => {
  const dir = tmpDir();
  let t = 1_000_000;
  const rl = makeRatelimit({ dir, now: () => t });
  rl.check('like');
  rl.record('like');
  t += 1000; // 间隔 1 秒 < 3 秒
  let err = null;
  try {
    rl.check('like');
  } catch (e) {
    err = e;
  }
  assert.ok(err instanceof RateLimitedError, '应抛 RateLimitedError');
  assert.equal(err.code, 'RATE_LIMITED');
  assert.equal(err.action, 'like');
  assert.ok(err.retryAfter >= 1 && err.retryAfter <= 3, `retryAfter=${err.retryAfter}`);
  assert.match(err.hint, /等 3 秒/);
  // 推进到间隔边界后放行
  t += 3000;
  assert.doesNotThrow(() => rl.check('like'));
  rl._reset();
  rmSync(dir, { recursive: true, force: true });
});

test('coin 一天只有 5 次额度，第 6 次拒', () => {
  const dir = tmpDir();
  let t = 2_000_000;
  const rl = makeRatelimit({ dir, now: () => t });
  for (let i = 0; i < DAILY_LIMITS.coin; i++) {
    rl.check('coin');
    rl.record('coin');
    t += 11_000; // 越过 10 秒间隔
  }
  let err = null;
  try {
    rl.check('coin');
  } catch (e) {
    err = e;
  }
  assert.ok(err instanceof RateLimitedError);
  assert.match(err.message, /24 小时内最多 5 次，已用 5 次/);
  assert.equal(err.limit.perDay, 5);
  assert.equal(err.limit.used, 5);
  assert.ok(err.retryAfter > 86_000, `retryAfter 应接近一天，实际 ${err.retryAfter}`);
  rl._reset();
  rmSync(dir, { recursive: true, force: true });
});

test('coin 一次投 2 币占 2 个额度，第 3 次就撞顶', () => {
  const dir = tmpDir();
  let t = 3_000_000;
  const rl = makeRatelimit({ dir, now: () => t });
  rl.check('coin', 2);
  rl.record('coin', 2);
  t += 11_000;
  rl.check('coin', 2);
  rl.record('coin', 2);
  t += 11_000;
  assert.throws(() => rl.check('coin', 2), RateLimitedError);
  rl._reset();
  rmSync(dir, { recursive: true, force: true });
});

test('每小时上限生效：like 超过 120 次被拦', () => {
  const dir = tmpDir();
  let t = 4_000_000;
  const rl = makeRatelimit({ dir, now: () => t });
  const perHour = LIMITS.like[1];
  for (let i = 0; i < perHour; i++) {
    rl.record('like');
    t += 4000;
  }
  let err = null;
  try {
    rl.check('like');
  } catch (e) {
    err = e;
  }
  assert.ok(err instanceof RateLimitedError);
  assert.match(err.message, /每小时最多 120 次/);
  rl._reset();
  rmSync(dir, { recursive: true, force: true });
});

test('状态跨实例持久化：新实例读到旧计数', () => {
  const dir = tmpDir();
  const t = 5_000_000;
  const a = makeRatelimit({ dir, now: () => t });
  a.record('comment');
  assert.ok(existsSync(join(dir, 'ratelimit.json')));
  const b = makeRatelimit({ dir, now: () => t });
  assert.equal(b.used('comment'), 1);
  a._reset();
  rmSync(dir, { recursive: true, force: true });
});

test('过期条目在读取时被丢弃', () => {
  const dir = tmpDir();
  let t = 6_000_000;
  const rl = makeRatelimit({ dir, now: () => t });
  rl.record('like');
  t += 3601 * 1000; // 越过 1 小时窗口
  assert.equal(rl.used('like'), 0);
  rl._reset();
  rmSync(dir, { recursive: true, force: true });
});

test('状态目录不可写时 check 直接拒，不静默放行', () => {
  const base = tmpDir();
  const filePath = join(base, 'not-a-dir');
  writeFileSync(filePath, 'x'); // 用文件冒充目录
  const rl = makeRatelimit({ dir: filePath });
  let err = null;
  try {
    rl.check('like');
  } catch (e) {
    err = e;
  }
  assert.ok(err instanceof RateLimitedError, `实际抛了 ${err && err.name}`);
  assert.match(err.message, /状态目录不可写/);
  assert.match(err.hint, /BILI_ONE_NO_RATE_LIMIT=1/);
  rmSync(base, { recursive: true, force: true });
});

test('状态目录不可写时 record 不抛（操作已成功，不能反过来报错）', () => {
  const base = tmpDir();
  const filePath = join(base, 'not-a-dir');
  writeFileSync(filePath, 'x');
  const rl = makeRatelimit({ dir: filePath });
  assert.doesNotThrow(() => rl.record('like'));
  rmSync(base, { recursive: true, force: true });
});

test('未知动作抛 BAD_ACTION，不是静默通过', () => {
  const dir = tmpDir();
  const rl = makeRatelimit({ dir });
  let err = null;
  try {
    rl.check('publish_album');
  } catch (e) {
    err = e;
  }
  assert.ok(err, '应抛错');
  assert.equal(err.code, 'BAD_ACTION');
  assert.match(err.message, /publish_album/);
  rmSync(dir, { recursive: true, force: true });
});

test('BILI_ONE_NO_RATE_LIMIT=1 时全放行', () => {
  const dir = tmpDir();
  const prev = process.env.BILI_ONE_NO_RATE_LIMIT;
  process.env.BILI_ONE_NO_RATE_LIMIT = '1';
  try {
    const rl = makeRatelimit({ dir });
    for (let i = 0; i < 10; i++) rl.check('coin');
    assert.equal(rl.used('coin'), 0, 'disabled 时不记账');
  } finally {
    if (prev == null) delete process.env.BILI_ONE_NO_RATE_LIMIT;
    else process.env.BILI_ONE_NO_RATE_LIMIT = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('损坏的状态文件不阻断调用', () => {
  const dir = tmpDir();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'ratelimit.json'), '{不是 JSON');
  const rl = makeRatelimit({ dir });
  assert.doesNotThrow(() => rl.check('like'));
  rl.record('like');
  assert.equal(rl.used('like'), 1);
  rl._reset();
  rmSync(dir, { recursive: true, force: true });
});

test('LIMITS 里每个动作都是 [正数, 正数]', () => {
  for (const [k, v] of Object.entries(LIMITS)) {
    assert.equal(v.length, 2, k);
    assert.ok(v[0] > 0 && v[1] > 0, `${k} 限额非法`);
  }
  assert.equal(DAILY_LIMITS.coin, 5, '硬币日上限必须是 5');
});
