import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { EVERGREEN_AFTER_DAYS, isFreshness, freshnessWindow, freshScoreWindow, decideFreshness, freshCountOf } from '../lib/freshness.mjs'
import { WEIGHTS, rankCandidates } from '../lib/pool.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const read = (p) => readFileSync(join(HERE, p), 'utf8')
const nowSec = () => Math.floor(Date.now() / 1000)

test('常量 90 天', () => assert.equal(EVERGREEN_AFTER_DAYS, 90))

test('isFreshness 只认 news / evergreen', () => {
  assert.equal(isFreshness('news'), true)
  assert.equal(isFreshness('evergreen'), true)
  assert.equal(isFreshness('NEWS'), false)
  assert.equal(isFreshness(''), false)
  assert.equal(isFreshness(undefined), false)
})

test('freshnessWindow：news 默认 14，evergreen 不限', () => {
  assert.equal(freshnessWindow('news'), 14)
  assert.equal(freshnessWindow('news', 7), 7)
  assert.equal(freshnessWindow('news', 0), 14)
  assert.equal(freshnessWindow('evergreen'), 0)
  assert.equal(freshnessWindow('evergreen', 7), 0)
})

test('freshScoreWindow：evergreen 用 365 天软衰减', () => {
  assert.equal(freshScoreWindow('evergreen'), 365)
  assert.equal(freshScoreWindow('news'), 14)
  assert.equal(freshScoreWindow('news', 30), 30)
})

test('decideFreshness：空输入 → news', () => {
  const r = decideFreshness([])
  assert.equal(r.freshness, 'news')
  assert.equal(r.medianAge, 0)
  assert.match(r.reason, /没有合格条目/)
})

test('decideFreshness：中位数 >90 天 → evergreen', () => {
  const r = decideFreshness([200, 300, 400, 500])
  assert.equal(r.freshness, 'evergreen')
  assert.equal(r.medianAge, 400)
})

test('decideFreshness：中位数 <=90 → news', () => {
  const r = decideFreshness([1, 5, 10, 20, 30])
  assert.equal(r.freshness, 'news')
  assert.equal(r.medianAge, 10)
})

test('decideFreshness：近两周 >=2 条新内容不判常青（防回音室）', () => {
  const r = decideFreshness([1, 3, 200, 300, 400], { freshCount: 2 })
  assert.equal(r.freshness, 'news')
  assert.match(r.reason, /近两周有 2 条新内容/)
})

test('decideFreshness：非数值与 Infinity 被丢弃', () => {
  const r = decideFreshness([NaN, null, 'x', 100, 200, Infinity])
  assert.equal(r.freshness, 'evergreen')
  assert.equal(r.medianAge, 200)
})

test('freshCountOf：只数近 days 天有 pubdate 的条目', () => {
  const now = nowSec()
  const items = [{ pubdate: now - 3600 }, { pubdate: now - 5 * 86400 }, { pubdate: now - 20 * 86400 }, { pubdate: 0 }, {}]
  assert.equal(freshCountOf(items, 14, now * 1000), 2)
  assert.equal(freshCountOf(items, 30, now * 1000), 3)
  assert.equal(freshCountOf([], 14, now * 1000), 0)
})

test('WEIGHTS 两套各自合计 1.00', () => {
  for (const mode of ['news', 'evergreen']) {
    const sum = Object.values(WEIGHTS[mode]).reduce((a, b) => a + b, 0)
    assert.ok(Math.abs(sum - 1) < 1e-9, `${mode} 合计 ${sum}`)
  }
  assert.ok(WEIGHTS.evergreen.fresh < WEIGHTS.news.fresh)
  assert.ok(WEIGHTS.evergreen.niche > WEIGHTS.news.niche)
  assert.ok(WEIGHTS.evergreen.play > WEIGHTS.news.play)
})

test('rankCandidates：evergreen 模式下老片 fresh 分不归零', () => {
  const now = nowSec()
  const it = { bvid: 'BV1', title: '老片', pubdate: now - 100 * 86400, stat: { view: 10000, like: 500, coin: 200, favorite: 100, danmaku: 50 } }
  const n = rankCandidates([{ ...it }], { freshness: 'news' })[0]
  const e = rankCandidates([{ ...it }], { freshness: 'evergreen' })[0]
  assert.equal(n._why.fresh, 0)
  assert.ok(e._why.fresh > 0)
  assert.equal(e._why.weights.freshness, 'evergreen')
  assert.equal(n._why.weights.freshness, 'news')
})

test('discover 接线：import 与参数断言', () => {
  const src = read('../lib/ops/discover.mjs')
  assert.match(src, /from '\.\.\/freshness\.mjs'/)
  assert.match(src, /freshness: \{ type: 'string'/)
  assert.match(src, /decideFreshness\(ages, \{ freshCount: freshCountOf\(list, 14\) \}\)/)
  assert.match(src, /rankCandidates\(list, \{ interests, tagDf, total: list\.length, freshness: freshMode/)
  assert.match(src, /freshness: \{ mode: freshMode/)
})
