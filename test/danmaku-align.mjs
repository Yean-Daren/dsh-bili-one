import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  DEFAULT_DELAY_SEC,
  BAR_CHARS,
  reactionAt,
  shotRanges,
  shotIndexAt,
  alignToCuts,
  densityBars,
  peakShots,
  fmt,
  summarize,
} from '../lib/danmaku-align.mjs'

// ── 1. 反应延迟：弹幕要往前挪 ──────────────────────────────
test('reactionAt：t 减去延迟，最早到 0', () => {
  assert.equal(reactionAt(41.2, 1.8), 41.2 - 1.8)
  assert.equal(reactionAt(1.0, 1.8), 0) // 开场 1 秒内没有可反应的画面
  assert.equal(reactionAt(0, 1.8), 0)
})

test('reactionAt：默认延迟 1.8 秒，坏输入返回 null', () => {
  assert.equal(DEFAULT_DELAY_SEC, 1.8)
  assert.equal(reactionAt(10), 10 - 1.8)
  assert.equal(reactionAt('12.5'), 12.5 - 1.8) // 数字字符串也认
  assert.equal(reactionAt('abc'), null)
  assert.equal(reactionAt(-1), null)
  assert.equal(reactionAt(10, -5), 10 - 1.8) // 负延迟回落到默认，不反着挪
})

// ── 2. 切点 → 镜头区间 ────────────────────────────────────
test('shotRanges：从 0 开始，相邻相接不留缝', () => {
  const r = shotRanges([10, 20, 30], { duration: 40 })
  assert.deepEqual(
    r.map((x) => [x.start, x.end]),
    [
      [0, 10],
      [10, 20],
      [20, 30],
      [30, 40],
    ],
  )
})

test('shotRanges：乱序/重复切点被规整', () => {
  const r = shotRanges([30, 10, 20, 20], { duration: 40 })
  assert.deepEqual(r.map((x) => x.start), [0, 10, 20, 30])
})

test('shotRanges：没给 duration 时用最后一帧弹幕兜底', () => {
  const r = shotRanges([10], { items: [{ time: 18.4 }, { time: 33 }] })
  assert.deepEqual(r.map((x) => [x.start, x.end]), [
    [0, 10],
    [10, 34],
  ])
})

test('shotRanges：切点全在 duration 之外时只留一格', () => {
  const r = shotRanges([100, 200], { duration: 50 })
  assert.deepEqual(r.map((x) => [x.start, x.end]), [[0, 50]])
})

test('shotRanges：空切点也有一整格（分镜失败不能崩）', () => {
  const r = shotRanges([], { duration: 30 })
  assert.deepEqual(r.map((x) => [x.start, x.end]), [[0, 30]])
})

// ── 3. 落格判定 ──────────────────────────────────────────
test('shotIndexAt：左闭右开，边界归下一格', () => {
  const shots = shotRanges([10, 20], { duration: 30 })
  assert.equal(shotIndexAt(shots, 5), 0)
  assert.equal(shotIndexAt(shots, 10), 1)
  assert.equal(shotIndexAt(shots, 19.99), 1)
  assert.equal(shotIndexAt(shots, 25), 2)
})

test('shotIndexAt：范围外与坏输入返回 -1', () => {
  const shots = shotRanges([10], { duration: 30 })
  assert.equal(shotIndexAt(shots, 99), -1)
  assert.equal(shotIndexAt(shots, -1), -1)
  assert.equal(shotIndexAt([], 5), -1)
  assert.equal(shotIndexAt(shots, 'x'), -1)
})

// ── 4. 对齐主函数 ────────────────────────────────────────
test('alignToCuts：弹幕归到被反应的那个镜头，不是它出现的那一格', () => {
  const items = [{ time: 11.5, text: '哈哈哈哈哈' }] // 11.5 秒发出，反应的是 9.7 秒那一格
  const b = alignToCuts(items, [10], { duration: 30 })
  assert.equal(b[0].count, 1) // 归到 [0,10)
  assert.equal(b[1].count, 0)
  assert.equal(b[0].items[0].reactAt, 9.7)
})

test('alignToCuts：延迟可关掉，等于按原时间归格', () => {
  const items = [{ time: 11.5, text: 'x' }]
  const b = alignToCuts(items, [10], { duration: 30, delaySec: 0 })
  assert.equal(b[1].count, 1)
})

test('alignToCuts：票数与时间戳对得上', () => {
  const items = [
    { time: 2, text: 'a' },
    { time: 3, text: 'b' },
    { time: 12, text: 'c' },
    { time: 25, text: 'd' },
  ]
  const b = alignToCuts(items, [10, 20], { duration: 30 })
  assert.equal(b.reduce((n, x) => n + x.count, 0), 4)
  assert.equal(b[0].count, 2) // 2 和 3 秒发出 → 反应 0.2/1.2，都在第一格
  assert.equal(b[1].count, 1) // 12 秒 → 10.2
  assert.equal(b[2].count, 1) // 25 秒 → 23.2
})

test('alignToCuts：超长的弹幕算进最后一格并记账，不静默丢', () => {
  const items = [{ time: 100, text: 'late' }]
  const b = alignToCuts(items, [10], { duration: 30 })
  const total = b.reduce((n, x) => n + x.count, 0)
  assert.equal(total, 1)
  assert.equal(b[b.length - 1].count, 1)
  assert.equal(b.dropped, 0)
})

test('alignToCuts：坏时间戳计进 dropped', () => {
  const items = [{ time: 'x', text: 'bad' }, { text: 'no-time' }, { time: 5, text: 'ok' }]
  const b = alignToCuts(items, [10], { duration: 30 })
  assert.equal(b.dropped, 2)
  assert.equal(b.reduce((n, x) => n + x.count, 0), 1)
})

