/**
 * 自动调度测试：autoMode 三档 / gapMin 间隔 / 失败退额度 + 10 分钟冷却。
 * 矩阵 :127 :128 —— 真实实现一直在 index.js 的 tick/runScheduledRound 里，这份测试把语义和接线钉死：
 *   - 配置层：DEFAULTS / normalize（manual|valley|always、gapMin 5..720）
 *   - 时间层：lib/state.mjs 的 valleyWindows / inWindow / inValley（跨零点、周末全天、可关午窗）
 *   - 接线层：tick 的两档闸 + perDay + gapMin + retryAfter 顺序；失败只压冷却不扣额度
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULTS, normalize } from '../lib/config.mjs'
import { WINDOWS, parseWindow, valleyWindows, inValley, inWindow } from '../lib/state.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const src = readFileSync(join(ROOT, 'index.js'), 'utf8')
/** 本地时间：2026-12-17 是周四，19 是周六 */
const local = (day, h, m = 0) => new Date(2026, 11, day, h, m)

test('配置默认：autoMode=valley，gapMin=180', () => {
  assert.equal(DEFAULTS.autoMode, 'valley')
  assert.equal(DEFAULTS.gapMin, 180)
})

test('normalize 三档：manual/valley/always 透传，非法回落 valley', () => {
  for (const m of ['manual', 'valley', 'always']) assert.equal(normalize({ autoMode: m }).autoMode, m)
  assert.equal(normalize({ autoMode: 'weird' }).autoMode, 'valley')
  assert.equal(normalize({ autoMode: '' }).autoMode, 'valley')
  assert.equal(normalize({ autoMode: undefined }).autoMode, 'valley')
})

test('normalize：gapMin 钳制 5..720（0/负数/超大/非数字都回落或钳住）', () => {
  assert.equal(normalize({ gapMin: 1 }).gapMin, 5)
  assert.equal(normalize({ gapMin: 9999 }).gapMin, 720)
  assert.equal(normalize({ gapMin: 30 }).gapMin, 30)
  assert.equal(normalize({ gapMin: 'abc' }).gapMin, DEFAULTS.gapMin)
})

test('谷时窗口默认：午 12:00–14:00 / 夜 18:00–09:00', () => {
  const w = valleyWindows({})
  assert.deepEqual(Object.keys(w), ['noon', 'night'])
  assert.deepEqual(w.noon, { start: '12:00', end: '14:00' })
  assert.deepEqual(w.night, { start: '18:00', end: '09:00' })
  assert.deepEqual(WINDOWS, { noon: { start: '12:00', end: '14:00' }, night: { start: '18:00', end: '09:00' } })
})

test('parseWindow：破折号/波浪号/至 都认，24:00 收尾合法，乱写的返回 null', () => {
  assert.deepEqual(parseWindow('12:00-14:00'), { start: '12:00', end: '14:00' })
  assert.deepEqual(parseWindow('18:00~09:00'), { start: '18:00', end: '09:00' })
  assert.deepEqual(parseWindow('22:00 至 24:00'), { start: '22:00', end: '24:00' })
  assert.equal(parseWindow('25:00-26:00'), null)
  assert.equal(parseWindow('nope'), null)
  assert.equal(parseWindow('24:30-25:00'), null)
})

test('inWindow 跨零点：18:00–09:00 认 23:00/03:00，不认 09:00/17:59', () => {
  const win = { start: '18:00', end: '09:00' }
  assert.equal(inWindow(local(17, 23), win), true)
  assert.equal(inWindow(local(17, 3), win), true)
  assert.equal(inWindow(local(17, 8, 59), win), true)
  assert.equal(inWindow(local(17, 9), win), false)
  assert.equal(inWindow(local(17, 17, 59), win), false)
})

