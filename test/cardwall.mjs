import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { dayOf, groupByDay, cardOf } from '../lib/cardwall.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = readFileSync(join(root, 'client.js'), 'utf8')

test('dayOf：watched_at 前缀', () => {
  assert.equal(dayOf({ watched_at: '2026-12-18 09:00:00' }), '2026-12-18')
})

test('dayOf：watchedAt / seen / date / view_at 兜底', () => {
  assert.equal(dayOf({ watchedAt: '2026-12-17T10:00:00' }), '2026-12-17')
  assert.equal(dayOf({ seen: '2026-12-16' }), '2026-12-16')
  assert.equal(dayOf({ date: '2026-12-15' }), '2026-12-15')
  assert.equal(dayOf({ view_at: 1797000000 }), '')
})

test('dayOf：无字段 / 空 / 非对象 → 空串', () => {
  assert.equal(dayOf({}), '')
  assert.equal(dayOf(null), '')
  assert.equal(dayOf(undefined), '')
})

test('dayOf：带前缀文本也能抽出日期', () => {
  assert.equal(dayOf({ watched_at: '看于 2026-12-18 22:00' }), '2026-12-18')
})

test('groupByDay：按天分组且新→旧', () => {
  const g = groupByDay([
    { bvid: 'A', watched_at: '2026-12-17 10:00' },
    { bvid: 'B', watched_at: '2026-12-18 10:00' },
    { bvid: 'C', watched_at: '2026-12-18 12:00' },
  ])
  assert.deepEqual(g.map((x) => x.day), ['2026-12-18', '2026-12-17'])
  assert.equal(g[0].items.length, 2)
  assert.deepEqual(g[0].items.map((x) => x.bvid), ['B', 'C'])
})

test('groupByDay：组内保持原顺序', () => {
  const g = groupByDay([
    { bvid: 'C', watched_at: '2026-12-18 12:00' },
    { bvid: 'B', watched_at: '2026-12-18 10:00' },
  ])
  assert.deepEqual(g[0].items.map((x) => x.bvid), ['C', 'B'])
})

test('groupByDay：无日期归「更早」且排最后', () => {
  const g = groupByDay([
    { bvid: 'X' },
    { bvid: 'A', watched_at: '2026-12-18 10:00' },
  ])
  assert.equal(g[0].day, '2026-12-18')
  assert.equal(g[1].day, '')
  assert.equal(g[1].items[0].bvid, 'X')
})

test('groupByDay：坏输入当空表', () => {
  assert.deepEqual(groupByDay(null), [])
  assert.deepEqual(groupByDay([]), [])
  assert.deepEqual(groupByDay('x'), [])
})

test('cardOf：标题/链接/封面/meta', () => {
  const c = cardOf({ bvid: 'BV1xx', title: 'T', pic: 'P', badge: '未看', up: 'UP', duration_text: '1:23', watched_at: '2026-12-18' })
  assert.equal(c.href, 'https://www.bilibili.com/video/BV1xx')
  assert.equal(c.cover, 'P')
  assert.equal(c.title, 'T')
  assert.match(c.meta, /未看 · UP · 1:23 · 看于 2026-12-18/)
})

test('cardOf：缺字段兜底不抛', () => {
  const c = cardOf({})
  assert.equal(c.title, '(无标题)')
  assert.equal(c.href, '')
  assert.equal(c.cover, '')
  assert.equal(c.meta, '')
})

test('cardOf：空对象/undefined 不抛', () => {
  assert.equal(cardOf(null).title, '(无标题)')
  assert.equal(cardOf(undefined).title, '(无标题)')
})

test('接线：client.js 的 WatchTab 调 boGroupByDay 并按天渲染', () => {
  assert.match(src, /function boGroupByDay\(items\) \{/)
  assert.match(src, /boGroupByDay\(shown\)\.map\(\(g\) =>/)
  assert.match(src, /bo-wt-dayh/)
  assert.match(src, /className: "bo-wt-day"/)
})
