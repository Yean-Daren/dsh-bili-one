/**
 * test/auto-gate.mjs —— 五级闸门自动调度（矩阵 :211）
 * node --test test/auto-gate.mjs
 * 纯函数边界钉死 + 最后一条读 index.js 源码钉接线。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { judgeAutoGate, gateSummary, GATE_NAMES } from '../lib/auto-gate.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const TODAY = '2026-12-19'
const NOW = 1_800_000_000_000

const baseCfg = { enabled: true, autoMode: 'valley', perDay: 5, gapMin: 180 }
const baseState = { day: TODAY, count: 0, lastRunAt: 0, retryAfter: 0 }
const go = (over = {}) => judgeAutoGate({
  cfg: { ...baseCfg, ...(over.cfg || {}) },
  state: { ...baseState, ...(over.state || {}) },
  now: over.now ?? NOW,
  today: over.today ?? TODAY,
  inValleyNow: over.inValleyNow ?? true,
})

test('五道闸全过 → go:true stopAt 0', () => {
  const r = go()
  assert.equal(r.go, true)
  assert.equal(r.stopAt, 0)
  assert.equal(r.reason, 'ok')
})

test('gate1：总开关没开 → disabled', () => {
  const r = go({ cfg: { enabled: false } })
  assert.equal(r.go, false)
  assert.equal(r.stopAt, 1)
  assert.equal(r.reason, 'disabled')
})

test('gate2：manual 模式永不自动跑（与窗口无关）', () => {
  const r = go({ cfg: { autoMode: 'manual' }, inValleyNow: true })
  assert.equal(r.stopAt, 2)
  assert.equal(r.reason, 'manual')
})

test('gate2：valley 模式不在窗口内 → outside-window', () => {
  const r = go({ cfg: { autoMode: 'valley' }, inValleyNow: false })
  assert.equal(r.stopAt, 2)
  assert.equal(r.reason, 'outside-window')
})

test('gate2：always 模式窗口外也放行', () => {
  const r = go({ cfg: { autoMode: 'always' }, inValleyNow: false })
  assert.equal(r.go, true)
})

test('gate3：今日配额用完 → daily-quota（带 count/perDay）', () => {
  const r = go({ state: { count: 5 } })
  assert.equal(r.stopAt, 3)
  assert.equal(r.reason, 'daily-quota')
  assert.equal(r.count, 5)
  assert.equal(r.perDay, 5)
})

test('gate3：跨天归零（state.day 不是今天 → count 当 0）', () => {
  const r = go({ state: { day: '2026-12-18', count: 5 } })
  assert.equal(r.go, true)
})

test('gate3：perDay<=0 视为配额为 0 → daily-quota', () => {
  const r = go({ cfg: { perDay: 0 } })
  assert.equal(r.stopAt, 3)
  assert.equal(r.reason, 'daily-quota')
})

test('gate4：距上一轮不足 gapMin → gap（给 until）', () => {
  const r = go({ state: { lastRunAt: NOW - 60_000 } })
  assert.equal(r.stopAt, 4)
  assert.equal(r.reason, 'gap')
  assert.equal(r.until, NOW - 60_000 + 180 * 60_000)
})

test('gate4：恰好够 gapMin 就放行（边界左闭右开）', () => {
  const r = go({ state: { lastRunAt: NOW - 180 * 60_000 } })
  assert.equal(r.go, true)
})

test('gate5：retryAfter 未到点 → retry-after（给 until）', () => {
  const r = go({ state: { retryAfter: NOW + 30_000 } })
  assert.equal(r.stopAt, 5)
  assert.equal(r.reason, 'retry-after')
  assert.equal(r.until, NOW + 30_000)
})

test('gate5：retryAfter 恰好到点就放行', () => {
  const r = go({ state: { retryAfter: NOW } })
  assert.equal(r.go, true)
})

test('闸序优先：多闸同时不过时停在更前面那道', () => {
  // gate1 关 + 其他全不过 → gate1
  assert.equal(go({ cfg: { enabled: false, autoMode: 'manual', perDay: 0 }, inValleyNow: false }).stopAt, 1)
  // gate2 不过 + gate3/4/5 也不过 → gate2
  assert.equal(go({ cfg: { autoMode: 'valley', perDay: 0 }, inValleyNow: false, state: { count: 9, lastRunAt: NOW - 1, retryAfter: NOW + 1 } }).stopAt, 2)
  // gate3 不过 + gate4/5 也不过 → gate3
  assert.equal(go({ cfg: { autoMode: 'always', perDay: 1 }, state: { count: 1, lastRunAt: NOW - 1, retryAfter: NOW + 1 } }).stopAt, 3)
  // gate4 不过 + gate5 也不过 → gate4
  assert.equal(go({ cfg: { autoMode: 'always' }, state: { lastRunAt: NOW - 1, retryAfter: NOW + 1 } }).stopAt, 4)
})

test('gateSummary：通过/拦住各给一句话', () => {
  assert.match(gateSummary(go()), /全过/)
  assert.match(gateSummary(go({ cfg: { enabled: false } })), /gate1/)
  assert.match(gateSummary(go({ state: { retryAfter: NOW + 1 } })), /retry-after|gate5/)
  assert.equal(GATE_NAMES.length, 5)
  assert.equal(gateSummary(null), '未判定')
})

test('接线：index.js 的 tick 走 judgeAutoGate（不再内联五个 if）', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(src, /import \{ judgeAutoGate \} from '\.\/lib\/auto-gate\.mjs'/)
  const i = src.indexOf('async function tick()')
  assert.ok(i > 0, 'tick() 应在')
  const body = src.slice(i, i + 700)
  assert.match(body, /judgeAutoGate\(\{/)
  assert.match(body, /if \(!gate\.go\) return/)
  assert.ok(!/if \(!cfg\.enabled\) return/.test(body), '旧的 enabled 短路应已被 gate 取代')
})


test('接线（:212 谷时窗口）：tick 把 valleyWindows 实算的 inValleyNow 传给 judgeAutoGate', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(src, /import \{[^}]*inValley[^}]*valleyWindows[^}]*\} from '\.\/lib\/state\.mjs'/)
  const i = src.indexOf('async function tick()')
  const body = src.slice(i, i + 800)
  assert.match(body, /inValleyNow:\s*inValley\(now,\s*valleyWindows\(cfg\)\)/, 'tick 传进去的必须是 valleyWindows(cfg) 实算的窗口判断')
  const st = readFileSync(join(ROOT, 'lib', 'state.mjs'), 'utf8')
  assert.match(st, /export const WINDOWS = \{/)
  assert.match(st, /noon:\s*\{/)
  assert.match(st, /night:\s*\{/)
  assert.match(st, /export function valleyWindows\(cfg = \{\}\)/)
})