test('inValley：工作日看窗口，周末全天算谷时', () => {
  const w = valleyWindows({})
  assert.equal(inValley(local(17, 13), w), true)   // 午窗内
  assert.equal(inValley(local(17, 15), w), false)  // 两窗之间
  assert.equal(inValley(local(17, 20), w), true)   // 夜窗内
  assert.equal(inValley(local(17, 3), w), true)    // 夜窗跨零点
  assert.equal(inValley(local(17, 9, 30), w), false)
  assert.equal(inValley(local(19, 15), w), true)   // 周六全天
})

test('inValley：noon:false 关午窗后工作日下午不在谷时；night:false 关夜窗', () => {
  assert.equal(inValley(local(17, 13), valleyWindows({ noon: false })), false)
  assert.equal(inValley(local(17, 13), valleyWindows({ noon: false, night: false })), false)
  assert.equal(inValley(local(17, 20), valleyWindows({ night: false })), false)
  // 自定义 window 列表优先于旧双槽
  const w = valleyWindows({ windows: [{ label: '晚', start: '19:00', end: '21:00' }] })
  assert.equal(inValley(local(17, 13), w), false)
  assert.equal(inValley(local(17, 20), w), true)
})

const gateSrc = readFileSync(join(ROOT, 'lib/auto-gate.mjs'), 'utf8')

test('接线：manual 永不自动 / valley 只在谷时 两档闸在 auto-gate，tick 走 judgeAutoGate', () => {
  assert.ok(/if \(c\.autoMode === 'manual'\) return deny\(2, 'manual'\)/.test(gateSrc), '缺 manual 闸')
  assert.ok(/if \(c\.autoMode === 'valley' && !inValleyNow\) return deny\(2, 'outside-window'\)/.test(gateSrc), '缺 valley 闸')
  assert.ok(/judgeAutoGate\(\{/.test(src), 'tick 应调 judgeAutoGate')
})

test('接线：闸序 = autoMode(2) → perDay(3) → gapMin(4) → retryAfter(5)', () => {
  const iManual = gateSrc.indexOf("deny(2, 'manual')")
  const iPerDay = gateSrc.indexOf("deny(3, 'daily-quota'")
  const iGap = gateSrc.indexOf("deny(4, 'gap'")
  const iRetry = gateSrc.indexOf("deny(5, 'retry-after'")
  assert.ok(iManual > 0 && iPerDay > iManual, 'perDay 应在 autoMode 之后')
  assert.ok(iGap > iPerDay, 'gapMin 应在 perDay 之后')
  assert.ok(iRetry > iGap, 'retryAfter 应在 gapMin 之后')
})

test('失败退额度：bumpRunState（扣今日额度）只在 startActivation 成功之后', () => {
  const iStart = src.indexOf('await sub.startActivation')
  const iBump = src.indexOf('bumpRunState(meta)')
  assert.ok(iStart > 0, '找不到 startActivation')
  assert.ok(iBump > iStart, 'bumpRunState 必须排在 await sub.startActivation 之后（失败不扣额度）')
  // 成功路径清掉冷却
  assert.ok(/delete st\.retryAfter/.test(src), '成功记账应 delete retryAfter')
})

test('失败冷却：没会话压 30 分钟，子代理失败压 10 分钟', () => {
  assert.ok(/st\.retryAfter = Date\.now\(\) \+ 30 \* 60_000/.test(src), '缺 30 分钟退避')
  assert.ok(/st\.retryAfter = Date\.now\(\) \+ 10 \* 60_000/.test(src), '缺 10 分钟冷却')
})

test('接线：runScheduledRound 的失败分支只记冷却，不 bumpRunState', () => {
  const iFn = src.indexOf('async function runScheduledRound()')
  const iEnd = src.indexOf('/** 从记忆里挑几个', iFn)
  assert.ok(iFn > 0 && iEnd > iFn, '找不到 runScheduledRound')
  const body = src.slice(iFn, iEnd)
  assert.ok(!body.includes('bumpRunState'), 'runScheduledRound 里不该直接扣额度（扣额度在 runSubagent 成功后）')
  assert.ok(body.includes("if (!r.ok)"), '缺失败分支')
})
