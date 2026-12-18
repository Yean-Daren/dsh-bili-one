// /watched 服务端分页 + state×tier 正交筛选（矩阵 §5 第 104 行）
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const { buildWatchedRows, filterWatched, watchedPage, watchedQuery, DEFAULT_LIMIT, MAX_LIMIT } = await import('../lib/watched.mjs')
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const idx = fs.readFileSync(path.join(root, 'index.js'), 'utf8')

const seen = {
  bvs: { BV1AAAAAAAAA: '2026-12-10', BV1BBBBBBBBB: '2026-12-12', BV1CCCCCCCCC: '2026-12-11' },
  comments: [{ bv: 'BV1BBBBBBBBB', rpid: '1', text: '这条讲得实在', at: '2026-12-12T10:00:00Z' }],
}
const cred = {
  items: {
    BV1AAAAAAAAA: { verdict: 'trust', at: '2026-12-10T08:00:00Z', title: 'A 片', why: '' },
    BV1BBBBBBBBB: { verdict: 'doubt', at: '2026-12-12T09:00:00Z', title: 'B 片', why: '语速异常' },
    BV1CCCCCCCCC: { verdict: 'untrust', at: '2026-12-11T09:00:00Z', title: 'C 片', why: '' },
  },
}
const state = {
  tripledMap: { BV1CCCCCCCCC: ['like', 'coin'] },
  tripleLog: [{ bvid: 'BV1CCCCCCCCC', mode: 'like', at: '2026-12-11T12:00:00Z' }],
}

test('三本账合并：seen + comments + 三连 + 可信度', () => {
  const rows = buildWatchedRows({ seen, cred, state })
  assert.equal(rows.length, 3)
  const by = Object.fromEntries(rows.map((r) => [r.bvid, r]))
  assert.equal(by.BV1AAAAAAAAA.state, 'watched')
  assert.equal(by.BV1AAAAAAAAA.tier, 'trust')
  assert.equal(by.BV1AAAAAAAAA.watchedAt, '2026-12-10')
  assert.equal(by.BV1AAAAAAAAA.title, 'A 片')
  assert.equal(by.BV1BBBBBBBBB.state, 'commented')
  assert.equal(by.BV1BBBBBBBBB.tier, 'doubt')
  assert.equal(by.BV1BBBBBBBBB.why, '这条讲得实在')
  assert.equal(by.BV1CCCCCCCCC.state, 'tripled')
  assert.equal(by.BV1CCCCCCCCC.tier, 'untrust')
  assert.deepEqual(by.BV1CCCCCCCCC.triple, ['like', 'coin'])
})

test('没被评估过的 BV：tier=unknown', () => {
  const rows = buildWatchedRows({ seen: { bvs: { BV1ZZZZZZZZZ: '2026-12-01' } } })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].tier, 'unknown')
  assert.equal(rows[0].state, 'watched')
})

test('commented 优先于 tripled（同一 BV 两个都中）', () => {
  const rows = buildWatchedRows({
    seen: { bvs: { BV1BBBBBBBBB: '2026-12-12' }, comments: [{ bv: 'BV1BBBBBBBBB', text: 'x' }] },
    state: { tripledMap: { BV1BBBBBBBBB: ['like'] } },
  })
  assert.equal(rows[0].state, 'commented')
})

test('只出现在 credibility / tripleLog 的 BV 也进表', () => {
  const rows = buildWatchedRows({
    seen: { bvs: {} },
    cred: { items: { BV1CCCCCCCCC: { verdict: 'trust', at: '2026-12-01T00:00:00Z' } } },
    state: { tripleLog: [{ bvid: 'BV1DDDDDDDDD', mode: 'like', at: '2026-12-02T00:00:00Z' }] },
  })
  assert.deepEqual(rows.map((r) => r.bvid).sort(), ['BV1CCCCCCCCC', 'BV1DDDDDDDDD'])
  assert.equal(rows.find((r) => r.bvid === 'BV1DDDDDDDDD').state, 'tripled')
})

test('坏输入不抛：全空 / null / 缺字段', () => {
  assert.deepEqual(buildWatchedRows(), [])
  assert.deepEqual(buildWatchedRows({ seen: null, cred: 5, state: 'x' }), [])
  assert.deepEqual(filterWatched(null, { state: 'watched' }), [])
  const p = watchedPage(null)
  assert.equal(p.ok, true)
  assert.equal(p.total, 0)
  assert.deepEqual(p.rows, [])
})

