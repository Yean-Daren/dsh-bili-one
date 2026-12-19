// 「更多电子榨菜」（矩阵 :270）—— 余粮池按互动率续片
// 覆盖：纯函数（more-pool.mjs）、bili_recommend 接线（discover.mjs + index.js）
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  MORE_MAX, POOL_CAP, MORE_TAKE_DEFAULT, MORE_TAKE_MAX,
  rateOf, mergePool, pickMore,
} from '../lib/more-pool.mjs'
import { readFeedCache, writeFeedCache } from '../lib/refresh.mjs'
import { registerDiscover } from '../lib/ops/discover.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..')
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8')

function tmpFeed() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-more-'))
  return { stateFile: path.join(dir, 'refresh.json'), cacheFile: path.join(dir, 'feed-cache.json') }
}
function card(bvid, like = 0, coin = 0, fav = 0) {
  return { bvid, title: bvid, pct: { like, coin, fav } }
}
function makeTools({ feed, hidden = [], feedItems = [] } = {}) {
  const tools = {}
  registerDiscover({
    tool: (d) => { tools[d.name] = d },
    mcpReady: async () => ({ ok: false, why: 'no-mcp' }),
    call: async () => ({ ok: false, why: 'no-mcp' }),
    harvest: () => {},
    cfgGet: () => ({ candMinViews: 0, interests: [] }),
    trimArrays: (x) => x,
    getJson: async () => ({ ok: true, data: { item: feedItems } }),
    readCred: () => ({}),
    annotate: () => {},
    seenOf: () => null,
    feed,
    hiddenOf: (bvids) => bvids.map(String).filter((b) => hidden.includes(b)),
  })
  return tools
}
const rawItem = (bvid, like) => ({
  bvid, title: bvid, owner: { name: 'UP' },
  stat: { view: 1000, like, coin: 0, favorite: 0 }, duration: 60, pubdate: 1,
})

test('常量：片单上限 30 / 池上限 200 / 默认 3 / 最多 10', () => {
  assert.equal(MORE_MAX, 30)
  assert.equal(POOL_CAP, 200)
  assert.equal(MORE_TAKE_DEFAULT, 3)
  assert.equal(MORE_TAKE_MAX, 10)
})

test('rateOf：币×2 + 藏×2 + 赞；缺 pct 当 0；字符串数字也认', () => {
  assert.equal(rateOf(card('A', 1, 2, 3)), 1 + 4 + 6)
  assert.equal(rateOf({ bvid: 'B' }), 0)
  assert.equal(rateOf({ bvid: 'C', pct: { like: '5', coin: '1', fav: '0.5' } }), 5 + 2 + 1)
  assert.equal(rateOf(null), 0)
})

test('mergePool：fresh 优先、同 bvid 取先出现的、无 bvid 丢弃、按 cap 截断', () => {
  const fresh = [card('A', 1), card('B', 1)]
  const prev = [card('B', 99), card('C', 1), { title: 'no bvid' }]
  const m = mergePool(fresh, prev)
  assert.deepEqual(m.map((c) => c.bvid), ['A', 'B', 'C'])
  assert.equal(m[1].pct.like, 1, '同 bvid 取 fresh')
  assert.equal(mergePool(fresh, prev, 2).length, 2)
  assert.deepEqual(mergePool(null, undefined), [])
})

test('pickMore：排除集、按互动率降序、同分保持原序、left = 其余可选', () => {
  const pool = [card('L', 1), card('C', 2), card('H', 9), card('D', 2), card('X', 100)]
  const r = pickMore({ pool, exclude: ['H', 'X'], n: 2 })
  assert.deepEqual(r.picked.map((c) => c.bvid), ['C', 'D'])
  assert.equal(r.left, 1)
  const tie = pickMore({ pool: [card('P', 2), card('Q', 2)], exclude: new Set(), n: 2 })
  assert.deepEqual(tie.picked.map((c) => c.bvid), ['P', 'Q'])
})

test('pickMore：n 夹在 1..10；池内重复 bvid 只算一次；非数组池不炸', () => {
  const pool = [card('A', 1), card('A', 1), card('B', 2)]
  assert.equal(pickMore({ pool, n: 99 }).picked.length, 2)
  assert.equal(pickMore({ pool, n: 0 }).picked.length, 2, 'n=0 视为缺省(3)，池里只剩 2 条')
  assert.equal(pickMore({ pool, n: -5 }).picked.length, 1)
  assert.equal(pickMore({ pool, n: 'abc' }).picked.length, 2, '缺省 3 但池里只剩 2 条')
  assert.deepEqual(pickMore({ pool: null, n: 3 }), { picked: [], left: 0 })
})

test('接线断言：discover.mjs 的 more 分支、写盘 morePool、剥掉 morePool、补 pct', () => {
  const src = read('lib/ops/discover.mjs')
  assert.ok(src.includes("if (args.more === true) return applyProbeOverlay(moreFromPool(args))"), 'execute 先认 more（探针 overlay 包在外层）')
  assert.ok(/writeFeedCache\(feed\.cacheFile, \{ ts: now, result: \{ \.\.\.res, morePool: pool \} \}\)/.test(src), '把余粮池写进缓存')
  assert.ok(src.includes('pct: engagementPct(it.stat)'), '直连映射补互动率')
  assert.ok(src.includes("const { morePool: _mp, ...rest } = cached.result"), '命中缓存不把余粮池吐给模型')
  assert.ok(src.includes("const { morePool: _mp, ...rest } = nextResult"), 'more 返回也不吐 morePool')
  assert.ok(src.includes("const r = pickMore({ pool, exclude, n })"), 'more 走 pickMore')
  assert.ok(src.includes("hiddenOf(pool.map"), 'more 也排 hidden')
  const idx = read('index.js')
  assert.ok(idx.includes('moreFromPool') || idx.includes("feed: { stateFile") || idx.includes("cacheFile"), 'feed 由 index.js 注入')
})

