import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { planMixSlots, normSearchVideo, mergeMixSlots } from '../lib/search-mix.mjs'
import { orderSlotsFor } from '../lib/pool.mjs'
import { searchVideos } from '../lib/bili.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const read = (p) => readFileSync(join(HERE, p), 'utf8')

test('planMixSlots：空关键词返回 []', () => {
  assert.deepEqual(planMixSlots(''), [])
  assert.deepEqual(planMixSlots('   '), [])
  assert.deepEqual(planMixSlots(undefined), [])
})

test('planMixSlots：无 related → 单槽 totalrank', () => {
  const p = planMixSlots('摄影', { related: [], hour: 0 })
  assert.equal(p.length, 1)
  assert.equal(p[0].term, '摄影')
  assert.equal(p[0].order, 'totalrank')
})

test('planMixSlots：带 related → 末槽 pubdate（顺序槽混血）', () => {
  const p = planMixSlots('摄影', { related: ['器材', '后期'], hour: 0 })
  assert.equal(p.length, 2)
  assert.equal(p[0].term, '摄影')
  assert.equal(p[0].order, 'totalrank')
  assert.equal(p[1].order, 'pubdate')
  assert.equal(p[1].term, '器材')
})

test('planMixSlots：第 3 个词按小时轮换', () => {
  const a = planMixSlots('摄影', { related: ['器材', '后期'], hour: 0 })
  const b = planMixSlots('摄影', { related: ['器材', '后期'], hour: 1 })
  assert.notEqual(a[1].term, b[1].term)
  assert.deepEqual(orderSlotsFor(a.length), a.map((x) => x.order))
})

test('planMixSlots：related 传字符串也能用，且去重去自身', () => {
  const p = planMixSlots('摄影', { related: '摄影, 器材，器材 后期', hour: 0 })
  assert.equal(p.length, 2)
  assert.equal(p[1].term, '器材')
})

test('planMixSlots：hour 为负也安全（termsOf 里取绝对值/取模）', () => {
  const p = planMixSlots('摄影', { related: ['器材', '后期'], hour: -1 })
  assert.equal(p.length, 2)
  assert.ok(p[1].term === '器材' || p[1].term === '后期')
})

test('normSearchVideo：去 HTML 标签、保留 mid', () => {
  const v = normSearchVideo({ bvid: 'BV1', title: '<em class="keyword">摄影</em>入门', author: 'UP', mid: 42, play: 100, pubdate: 1700000000, duration: '10:00', tag: '器材' })
  assert.deepEqual(v, { bvid: 'BV1', title: '摄影入门', author: 'UP', mid: 42, play: 100, pubdate: 1700000000, duration: '10:00', tag: '器材' })
})

test('mergeMixSlots：交错合并、按 bvid 去重、截断 num', () => {
  const slots = [
    { term: 'a', order: 'totalrank', videos: [{ bvid: 'B1' }, { bvid: 'B2' }, { bvid: 'B3' }] },
    { term: 'b', order: 'pubdate', videos: [{ bvid: 'B2' }, { bvid: 'B4' }] },
  ]
  const r = mergeMixSlots(slots, 10)
  assert.deepEqual(r.videos.map((v) => v.bvid), ['B1', 'B2', 'B4', 'B3']) // 槽内第 0 位先交错：B1→B2→(B2重)→B4→B3
  assert.deepEqual(r.stats, [{ term: 'a', order: 'totalrank', got: 3 }, { term: 'b', order: 'pubdate', got: 2 }])
  assert.equal(mergeMixSlots(slots, 2).videos.length, 2)
})

test('mergeMixSlots：无 bvid 用 title 当键，空槽不炸', () => {
  const r = mergeMixSlots([{ term: 'a', order: 'totalrank', videos: [{ title: 'T' }, { title: 'T' }] }, { term: 'b', order: 'pubdate', videos: [] }], 5)
  assert.equal(r.videos.length, 1)
  assert.equal(r.videos[0].title, 'T')
})

test('searchVideos：signed 路带着 order 进签名参数', async () => {
  const calls = []
  const api = { get: async (path, params) => { calls.push({ path, params }); return { result: [{ bvid: 'BV1', title: 'x' }] } } }
  const r = await searchVideos('摄影', { cred: { ok: true }, order: 'click', api })
  assert.equal(r.ok, true)
  assert.equal(r.via, 'signed')
  assert.equal(calls[0].params.order, 'click')
})

test('searchVideos：order 缺省回退 totalrank', async () => {
  const calls = []
  const api = { get: async (path, params) => { calls.push(params); return { result: [{ bvid: 'BV1' }] } } }
  await searchVideos('摄影', { cred: { ok: true }, api })
  assert.equal(calls[0].order, 'totalrank')
})

test('接线断言：index.js 引用 search-mix 且 bili_search 有 mix/related', () => {
  const idx = read('../index.js')
  assert.match(idx, /from '\.\/lib\/search-mix\.mjs'/)
  assert.match(idx, /planMixSlots\(kw, \{ related: args\.related/)
  assert.match(idx, /mergeMixSlots\(slots, num\)/)
  assert.match(idx, /mix: \{ type: 'boolean'/)
  assert.match(idx, /related: \{ type: 'array'/)
})

test('接线断言：search-mix.mjs 真调用 orderSlotsFor 与 termsOf', () => {
  const mix = read('../lib/search-mix.mjs')
  assert.match(mix, /termsOf\(axis, hour, maxTerms\)/)
  assert.match(mix, /orderSlotsFor\(terms\.length\)/)
  const bili = read('../lib/bili.mjs')
  assert.match(bili, /search_type: type, keyword, page: '1', order: String\(order \|\| 'totalrank'\)/)
  assert.match(bili, /new URLSearchParams\(\{ keyword, search_type: type, page: '1', order: String\(order \|\| 'totalrank'\) \}\)/)
})
