/**
 * test/guard-timer.mjs —— 守护定时器（60s 跳 + pollMs 节流，矩阵 §5.2 :228）
 * node --test test/guard-timer.mjs
 * 纯时钟注入；最后一条读 index.js 源码钉接线。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { makeGuardTimer, parseGuardPollMs, GUARD_TICK_MS } from '../lib/guard-timer.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

test('第一次 tick 立即跑（lastRunAt=0 视为到点）', async () => {
  let t = 1_000_000
  let calls = 0
  const gt = makeGuardTimer({ pollMs: 300_000, now: () => t, job: () => { calls += 1; return 'ok' } })
  const r = await gt.tick()
  assert.equal(r.ran, true)
  assert.equal(r.result, 'ok')
  assert.equal(calls, 1)
  assert.equal(gt.stats().runs, 1)
})

test('没到点跳过（not-due），不调 job', async () => {
  let t = 1_000_000
  let calls = 0
  const gt = makeGuardTimer({ pollMs: 300_000, now: () => t, job: () => { calls += 1 } })
  await gt.tick()
  t += 299_999
  const r = await gt.tick()
  assert.equal(r.ran, false)
  assert.equal(r.why, 'not-due')
  assert.equal(calls, 1)
})

test('到点再跑（恰好等于 pollMs 也算到点）', async () => {
  let t = 1_000_000
  let calls = 0
  const gt = makeGuardTimer({ pollMs: 300_000, now: () => t, job: () => { calls += 1 } })
  await gt.tick()
  t += 300_000
  const r = await gt.tick()
  assert.equal(r.ran, true)
  assert.equal(calls, 2)
  assert.equal(gt.stats().runs, 2)
})

test('job 抛错：ran=true 带 error，lastRunAt 照样记（出错后不狂刷）', async () => {
  let t = 1_000_000
  let calls = 0
  const gt = makeGuardTimer({ pollMs: 300_000, now: () => t, job: () => { calls += 1; throw new Error('boom') } })
  const r = await gt.tick()
  assert.equal(r.ran, true)
  assert.equal(r.error, 'boom')
  assert.equal(gt.stats().lastRunAt, 1_000_000)
  t += 60_000
  const r2 = await gt.tick()
  assert.equal(r2.ran, false)
  assert.equal(r2.why, 'not-due')
  assert.equal(calls, 1)
})

test('不重入：job 还没回来时再 tick → busy，结束后能恢复', async () => {
  let t = 1_000_000
  let calls = 0
  let release
  const gate = new Promise((res) => { release = res })
  const gt = makeGuardTimer({ pollMs: 1, now: () => t, job: async () => { calls += 1; await gate; return 'done' } })
  const p1 = gt.tick()
  assert.equal(gt.stats().busy, true)
  t += 1000
  const r2 = await gt.tick()
  assert.equal(r2.ran, false)
  assert.equal(r2.why, 'busy')
  assert.equal(calls, 1)
  release()
  const r1 = await p1
  assert.equal(r1.ran, true)
  assert.equal(r1.result, 'done')
  assert.equal(gt.stats().busy, false)
  t += 1000
  const r3 = await gt.tick()
  assert.equal(r3.ran, true)
  assert.equal(calls, 2)
})

test('reset：清零 lastRunAt/runs/busy，下一次 tick 重新到点', async () => {
  let t = 1_000_000
  let calls = 0
  const gt = makeGuardTimer({ pollMs: 300_000, now: () => t, job: () => { calls += 1 } })
  await gt.tick()
  gt.reset()
  assert.equal(gt.stats().runs, 0)
  t += 1
  const r = await gt.tick()
  assert.equal(r.ran, true)
  assert.equal(calls, 2)
})

test('pollMs=0 / 非法：夹成 0（每跳都跑，等价不节流）', async () => {
  let t = 1_000_000
  let calls = 0
  const gt = makeGuardTimer({ pollMs: -5, now: () => t, job: () => { calls += 1 } })
  await gt.tick()
  t += 1
  const r = await gt.tick()
  assert.equal(r.ran, true)
  assert.equal(calls, 2)
})

test('parseGuardPollMs：分钟 → 毫秒，>0 才启用', () => {
  assert.equal(parseGuardPollMs('5'), 300_000)
  assert.equal(parseGuardPollMs('0.5'), 30_000)
  assert.equal(parseGuardPollMs(''), 0)
  assert.equal(parseGuardPollMs('0'), 0)
  assert.equal(parseGuardPollMs('-1'), 0)
  assert.equal(parseGuardPollMs('abc'), 0)
  assert.equal(parseGuardPollMs(undefined), 0)
})

test('GUARD_TICK_MS 是 60000（与参考实现一致）', () => {
  assert.equal(GUARD_TICK_MS, 60_000)
})

test('产品接线：index.js import 了 makeGuardTimer/parseGuardPollMs，guardTimer 单例，60s setInterval 与启动首跳都 tick', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(src, /import \{ makeGuardTimer, parseGuardPollMs \} from '\.\/lib\/guard-timer\.mjs'/)
  assert.match(src, /const guardPollMs = parseGuardPollMs\(process\.env\.BILI_GUARD_POLL_MIN\)/)
  assert.match(src, /const guardTimer = guardPollMs > 0\s*\s*\? makeGuardTimer\(\{ pollMs: guardPollMs, job: async \(\) => \{\s*\s*const r = await replyGuard\.scan\(/) // 矩阵 :210：job 改 async，扫完 picked>0 再起值班
  assert.ok(src.includes('guardTimer?.tick()'), 'index.js 里要真的调用 guardTimer.tick()')
  // 2026-12-22 tick 参数化：调度节拍改由 cfg.tickSec 决定（setTimeout 链 + 启动首跳），
  // 守护定时器挂在 runTick / boot 两处，不再有独立的 60_000 setInterval。
  assert.match(src, /tickSec\) \|\| 60\) \* 1000/)
  assert.ok(src.includes('tickTimer = setTimeout('), 'index.js 调度器应走 setTimeout 链')
})
