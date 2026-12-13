// 来源溯源+每日配额测试（node:test + tmpdir，fs/clock 注入）
import { test } from 'node:test';
import assert from 'node:assert';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeOriginQuota } from '../lib/origin-quota.mjs';

const fs = await import('node:fs');
const T0 = 1700000000000; // 固定起点
const mk = (clock = () => T0, quotaPerDay = 20) => makeOriginQuota({ fs, ledgerDir: mkdtempSync(join(tmpdir(), 'oq-')), clock, quotaPerDay });

test('内部直调（source!=tool）放行不记账', () => {
  const q = mk();
  const r = q.judge({ bvid: 'BV1PUWX69EDC', source: 'internal' });
  assert.equal(r.ok, true);
  assert.equal(r.reason, 'internal');
  assert.equal(q.usedToday('look').used, 0);
});

test('记账+30 分钟窗口反查 asker', () => {
  let t = T0;
  const q = mk(() => t);
  q.record({ bvid: 'BV1PUWX69EDC', who: 'bili-one 收官 会话', kind: 'look' });
  const tr = q.trace('BV1PUWX69EDC', { now: T0 + 10 * 60_000 }); // 10 分钟后反查
  assert.equal(tr.asker, 'bili-one 收官 会话');
  assert.equal(tr.level, 'brief');
});

test('窗口外（31 分钟前）反查为 null，绝不张冠李戴', () => {
  let t = T0;
  const q = mk(() => t);
  q.record({ bvid: 'BV1PUWX69EDC', who: '旧会话' });
  t = T0 + 31 * 60_000;
  assert.equal(q.trace('BV1PUWX69EDC'), null);
});

test('配额超限降级：ok:false+skip 留痕+中文话术', () => {
  let t = T0;
  const q = mk(() => t, 2);
  q.judge({ bvid: 'BV1PUWX69EDC', who: 'a' });
  q.judge({ bvid: 'BV1PUWX69E11', who: 'b' });
  const third = q.judge({ bvid: 'BV1PUWX69E22', who: 'c' });
  assert.equal(third.ok, false);
  assert.equal(third.reason, 'quota');
  assert.match(third.note, /只看简介/);
  assert.equal(q.readLedger('BV1PUWX69E22').length, 1); // skip 也留痕
  assert.equal(q.readLedger('BV1PUWX69E22')[0].level, 'skip');
});

test('配额跨天重置', () => {
  let t = T0;
  const q = mk(() => t, 1);
  assert.equal(q.judge({ bvid: 'BV1PUWX69EDC', who: 'a' }).ok, true);
  assert.equal(q.judge({ bvid: 'BV1PUWX69E11', who: 'b' }).ok, false); // 当日第 2 个超限
  t = T0 + 24 * 3600_000; // 次日
  assert.equal(q.judge({ bvid: 'BV1PUWX69E22', who: 'c' }).ok, true);
});

test('坏 bvid 判定与路径清洗', () => {
  const q = mk();
  assert.equal(q.judge({ bvid: 'BV_bad' }).reason, 'bad-bvid');
  assert.equal(q.trace('../evil'), null);
});

// ── who 三级回退：插件进程拿不到 sessionId（DSH 只注入 shell 子进程）──
test('who=unknown 时 trace 的 asker 可辨识', () => {
  const q = mk();
  assert.equal(q.judge({ bvid: 'BV1PUWX69EDC', who: 'unknown' }).ok, true);
  assert.equal(q.trace('BV1PUWX69EDC').asker, 'unknown');
});

test('who 不传时 asker 是空串（这正是要回退的理由）', () => {
  const q = mk();
  assert.equal(q.judge({ bvid: 'BV1PUWX69EAA' }).ok, true);
  assert.equal(q.trace('BV1PUWX69EAA').asker, '');
});

test('index.js 的 asker 走三级回退（execute 参 → 环境变量 → unknown）', () => {
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  assert.match(src, /const asker = String\(exec\?\.sessionId \|\| process\.env\.DSH_SESSION_ID \|\| 'unknown'\)/, '三级回退链没写全');
  assert.match(src, /who: asker/, 'asker 没传给 originQuota.judge');
});
