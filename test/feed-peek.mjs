/**
 * test/feed-peek.mjs —— 片单 SWR peek（矩阵 :274 后台重建）
 * node --test test/feed-peek.mjs
 * 注入 I/O：不碰文件、不联网；最后读 index.js 源码钉「产品真的接了 GET /feed」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { makeFeedPeek } from '../lib/feed-peek.mjs'
import { explainRefresh } from '../lib/refresh.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const NOW = 1_800_000_000_000

function makeFixture(opts = {}) {
  const calls = []
  const errors = []
  let cache = opts.cache ?? null
  let state = opts.state ?? { probedAt: 0, fullAt: 0 }
  const peek = makeFeedPeek({
    readCache: () => cache,
    loadState: () => state,
    explain: (s) => explainRefresh(s),
    now: () => NOW,
    rebuild: opts.rebuild ?? (async (a) => { calls.push(a); return { ok: true, videos: [{ bvid: 'BVFREE000001' }] } }),
    onError: (e) => errors.push(e),
  })
  return { peek, calls, errors, setCache: (c) => { cache = c }, setState: (s) => { state = s } }
}

test('peek=false：直接阻塞走 rebuild，不碰缓存', async () => {
  const f = makeFixture({ cache: { ts: NOW, result: { ok: true, videos: [{ bvid: 'BVOLD0000001' }] } } })
  const r = await f.peek.get({ page: 1, count: 20 })
  assert.deepEqual(r, { ok: true, videos: [{ bvid: 'BVFREE000001' }] })
  assert.equal(f.calls.length, 1)
  assert.deepEqual(f.calls[0], { page: 1, count: 20 })
})

test('peek=true 且无缓存：阻塞走 rebuild', async () => {
  const f = makeFixture()
  const r = await f.peek.get({ peek: true, page: 1, count: 20 })
  assert.equal(r.ok, true)
  assert.equal(r.cached, undefined)
  assert.equal(f.calls.length, 1)
})

test('peek=true 新鲜缓存（none）：立刻回缓存，不重建', async () => {
  const fresh = { probedAt: NOW - 10 * 60e3, fullAt: NOW - 10 * 60e3 }
  const f = makeFixture({ cache: { ts: NOW - 5 * 60e3, result: { ok: true, videos: [{ bvid: 'BVCACHE00001' }] } }, state: fresh })
  const r = await f.peek.get({ peek: true })
  assert.equal(r.cached, true)
  assert.equal(r.stale, false)
  assert.equal(r.revalidating, false)
  assert.equal(r.cacheAgeMs, 5 * 60e3)
  assert.deepEqual(r.refresh, { action: 'none', reason: 'none' })
  assert.equal(r.videos[0].bvid, 'BVCACHE00001')
  assert.equal(f.calls.length, 0)
})

test('peek=true 陈旧缓存（≥3h opened → probe）：立刻回缓存 + 后台重建一次', async () => {
  let release
  const gate = new Promise((res) => { release = res })
  const calls = []
  const p = makeFeedPeek({
    readCache: () => ({ ts: NOW - 4 * 3600e3, result: { ok: true, videos: [{ bvid: 'BVSTALE00001' }] } }),
    loadState: () => ({ probedAt: NOW - 4 * 3600e3, fullAt: NOW - 5 * 3600e3 }),
    explain: explainRefresh,
    now: () => NOW,
    rebuild: async (a) => { calls.push(a); await gate; return { ok: true } },
  })
  const r = await p.get({ peek: "1" })
  assert.equal(r.cached, true)
  assert.equal(r.stale, true)
  assert.equal(r.revalidating, true)
  assert.deepEqual(r.refresh, { action: 'probe', reason: 'open' })
  assert.equal(r.videos[0].bvid, 'BVSTALE00001')
  release()
  await p.getInflight()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].refresh, true)
  assert.equal(p.getInflight(), null, '跑完要清 inflight')
})

test('连续两次 peek 陈旧：同一时刻只重建一次', async () => {
  let release
  const gate = new Promise((res) => { release = res })
  const calls = []
  const p = makeFeedPeek({
    readCache: () => ({ ts: NOW - 30 * 3600e3, result: { ok: true } }),
    loadState: () => ({ probedAt: 0, fullAt: 0 }),
    explain: explainRefresh,
    now: () => NOW,
    rebuild: async (a) => { calls.push(a); await gate; return { ok: true } },
  })
  const a = await p.get({ peek: true })
  const b = await p.get({ peek: true })
  assert.equal(a.revalidating, true)
  assert.equal(b.revalidating, true)
  assert.equal(calls.length, 1)
  release()
  await p.getInflight()
  assert.equal(calls.length, 1)
})

test('后台重建失败：onError 收到错误，不抛；inflight 清掉后可再触发', async () => {
  let fail = true
  const calls = []
  const errs = []
  const p = makeFeedPeek({
    readCache: () => ({ ts: NOW - 30 * 3600e3, result: { ok: true } }),
    loadState: () => ({ probedAt: 0, fullAt: 0 }),
    explain: explainRefresh,
    now: () => NOW,
    rebuild: async (a) => { calls.push(a); if (fail) throw new Error('boom'); return { ok: true } },
    onError: (e) => errs.push(e),
  })
  await p.get({ peek: true })
  await p.getInflight()
  assert.equal(errs.length, 1)
  assert.match(errs[0].message, /boom/)
  assert.equal(p.getInflight(), null)
  fail = false
  await p.get({ peek: true })
  await p.getInflight()
  assert.equal(calls.length, 2)
})

test('explain 收到的 opened 恒为 true（peek 就是「打开面板」）', async () => {
  let seen
  const p = makeFeedPeek({
    readCache: () => ({ ts: NOW - 4 * 3600e3, result: { ok: true } }),
    loadState: () => ({ probedAt: NOW - 4 * 3600e3, fullAt: NOW - 5 * 3600e3 }),
    explain: (s) => { seen = s; return { action: 'probe', reason: 'open' } },
    now: () => NOW,
    rebuild: async () => ({ ok: true }),
  })
  await p.get({ peek: true })
  assert.equal(seen.opened, true)
  assert.equal(seen.now, NOW)
  await p.getInflight()
})

test('产品接线：index.js import makeFeedPeek / 建 feedPeek 单例 / 挂 GET /feed 路由', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(src, /import\s*\{\s*makeFeedPeek\s*\}\s*from\s*'\.\/lib\/feed-peek\.mjs'/)
  assert.match(src, /import\s*\{\s*readFeedCache,\s*loadRefreshState,\s*explainRefresh\s*\}\s*from\s*'\.\/lib\/refresh\.mjs'/)
  assert.match(src, /const feedPeek = makeFeedPeek\(\{/)
  assert.match(src, /'GET \/feed': route\('GET', '\/feed',/)
  assert.match(src, /sp\.get\('peek'\) === '1'/)
  assert.match(src, /const opened = sp\.get\('opened'\) === '1' \|\| sp\.get\('opened'\) === 'true'/)
  assert.match(src, /return feedPeek\.get\(\{ peek, opened, page, count \}\)/)
})
