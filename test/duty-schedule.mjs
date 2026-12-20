/**
 * test/duty-schedule.mjs —— 值班统一安全入口 + 自动调度（矩阵 :210）
 * node --test test/duty-schedule.mjs
 * 纯函数边界钉死 + makeDutySafe 行为 + 最后几条读源码钉接线。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  DUTY_GATE_NAMES, DUTY_WINDOWS, inDutyWindow, dayKeyOf,
  judgeDutyAuto, bumpDutyState, rollbackDutyState, makeDutySafe,
} from '../lib/duty-schedule.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const TODAY = '2026-12-20'
const at = (h, m = 0) => new Date(2026, 11, 20, h, m, 0)

const baseCfg = { dutyAuto: true, dutyPerDayMax: 0, dutyRunsPerDay: 0, dutyGapMin: 60, dutyValleyOnly: false }
const judge = (over = {}) => judgeDutyAuto({
  cfg: { ...baseCfg, ...(over.cfg || {}) },
  state: { day: TODAY, count: 0, lastRunAt: 0, ...(over.state || {}) },
  now: over.now || at(10),
  today: TODAY,
  pickedToday: over.pickedToday || 0,
})

test('窗口判定：中午 [720,840) 左闭右开；夜间跨零点 [1080,540)', () => {
  assert.equal(inDutyWindow(720, 720, 840), true)
  assert.equal(inDutyWindow(840, 720, 840), false)
  assert.equal(inDutyWindow(460, 720, 840), false)
  assert.equal(inDutyWindow(1080, 1080, 540), true)
  assert.equal(inDutyWindow(540, 1080, 540), false)
  assert.equal(inDutyWindow(30, 1080, 540), true)
  assert.equal(DUTY_WINDOWS.noon.end, 840)
  assert.equal(DUTY_GATE_NAMES.length, 5)
  assert.equal(dayKeyOf(at(9, 5)), TODAY)
})

test('gate1：总开关没开 → disabled', () => {
  const r = judge({ cfg: { dutyAuto: false } })
  assert.equal(r.go, false); assert.equal(r.stopAt, 1); assert.equal(r.reason, 'disabled')
})

test('gate2：今日挑满 → picked-full', () => {
  assert.equal(judge({ cfg: { dutyPerDayMax: 5 }, pickedToday: 5 }).reason, 'picked-full')
  assert.equal(judge({ cfg: { dutyPerDayMax: 5 }, pickedToday: 4 }).go, true)
  assert.equal(judge({ cfg: { dutyPerDayMax: 0 }, pickedToday: 999 }).go, true, '0 = 不看这条')
})

test('gate3：今日轮数满 → runs-full（跨天归零）', () => {
  assert.equal(judge({ cfg: { dutyRunsPerDay: 1 }, state: { count: 1, lastRunAt: 0 } }).reason, 'runs-full')
  assert.equal(judge({ cfg: { dutyRunsPerDay: 1 }, state: { day: '2026-12-19', count: 9 } }).go, true, '昨天的不算')
})

test('gate4：最小间隔 → gap（默认 60 分钟，最小 15）', () => {
  const now = at(10).getTime()
  assert.equal(judge({ now: at(10), state: { lastRunAt: now - 30 * 60_000 } }).reason, 'gap')
  assert.equal(judge({ now: at(10), state: { lastRunAt: now - 61 * 60_000 } }).go, true)
  // dutyGapMin 低于 15 也按 15 算
  assert.equal(judge({ cfg: { dutyGapMin: 1 }, now: at(10), state: { lastRunAt: now - 10 * 60_000 } }).reason, 'gap')
  assert.equal(judge({ cfg: { dutyGapMin: 1 }, now: at(10), state: { lastRunAt: now - 16 * 60_000 } }).go, true)
})

test('gate5 谷时：窗口外 → outside-window；中午只排一轮；夜间照间隔', () => {
  assert.equal(judge({ cfg: { dutyValleyOnly: true }, now: at(10) }).reason, 'outside-window')

  const noon = judge({ cfg: { dutyValleyOnly: true }, now: at(12, 30) })
  assert.equal(noon.go, true)
  assert.equal(noon.why, 'window:noon')
  assert.equal(noon.windowKey, `${TODAY}:noon`)

  const noonDone = judge({ cfg: { dutyValleyOnly: true }, now: at(12, 40), state: { windows: { [`${TODAY}:noon`]: true } } })
  assert.equal(noonDone.go, false)
  assert.equal(noonDone.reason, 'noon-done')

  const night = judge({ cfg: { dutyValleyOnly: true }, now: at(19, 0) })
  assert.equal(night.go, true)
  assert.equal(night.why, 'auto:night')

  const nightOff = judge({ cfg: { dutyValleyOnly: true, dutyNight: false }, now: at(19, 0) })
  assert.equal(nightOff.reason, 'outside-window')

  const noonOff = judge({ cfg: { dutyValleyOnly: true, dutyNoon: false }, now: at(12, 30) })
  assert.equal(noonOff.reason, 'outside-window')
})

test('全天模式（dutyValleyOnly=false）→ go why auto', () => {
  const r = judge({}
  )
  assert.equal(r.go, true); assert.equal(r.why, 'auto')
  assert.equal(r.stopAt, 0); assert.equal(r.gate, null)
})

test('bumpDutyState / rollbackDutyState：跨天归零、窗口标记可回滚', () => {
  const st = bumpDutyState({ day: TODAY, count: 2, lastRunAt: 0 }, at(12, 30), 'window:noon', { windowKey: `${TODAY}:noon` })
  assert.equal(st.count, 3)
  assert.equal(st.lastWhy, 'window:noon')
  assert.equal(st.windows[`${TODAY}:noon`], true)

  const newDay = bumpDutyState({ day: '2026-12-19', count: 5 }, at(9), 'auto')
  assert.equal(newDay.count, 1)
  assert.equal(newDay.day, TODAY)

  const back = rollbackDutyState(st, at(12, 30), { windowKey: `${TODAY}:noon` })
  assert.equal(back.count, 2)
  assert.equal(back.windows[`${TODAY}:noon`], undefined)
  assert.equal(st.count, 3, '原对象不被改')
})

test('makeDutySafe：成功原样透传', async () => {
  const calls = []
  const safe = makeDutySafe({ runner: { run: (why) => { calls.push(why); return { ok: true, started: true, pid: 7 } } } })
  const r = await safe.run('manual')
  assert.equal(r.started, true); assert.equal(r.pid, 7)
  assert.deepEqual(calls, ['manual'])
})

test('makeDutySafe：预检 ok:false → 不调 runner，返回 started:false+error', async () => {
  let called = 0
  const safe = makeDutySafe({
    runner: { run: () => { called++; return { ok: true, started: true } } },
    precheck: () => ({ ok: false, error: '模型线路不通' }),
  })
  const r = await safe.run('guard')
  assert.equal(called, 0)
  assert.equal(r.started, false); assert.equal(r.ok, false)
  assert.equal(r.why, 'guard'); assert.equal(r.error, '模型线路不通')
})

test('makeDutySafe：预检自己抛错 → 不拦，照常跑', async () => {
  const safe = makeDutySafe({
    runner: { run: () => ({ ok: true, started: true, pid: 3 }) },
    precheck: () => { throw new Error('probe boom') },
  })
  const r = await safe.run('auto')
  assert.equal(r.started, true); assert.equal(r.pid, 3)
})

test('makeDutySafe：runner 抛错/返回失败 → 归一化 started:false，不外抛', async () => {
  const s1 = makeDutySafe({ runner: { run: () => { throw new Error('spawn ENOENT') } } })
  const r1 = await s1.run('auto')
  assert.equal(r1.started, false); assert.equal(r1.error, 'spawn ENOENT')

  const s2 = makeDutySafe({ runner: { run: () => ({ ok: false, busy: true, why: '上一轮值班还没跑完' }) } })
  const r2 = await s2.run('manual')
  assert.equal(r2.started, false); assert.equal(r2.busy, true); assert.equal(r2.error, '上一轮值班还没跑完')

  const s3 = makeDutySafe({ runner: { run: () => ({ ok: false, missing: true, hint: '找不到 CLI' }) } })
  const r3 = await s3.run('manual')
  assert.equal(r3.started, false); assert.equal(r3.error, '找不到 CLI')
})

test('接线：index.js 三入口汇 dutySafe.run + dutyAutoTick 在 60s 定时器里', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(src, /import \{ makeDutySafe, judgeDutyAuto, bumpDutyState, rollbackDutyState \} from '\.\/lib\/duty-schedule\.mjs'/)
  // 手动入口
  assert.match(src, /'POST \/duty\/run': route\('POST', '\/duty\/run', async \(body\) => dutySafe\.run\(String\(body\?\.why \|\| 'manual'\)\)\)/)
  // 守护入口
  const gi = src.indexOf('const guardTimer = guardPollMs > 0')
  const gbody = src.slice(gi, gi + 900)
  assert.match(gbody, /picked/)
  assert.match(gbody, /dutySafe\.run\('guard'\)/)
  // 自动入口
  assert.match(src, /async function dutyAutoTick\(\)/)
  assert.match(src, /judgeDutyAuto\(\{ cfg, state: st, now, today: dayKey\(\), pickedToday \}\)/)
  assert.match(src, /dutyAutoTick\(\)\.catch\(\(\) => \{\}\)/)
  // 三个入口全都走同一个 dutySafe
  assert.equal((src.match(/dutySafe\.run\(/g) || []).length >= 3, true)
})

test('接线：config.mjs 有 dutyAuto 默认 false + schema 字段', () => {
  const s = readFileSync(join(ROOT, 'lib', 'config.mjs'), 'utf8')
  assert.match(s, /dutyAuto: false/)
  assert.match(s, /dutyAuto: Schemastery\.boolean\(\)\.default\(DEFAULTS\.dutyAuto\)/)
  assert.match(s, /dutyGapMin: Schemastery\.natural\(\)/)
  assert.match(s, /c\.dutyGapMin = clampInt\(c\.dutyGapMin, 15, 1440/)
})