test('排序：按时间倒序（watchedAt 优先）', () => {
  const rows = buildWatchedRows({ seen, cred, state })
  assert.deepEqual(rows.map((r) => r.bvid), ['BV1BBBBBBBBB', 'BV1CCCCCCCCC', 'BV1AAAAAAAAA'])
})

test('state 轴单独筛', () => {
  const rows = buildWatchedRows({ seen, cred, state })
  assert.deepEqual(filterWatched(rows, { state: 'commented' }).map((r) => r.bvid), ['BV1BBBBBBBBB'])
  assert.equal(filterWatched(rows, { state: 'tripled' }).length, 1)
  assert.equal(filterWatched(rows, { state: 'watched' }).length, 1)
})

test('tier 轴单独筛', () => {
  const rows = buildWatchedRows({ seen, cred, state })
  assert.deepEqual(filterWatched(rows, { tier: 'doubt' }).map((r) => r.bvid), ['BV1BBBBBBBBB'])
  assert.equal(filterWatched(rows, { tier: 'trust' }).length, 1)
  assert.equal(filterWatched(rows, { tier: 'unknown' }).length, 0)
})

test('两轴叠加（正交）：state+tier 同时给 = AND', () => {
  const rows = buildWatchedRows({ seen, cred, state })
  assert.equal(filterWatched(rows, { state: 'commented', tier: 'doubt' }).length, 1)
  assert.equal(filterWatched(rows, { state: 'commented', tier: 'trust' }).length, 0)
  assert.equal(filterWatched(rows, { state: 'watched', tier: 'trust' }).length, 1)
})

test('分页在筛选之后：total 是筛后的总数', () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ bvid: 'BV' + String(i).padStart(10, '0'), state: i < 5 ? 'watched' : 'tripled', tier: i < 3 ? 'trust' : 'doubt', watchedAt: '2026-12-0' + (9 - (i % 9)), at: '' }))
  const p1 = watchedPage(rows, { limit: 4, offset: 0 })
  assert.equal(p1.total, 12)
  assert.equal(p1.rows.length, 4)
  assert.equal(p1.offset, 0)
  assert.equal(p1.limit, 4)
  const p2 = watchedPage(rows, { limit: 4, offset: 4 })
  assert.equal(p2.rows.length, 4)
  assert.notEqual(p2.rows[0].bvid, p1.rows[0].bvid)
  const p3 = watchedPage(rows, { limit: 4, offset: 20 })
  assert.equal(p3.rows.length, 0)
  assert.equal(p3.total, 12)
  const f = watchedPage(rows, { state: 'watched', limit: 2 })
  assert.equal(f.total, 5)
  assert.equal(f.rows.length, 2)
})

test('limit/offset 夹取：默认 60、上限 200、offset 负值归零', () => {
  assert.equal(DEFAULT_LIMIT, 60)
  assert.equal(MAX_LIMIT, 200)
  const p = watchedPage([], { limit: 9999, offset: -5 })
  assert.equal(p.limit, 200)
  assert.equal(p.offset, 0)
  assert.equal(watchedPage([], { limit: 0 }).limit, 60)
  assert.equal(watchedPage([], { limit: 'abc' }).limit, 60)
})

test('watchedQuery 解析查询串', () => {
  const q = watchedQuery('state=tripled&tier=doubt&limit=10&offset=3')
  assert.deepEqual(q, { state: 'tripled', tier: 'doubt', offset: 3, limit: 10 })
  const d = watchedQuery('')
  assert.deepEqual(d, { state: '', tier: '', offset: 0, limit: 60 })
})

test('接线：index.js 有 GET /watched 路由并读三本账', () => {
  assert.match(idx, /'GET \/watched': route\('GET', '\/watched'/)
  assert.match(idx, /watchedPage\(buildWatchedRows\(\{ seen, cred, state \}\), query\)/)
  assert.match(idx, /loadSeen\(paths\.seenJson\)/)
  assert.match(idx, /readCredStore\(join\(paths\.dir, 'credibility\.json'\)\)/)
  assert.match(idx, /readJson\(paths\.state/)
  assert.match(idx, /import \{ buildWatchedRows, watchedPage, watchedQuery \} from '\.\/lib\/watched\.mjs'/)
})