test('alignToCuts：空输入返回空桶而不是崩', () => {
  assert.deepEqual(alignToCuts([], [], {}).length, 0)
  assert.deepEqual(alignToCuts(null, null, {}).length, 0)
})

// ── 5. 密度条 ────────────────────────────────────────────
test('densityBars：热的那格字高，冷的那格是空格', () => {
  const buckets = [
    { index: 0, start: 0, end: 10, count: 0, items: [] },
    { index: 1, start: 10, end: 20, count: 10, items: [] },
  ]
  const s = densityBars(buckets, { width: 2 })
  assert.equal(s.length, 2)
  assert.equal(s[0], BAR_CHARS[0])
  assert.equal(s[1], BAR_CHARS[BAR_CHARS.length - 1])
})

test('densityBars：宽度固定，超过镜数时按等分合并（票数不丢）', () => {
  const buckets = Array.from({ length: 40 }, (_, i) => ({ index: i, start: i, end: i + 1, count: 1, items: [] }))
  const s = densityBars(buckets, { width: 20 })
  assert.equal(s.length, 20)
  assert.equal(densityBars(buckets, { width: 5 }).length, 5)
})

test('densityBars：全零返回全空格，空输入返回空串', () => {
  const buckets = [{ index: 0, start: 0, end: 10, count: 0, items: [] }]
  assert.equal(densityBars(buckets, { width: 4 }).trim(), '')
  assert.equal(densityBars([], {}), '')
})

// ── 6. 峰位 ──────────────────────────────────────────────
test('peakShots：按票数降序，带时间窗与代表弹幕', () => {
  const b = alignToCuts(
    [
      { time: 12, text: '笑死' },
      { time: 13, text: '哈哈哈哈' },
      { time: 2, text: '来了' },
    ],
    [10],
    { duration: 30 },
  )
  const p = peakShots(b, { n: 2, keepEach: 2 })
  assert.equal(p.length, 2)
  assert.equal(p[0].count, 2)
  // 12/13 秒发出的「笑死/哈哈哈哈」反应的是 10.2、11.2 那一格，所以热的是第二格不是第一格
  assert.equal(p[0].start, 10)
  assert.ok(p[0].samples.length === 2)
  assert.equal(p[0].at, '0:10.0–0:30.0')
  assert.equal(p[1].count, 1)
  assert.equal(p[1].start, 0)
})

test('peakShots：n/top 被夹住，空输入返回空数组', () => {
  assert.deepEqual(peakShots([], { n: 3 }), [])
  const b = alignToCuts([{ time: 5, text: 'a' }], [], { duration: 10 })
  assert.equal(peakShots(b, { n: 999 }).length, 1)
})

test('fmt：秒转 m:ss.s', () => {
  assert.equal(fmt(0), '0:00.0')
  assert.equal(fmt(9.7), '0:09.7')
  assert.equal(fmt(125.25), '2:05.3') // toFixed(1) 会进位，别按截断想
  assert.equal(fmt(-3), '0:00.0')
})

// ── 7. 成品 ──────────────────────────────────────────────
test('summarize：有切点时用 cuts，带密度条与峰位', () => {
  const items = [
    { time: 2, text: 'a' },
    { time: 12, text: 'b' },
    { time: 13, text: 'c' },
  ]
  const r = summarize(items, [10, 20], { duration: 30, width: 3 })
  assert.equal(r.grid, 'cuts')
  assert.equal(r.delaySec, 1.8)
  assert.equal(r.shots.length, 3)
  assert.equal(r.total, 3)
  assert.equal(r.bars.length, 3)
  assert.equal(r.peaks[0].count, 2) // 12/13 秒都反应到 10~20 那格
})

test('summarize：没切点时退化成每 10 秒一格，仍能看密度', () => {
  const items = [{ time: 25, text: 'a' }]
  const r = summarize(items, null, { duration: 35 })
  assert.equal(r.grid, 'every-10s')
  assert.ok(r.shots.length >= 3)
  assert.equal(r.total, 1)
})

test('summarize：没切点也没 duration 时用最后一帧弹幕兜底', () => {
  const r = summarize([{ time: 25, text: 'a' }], [], {})
  assert.equal(r.grid, 'every-10s')
  assert.ok(r.shots.length >= 2)
})

test('summarize：空弹幕不崩', () => {
  const r = summarize([], [10], { duration: 20 })
  assert.equal(r.total, 0)
  assert.equal(r.peaks.length, 0)
  assert.equal(r.bars.trim(), '')
})

// ── 8. 产品接线（不能只有 lib 在自嗨）────────────────────
test('产品接线：bili_danmaku 真的调了 alignDanmaku，并暴露 cuts/align/delay', () => {
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(src, /from '\.\/lib\/danmaku-align\.mjs'/, 'index.js 没 import danmaku-align')
  assert.match(src, /alignDanmaku\(items, cuts \?\? \[\]/, 'bili_danmaku 没把弹幕交给 alignDanmaku')
  assert.match(src, /alignDanmaku/, 'index.js 里没有 alignDanmaku 调用')
  // 三个新参数必须在 bili_danmaku 的参数表里
  const block = src.slice(src.indexOf("name: 'bili_danmaku'"), src.indexOf("name: 'bili_crawl'"))
  for (const k of ['cuts', 'align', 'delay']) {
    assert.ok(block.includes(`${k}:`) || block.includes(`${k}: {`), `bili_danmaku 缺参数 ${k}`)
  }
})