test('没接片单缓存：诚实说用不了', () => {
  const tools = makeTools({})
  const r = tools.bili_recommend.execute({ more: true })
  return r.then((x) => {
    assert.equal(x.ok, false)
    assert.ok(x.why.includes('没接片单缓存'))
  })
})

test('没缓存：提示先刷一批', async () => {
  const tools = makeTools({ feed: tmpFeed() })
  const r = await tools.bili_recommend.execute({ more: true })
  assert.equal(r.ok, false)
  assert.ok(r.why.includes('还没有片单'))
})

test('more 真跑：从余粮池按互动率续 2 条，带 more:true，写回缓存，不吐 morePool', async () => {
  const feed = tmpFeed()
  const main = [card('M1', 1), card('M2', 1)]
  const pool = [...main, card('P1', 10), card('P2', 5, 1, 0), card('P3', 1), card('P4', 0, 0, 2)]
  writeFeedCache(feed.cacheFile, { ts: 111, result: { ok: true, videos: main, count: 2, morePool: pool } })
  const tools = makeTools({ feed })
  const r = await tools.bili_recommend.execute({ more: true, n: 2 })
  assert.equal(r.ok, true)
  assert.equal(r.more, true)
  // P2: 5+2=7（coin×2）；P1: 10；P4: fav 2 → 4；P3: 1
  assert.deepEqual(r.added.map((v) => v.bvid), ['P1', 'P2'])
  assert.ok(r.added.every((v) => v.more === true))
  assert.equal(r.left, 2)
  assert.equal(r.count, 4)
  assert.equal(r.moreCount, 2)
  assert.deepEqual(r.videos.map((v) => v.bvid), ['M1', 'M2', 'P1', 'P2'])
  assert.equal('morePool' in r, false, '返回体不吐 morePool')
  const c = readFeedCache(feed.cacheFile)
  assert.equal(c.result.videos.length, 4)
  assert.equal(c.result.morePool.length, 6, '池子 6 条原样保留')
  assert.equal(c.ts, 111, '从池里捞不刷新 ts')

  // 第二次续：main 里的 P1/P2 已经被排除，接着捞 P4、P3
  const r2 = await tools.bili_recommend.execute({ more: true, n: 2 })
  assert.deepEqual(r2.added.map((v) => v.bvid), ['P4', 'P3'])
  assert.equal(r2.moreCount, 4)
  // 池子干了
  const r3 = await tools.bili_recommend.execute({ more: true })
  assert.equal(r3.ok, false)
  assert.ok(r3.why.includes('池子掏空了'))
})

test('more 也排 hidden（dismiss/无感不进续片）', async () => {
  const feed = tmpFeed()
  writeFeedCache(feed.cacheFile, {
    ts: 1,
    result: { ok: true, videos: [card('M1')], morePool: [card('M1'), card('P1', 9), card('P2', 1)] },
  })
  const tools = makeTools({ feed, hidden: ['P1'] })
  const r = await tools.bili_recommend.execute({ more: true, n: 3 })
  assert.equal(r.ok, true)
  assert.deepEqual(r.added.map((v) => v.bvid), ['P2'])
  assert.equal(r.left, 0)
})

test('片单到 30 条就停手', async () => {
  const feed = tmpFeed()
  const main = Array.from({ length: MORE_MAX }, (_, i) => card('V' + i))
  writeFeedCache(feed.cacheFile, { ts: 1, result: { ok: true, videos: main, morePool: [card('Z', 9)] } })
  const tools = makeTools({ feed })
  const r = await tools.bili_recommend.execute({ more: true, n: 1 })
  assert.equal(r.ok, false)
  assert.ok(r.why.includes('已经 30 条了'))
})

test('真跑 bili_recommend：首次刷新把原始候选（过滤前）写进 morePool，并补 pct；缓存命中不吐 morePool', async () => {
  const feed = tmpFeed()
  const tools = makeTools({
    feed,
    feedItems: [rawItem('R1', 100), rawItem('R2', 300), rawItem('R3', 50)],
    hidden: ['R2'],
  })
  const r = await tools.bili_recommend.execute({ refresh: true })
  assert.equal(r.ok, true)
  assert.deepEqual(r.videos.map((v) => v.bvid), ['R1', 'R3'])
  assert.equal('morePool' in r, false)
  const c = readFeedCache(feed.cacheFile)
  assert.equal(c.result.morePool.length, 3, '余粮池是过滤前的 3 条')
  const r1 = c.result.morePool.find((v) => v.bvid === 'R1')
  assert.deepEqual(r1.pct, { like: 10, coin: 0, fav: 0 })
  // 缓存命中（0-3h 不重拉）
  const r2 = await tools.bili_recommend.execute({})
  assert.equal(r2.cached, true)
  assert.equal('morePool' in r2, false)
  // 续片：main=[R1,R3]，余粮池里剩 R2 但 R2 是 hidden → 池子干了
  const r3 = await tools.bili_recommend.execute({ more: true })
  assert.equal(r3.ok, false)
  assert.ok(r3.why.includes('池子掏空了'))
})
