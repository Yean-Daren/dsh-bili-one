/**
 * test/watch-window.mjs —— 长视频窗口裁剪（矩阵 §5.2 P2 · eyes）
 * node --test test/watch-window.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { planWindow, fmtClock, DEFAULT_WINDOW_SEC } from '../lib/watch-window.mjs'

test('短片不裁剪：10 分钟全放，8 帧铺满', () => {
  const r = planWindow({ duration: 600 })
  assert.equal(r.ok, true)
  assert.equal(r.truncated, false)
  assert.deepEqual(r.window, { from: 0, to: 600, duration: 600, truncated: false })
  assert.equal(r.frames.length, 8)
})

test('长片裁剪：3 小时只取前 30 分钟并标 truncated', () => {
  const r = planWindow({ duration: 10800 })
  assert.equal(r.truncated, true)
  assert.equal(r.window.from, 0)
  assert.equal(r.window.to, DEFAULT_WINDOW_SEC)
  assert.equal(r.window.duration, 10800)
})

test('窗口内帧数正好是 want，且从窗口内取、不倒序', () => {
  const r = planWindow({ duration: 10800, want: 5 })
  assert.equal(r.frames.length, 5)
  for (const t of r.frames) {
    assert.ok(t > r.window.from && t < r.window.to, `帧 ${t} 越出窗口 ${r.label}`)
  }
  for (let i = 1; i < r.frames.length; i++) assert.ok(r.frames[i] > r.frames[i - 1], '帧必须单调递增')
})

test('采样点取等份中点，不卡在第一帧的黑场', () => {
  const r = planWindow({ duration: 600, want: 4 })
  // 每份 150s，中点 75 / 225 / 375 / 525
  assert.deepEqual(r.frames, [75, 225, 375, 525])
})

test('给了 from 就从那里起，窗口长度仍受上限约束', () => {
  const r = planWindow({ duration: 10800, from: 3600 })
  assert.equal(r.window.from, 3600)
  assert.equal(r.window.to, 3600 + DEFAULT_WINDOW_SEC)
  assert.equal(r.truncated, true)
})

test('给了 to 且落在上限内：严格按 to 截，不截到片尾', () => {
  const r = planWindow({ duration: 10800, from: 600, to: 1500 })
  assert.equal(r.window.from, 600)
  assert.equal(r.window.to, 1500)
  assert.equal(r.truncated, false)
})

test('to 超过片长：夹到片尾', () => {
  const r = planWindow({ duration: 900, to: 99999 })
  assert.equal(r.window.to, 900)
})

test('from 超过片长：给最后一段而不是空窗口', () => {
  const r = planWindow({ duration: 3600, from: 99999 })
  assert.equal(r.window.to, 3600)
  assert.equal(r.window.from, 3600 - DEFAULT_WINDOW_SEC)
  assert.ok(r.frames.length === 8)
})

test('duration 未知：ok=false，不给假窗口', () => {
  for (const d of [0, -5, undefined, null, 'x']) {
    const r = planWindow({ duration: d })
    assert.equal(r.ok, false)
    assert.equal(r.window, null)
    assert.deepEqual(r.frames, [])
  }
})

test('自定义窗口上限：2 分钟片的 1 分钟上限会截', () => {
  const a = planWindow({ duration: 120, maxWindow: 60 })
  assert.equal(a.truncated, true)
  assert.equal(a.window.to, 60)
  const b = planWindow({ duration: 120, maxWindow: 60, from: 60 })
  assert.equal(b.window.from, 60)
  assert.equal(b.window.to, 120)
  assert.equal(b.truncated, false)
})

test('want 非法值回落到 8，want=1 只给一帧', () => {
  assert.equal(planWindow({ duration: 600, want: 0 }).frames.length, 8)
  assert.equal(planWindow({ duration: 600, want: 'x' }).frames.length, 8)
  assert.equal(planWindow({ duration: 600, want: 1 }).frames.length, 1)
})

test('fmtClock 三档格式', () => {
  assert.equal(fmtClock(0), '0:00')
  assert.equal(fmtClock(75), '1:15')
  assert.equal(fmtClock(3675), '1:01:15')
  assert.equal(fmtClock(-10), '0:00')
})

test('index.js 的 bili_ocr 真的用了窗口裁剪（库写了不接等于没写）', () => {
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(src, /import \{ planWindow, DEFAULT_WINDOW_SEC \} from '\.\/lib\/watch-window\.mjs'/, '没 import')
  assert.match(src, /const win = planWindow\(\{/, '没调 planWindow')
  assert.match(src, /windowSec: \{ type: 'number'/, 'bili_ocr 没暴露 windowSec 参数')
  assert.match(src, /windowLabel: win\.label/, '返回体没带 windowLabel')
  assert.match(src, /truncated: true, hint:/, '截断时没给 hint')
  // 关键帧算法仍要在窗口内跑，而不是被整段替换掉
  assert.match(src, /selectKeyframeTimestamps\(\[\], win\.window\.to - win\.window\.from, want\)/, '窗口内没用关键帧算法')
})
