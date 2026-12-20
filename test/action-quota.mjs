/**
 * test/action-quota.mjs —— 写动作三级额度（矩阵 :349）
 * node --test test/action-quota.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeActionQuota, DEFAULT_ACTION_LIMITS, dayKeyOf } from '../lib/action-quota.mjs'

const tmpFile = () => join(mkdtempSync(join(tmpdir(), 'aq-')), 'ledger.json')
const T0 = new Date(2026, 11, 20, 10, 0, 0).getTime()

test('默认限额就是 20 / 120 / 2', () => {
  assert.equal(DEFAULT_ACTION_LIMITS.perRun, 20)
  assert.equal(DEFAULT_ACTION_LIMITS.perDay, 120)
  assert.equal(DEFAULT_ACTION_LIMITS.perUp, 2)
  const q = makeActionQuota({})
  assert.deepEqual(q.limits, { perRun: 20, perDay: 120, perUp: 2 })
})

test('一轮内总动作到 perRun 就拦（reason=run）', () => {
  const q = makeActionQuota({ limits: { perRun: 2, perDay: 100, perUp: 50 }, now: () => T0 })
  q.record({ runId: 'r1', up: 'u1' })
  q.record({ runId: 'r1', up: 'u2' })
  const r = q.check({ runId: 'r1', up: 'u3' })
  assert.equal(r.ok, false)
  assert.equal(r.reason, 'run')
  assert.equal(r.code, 'ACTION_QUOTA_RUN')
  assert.equal(r.used, 2); assert.equal(r.limit, 2)
  assert.match(r.hint, /这一轮写动作已到上限/)
})

test('当天总量到 perDay 就拦（reason=day），跨轮也算', () => {
  let t = T0
  const q = makeActionQuota({ limits: { perRun: 5, perDay: 3, perUp: 5 }, now: () => t })
  q.record({ runId: 'r1', up: 'u1' })
  q.record({ runId: 'r2', up: 'u1' })
  q.record({ runId: 'r3', up: 'u1' })
  const r = q.check({ runId: 'r4', up: 'u1' })
  assert.equal(r.ok, false)
  assert.equal(r.reason, 'day')
  assert.equal(r.code, 'ACTION_QUOTA_DAY')
  assert.match(r.hint, /今天的写动作额度已用完/)
})

test('同一 UP 一轮超过 perUp 就拦（reason=up），换个 UP 照过', () => {
  const q = makeActionQuota({ limits: { perRun: 10, perDay: 100, perUp: 2 }, now: () => T0 })
  q.record({ runId: 'r1', up: 'u1' })
  q.record({ runId: 'r1', up: 'u1' })
  const r = q.check({ runId: 'r1', up: 'u1' })
  assert.equal(r.ok, false); assert.equal(r.reason, 'up')
  assert.equal(r.code, 'ACTION_QUOTA_UP')
  assert.equal(q.check({ runId: 'r1', up: 'u2' }).ok, true)
})

test('换一轮：run 计数与按 UP 的分桶清零，日计数保留', () => {
  const q = makeActionQuota({ limits: { perRun: 1, perDay: 100, perUp: 1 }, now: () => T0 })
  q.record({ runId: 'r1', up: 'u1' })
  assert.equal(q.check({ runId: 'r1', up: 'u1' }).ok, false)
  const st = q.stats({ runId: 'r2', up: 'u1' })
  assert.equal(st.runUsed, 0); assert.equal(st.upUsed, 0); assert.equal(st.dayUsed, 1)
  assert.equal(q.check({ runId: 'r2', up: 'u1' }).ok, true)
})

test('跨自然日：日账本清零（新的一天重新给额度）', () => {
  let t = T0
  const q = makeActionQuota({ limits: { perRun: 10, perDay: 1, perUp: 10 }, now: () => t })
  q.record({ runId: 'r1', up: 'u1' })
  assert.equal(q.check({ runId: 'r1', up: 'u1' }).ok, false)
  t += 24 * 3600 * 1000
  assert.equal(q.check({ runId: 'r1', up: 'u1' }).ok, true)
  assert.equal(q.stats({ runId: 'r1', up: 'u1' }).day, dayKeyOf(t))
})

test('落盘能读回：新实例接着旧账本算', () => {
  const f = tmpFile()
  const q1 = makeActionQuota({ file: f, limits: { perRun: 10, perDay: 2, perUp: 10 }, now: () => T0 })
  q1.record({ runId: 'r1', up: 'u1' }); q1.record({ runId: 'r1', up: 'u2' })
  const q2 = makeActionQuota({ file: f, limits: { perRun: 10, perDay: 2, perUp: 10 }, now: () => T0 })
  const r = q2.check({ runId: 'r9', up: 'u3' })
  assert.equal(r.ok, false); assert.equal(r.reason, 'day'); assert.equal(r.used, 2)
  const raw = JSON.parse(readFileSync(f, 'utf8'))
  assert.equal(raw.dayCount, 2); assert.equal(raw.runCount, 2)
})

test('up 空/undefined 归到 "-" 桶（不会变成 undefined 键）', () => {
  const q = makeActionQuota({ limits: { perRun: 10, perDay: 100, perUp: 1 }, now: () => T0 })
  q.record({ runId: 'r1' })
  const r = q.check({ runId: 'r1', up: undefined })
  assert.equal(r.ok, false); assert.equal(r.reason, 'up')
  assert.equal(q.stats({ runId: 'r1' }).up, '-')
})

test('落盘失败不抛（把 file 指到一个目录，写到 .tmp 后 rename 必败）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aq-dir-'))
  const q = makeActionQuota({ file: dir, limits: { perRun: 10, perDay: 100, perUp: 10 }, now: () => T0 })
  assert.doesNotThrow(() => q.record({ runId: 'r1', up: 'u1' }))
  assert.equal(q.stats({ runId: 'r1', up: 'u1' }).dayUsed, 1)
})

test('stats 返回形状齐（day/dayUsed/dayLimit/runId/runUsed/runLimit/up/upUsed/upLimit）', () => {
  const q = makeActionQuota({ limits: { perRun: 7, perDay: 9, perUp: 3 }, now: () => T0 })
  q.record({ runId: 'r1', up: 'u5' })
  const st = q.stats({ runId: 'r1', up: 'u5' })
  assert.deepEqual(Object.keys(st).sort(), ['day', 'dayLimit', 'dayUsed', 'runId', 'runLimit', 'runUsed', 'up', 'upLimit', 'upUsed'].sort())
  assert.equal(st.dayUsed, 1); assert.equal(st.dayLimit, 9); assert.equal(st.runLimit, 7); assert.equal(st.upLimit, 3)
})

test('check 被拦时不会推进 run 状态（不记账）', () => {
  const q = makeActionQuota({ limits: { perRun: 1, perDay: 10, perUp: 10 }, now: () => T0 })
  q.record({ runId: 'r1', up: 'u1' })
  q.check({ runId: 'r1', up: 'u1' }); q.check({ runId: 'r1', up: 'u1' })
  assert.equal(q.stats({ runId: 'r1', up: 'u1' }).dayUsed, 1)
})

// ── 产品接线（库写得再好，不接等于没写）────────────────────────────
test('index.js 真的接了三级额度闸（import + 单例 + 写分支 check/record + scan 翻页）', () => {
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(src, /import \{ makeActionQuota \} from '\.\/lib\/action-quota\.mjs'/, 'index.js 没 import 三级额度')
  assert.match(src, /const actionQuota = makeActionQuota\(\{/, 'index.js 没建 actionQuota 单例')
  assert.match(src, /const aq = actionQuota\.check\(\{ runId: actionRunId\(\), up: actionUpOf\(args\) \}\)/, '写分支没有三级额度 check')
  assert.match(src, /if \(r\?\.ok !== false\) actionQuota\.record\(\{ runId: actionRunId\(\), up: actionUpOf\(args\) \}\)/, '写成功后没有 record')
  // 闸顺序：静默时段 → 限流 → 三级额度（都在 traffic.beforeWrite 之前）
  const iQuiet = src.indexOf('quietHours.check(name)')
  const iRl = src.indexOf('const rl = rlOf(name, args)')
  const iAq = src.indexOf('actionQuota.check(')
  const iBw = src.indexOf('url: `mcp://${name}`')
  assert.ok(iQuiet > 0 && iRl > iQuiet && iAq > iRl && iBw > iAq, '闸顺序不对：应在 ratelimit 之后、traffic.beforeWrite 之前')
  assert.match(src, /newActionRun\(\) \/\/ 新一轮起算/, 'bili_scan 开始新轮没有翻页')
})
