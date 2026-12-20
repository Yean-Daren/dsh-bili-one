/**
 * test/dynamic-schedule.mjs —— 中途发动态调度（矩阵 :129）
 * node --test test/dynamic-schedule.mjs
 * 纯函数边界钉死 + 读源码钉接线。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  DYN_GATE_NAMES, DYN_WINDOW_MIN, dayKeyOf, parseHHMM,
  inDynamicWindow, judgeDynamicAuto, bumpDynamicTick, rollbackDynamicTick,
  buildDynamicPrompt,
} from '../lib/dynamic-schedule.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const TODAY = '2026-12-20'
const at = (h, m = 0, d = 20) => new Date(2026, 11, d, h, m, 0)

const baseCfg = { dynamicAutoOn: true, dynamicOn: true, dynamicTime: '20:00', dynamicPerDay: 3, dynamicGapMin: 10 }
const judge = (over = {}) => judgeDynamicAuto({
  cfg: { ...baseCfg, ...(over.cfg || {}) },
  state: { dynTickDay: '', dynDay: TODAY, dynCount: 0, dynAt: 0, ...(over.state || {}) },
  now: over.now || at(20, 30),
})

test('parseHHMM：合法/非法', () => {
  assert.equal(parseHHMM('20:00'), 1200)
  assert.equal(parseHHMM('0:05'), 5)
  assert.equal(parseHHMM('23:59'), 1439)
  assert.equal(parseHHMM('24:00'), null)
  assert.equal(parseHHMM('20:60'), null)
  assert.equal(parseHHMM('8pm'), null)
  assert.equal(parseHHMM(null), null)
  assert.equal(parseHHMM(''), null)
})

test('inDynamicWindow：左闭右开 [start, start+180min)，跨零点也对', () => {
  assert.equal(inDynamicWindow(1200, 1200), true)
  assert.equal(inDynamicWindow(1379, 1200), true)
  assert.equal(inDynamicWindow(1380, 1200), false)
  assert.equal(inDynamicWindow(1199, 1200), false)
  assert.equal(inDynamicWindow(30, 1380), true)   // 23:00 起，凌晨 0:30 还在窗内
  assert.equal(inDynamicWindow(180, 1380), false) // 03:00 出窗
  assert.equal(DYN_WINDOW_MIN, 180)
  assert.equal(dayKeyOf(at(23, 59)), TODAY)
})

test('闸 1/2/3：总开关、公开动态开关、时间配置', () => {
  assert.equal(judge({ cfg: { dynamicAutoOn: false } }).reason, 'disabled')
  assert.equal(judge({ cfg: { dynamicOn: false } }).reason, 'dynamic-off')
  assert.equal(judge({ cfg: { dynamicTime: 'bad' } }).reason, 'bad-time')
  assert.equal(judge({ cfg: { dynamicTime: '24:01' } }).reason, 'bad-time')
  assert.equal(judge().go, true)
  assert.equal(DYN_GATE_NAMES.length, 6)
})

test('闸 4：窗口边界（20:00 起，23:00 之前算，23:00 整不算）', () => {
  assert.equal(judge({ now: at(19, 59) }).reason, 'outside-window')
  assert.equal(judge({ now: at(20, 0) }).go, true)
  assert.equal(judge({ now: at(22, 59) }).go, true)
  assert.equal(judge({ now: at(23, 0) }).reason, 'outside-window')
})

test('闸 5：今天已派过（dynTickDay === today）就不派', () => {
  assert.equal(judge({ state: { dynTickDay: TODAY } }).reason, 'already-fired')
  assert.equal(judge({ state: { dynTickDay: '2026-12-19' } }).go, true)
})

test('闸 6：日额度用完就不派（dynDay 不是今天则计数归零）', () => {
  assert.equal(judge({ state: { dynDay: TODAY, dynCount: 3 } }).reason, 'quota-full')
  assert.equal(judge({ state: { dynDay: TODAY, dynCount: 2 } }).go, true)
  assert.equal(judge({ state: { dynDay: '2026-12-19', dynCount: 99 } }).go, true)
})

test('闸 6：最小间隔（上一条太近不行）', () => {
  const j = judge({ state: { dynAt: at(20, 25).getTime() } })
  assert.equal(j.reason, 'gap')
  assert.ok(j.until > 0)
  assert.equal(judge({ state: { dynAt: at(20, 10).getTime() } }).go, true)
})

test('bumpDynamicTick / rollbackDynamicTick 不改入参、只撤今天', () => {
  const s0 = { something: 1 }
  const s1 = bumpDynamicTick(s0, at(20, 30))
  assert.deepEqual(s0, { something: 1 })
  assert.equal(s1.dynTickDay, TODAY)
  assert.equal(s1.something, 1)
  const s2 = rollbackDynamicTick(s1, at(20, 31))
  assert.equal(s2.dynTickDay, undefined)
  assert.equal(s2.something, 1)
  // 不是今天的那笔不动
  const s3 = rollbackDynamicTick({ dynTickDay: '2026-12-19' }, at(20, 31))
  assert.equal(s3.dynTickDay, '2026-12-19')
})

test('buildDynamicPrompt：带当前时刻、指向 bili_send_dynamic、被拦就回草稿', () => {
  const p = buildDynamicPrompt(at(20, 30))
  assert.match(p, /20:30/)
  assert.match(p, /bili_send_dynamic/)
  assert.match(p, /草稿/)
  assert.match(p, /今天没发/)
})

test('接线：index.js import 了调度器、timer 里调了 dynamicAutoTick、config 有两把新钥匙', () => {
  const idx = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(idx, /from '\.\/lib\/dynamic-schedule\.mjs'/)
  assert.match(idx, /async function dynamicAutoTick\(\)/)
  assert.match(idx, /dynamicAutoTick\(\)\.catch\(\(\) => \{\}\)/)
  assert.match(idx, /judgeDynamicAuto\(/)
  assert.match(idx, /buildDynamicPrompt\(now\)/)
  assert.match(idx, /const dynamicStateFile = join\(paths\.dir, 'dynamic-state\.json'\)/)
  const cfg = readFileSync(join(ROOT, 'lib', 'config.mjs'), 'utf8')
  assert.match(cfg, /dynamicAutoOn:\s*false/)
  assert.match(cfg, /dynamicTime:\s*'20:00'/)
  assert.match(cfg, /c\.dynamicTime = DEFAULTS\.dynamicTime/)
})
