// 三档刷新（0-3h 缓存 / 打开面板≥3h 探 / ≥6h 自动探 / ≥24h 全量）+ 片单缓存 + bili_recommend 接线
// 吸收自 dsh-bili-jar docs/ups-and-refresh.md §2/§5；矩阵 §5 「三档刷新」「片单缓存」两条。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const { decideRefresh, explainRefresh, applyRefresh, loadRefreshState, saveRefreshState, readFeedCache, writeFeedCache,
  OPEN_AFTER_MS, AUTO_AFTER_MS, FULL_AFTER_MS } = await import('../lib/refresh.mjs')
const { registerDiscover } = await import('../lib/ops/discover.mjs')

const H = 3600e3
function tmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-refresh-'))
  return { dir, stateFile: path.join(dir, 'refresh.json'), cacheFile: path.join(dir, 'feed-cache.json') }
}

test('常量：3h / 6h / 24h', () => {
  assert.equal(OPEN_AFTER_MS, 3 * H)
  assert.equal(AUTO_AFTER_MS, 6 * H)
  assert.equal(FULL_AFTER_MS, 24 * H)
})

test('冷态（!fullAt）→ full，reason=cold', () => {
  assert.equal(decideRefresh({ now: 1e12, probedAt: 0, fullAt: 0, opened: false }), 'full')
  assert.deepEqual(explainRefresh({ now: 1e12, probedAt: 0, fullAt: 0, opened: false }), { action: 'full', reason: 'cold' })
})

test('≥24h → full，reason=age；23.9h 不满', () => {
  const now = 100 * H
  assert.equal(decideRefresh({ now, probedAt: now - H, fullAt: now - 24 * H, opened: false }), 'full')
  assert.deepEqual(explainRefresh({ now, probedAt: now - H, fullAt: now - 24 * H, opened: false }), { action: 'full', reason: 'age' })
  assert.notEqual(decideRefresh({ now, probedAt: now - H, fullAt: now - 24 * H + 1, opened: false }), 'full')
})

test('opened 且距 probedAt≥3h → probe，reason=open；2.9h 不探', () => {
  const now = 100 * H
  assert.deepEqual(explainRefresh({ now, probedAt: now - 3 * H, fullAt: now - H, opened: true }), { action: 'probe', reason: 'open' })
  assert.equal(decideRefresh({ now, probedAt: now - 3 * H + 1, fullAt: now - H, opened: true }), 'none')
})

test('未 opened：≥6h → probe，reason=auto；5.9h 不探', () => {
  const now = 100 * H
  assert.deepEqual(explainRefresh({ now, probedAt: now - 6 * H, fullAt: now - H, opened: false }), { action: 'probe', reason: 'auto' })
  assert.equal(decideRefresh({ now, probedAt: now - 6 * H + 1, fullAt: now - H, opened: false }), 'none')
})

test('applyRefresh：full 两个时间戳都清零；probe 只动 probedAt；none 原样', () => {
  const now = 500 * H
  const st = { probedAt: 1, fullAt: 2 }
  assert.deepEqual(applyRefresh(st, 'full', now), { probedAt: now, fullAt: now })
  assert.deepEqual(applyRefresh(st, 'probe', now), { probedAt: now, fullAt: 2 })
  assert.deepEqual(applyRefresh(st, 'none', now), { probedAt: 1, fullAt: 2 })
  assert.deepEqual(st, { probedAt: 1, fullAt: 2 }, '不改入参')
  assert.deepEqual(applyRefresh(null, 'none', now), { probedAt: 0, fullAt: 0 })
})

test('状态读写：roundtrip + 坏文件回落冷态 + 缺文件回落冷态', () => {
  const { stateFile } = tmp()
  assert.deepEqual(loadRefreshState(stateFile), { probedAt: 0, fullAt: 0 })
  assert.equal(saveRefreshState(stateFile, { probedAt: 111, fullAt: 222 }), true)
  assert.deepEqual(loadRefreshState(stateFile), { probedAt: 111, fullAt: 222 })
  fs.writeFileSync(stateFile, '{bad json')
  assert.deepEqual(loadRefreshState(stateFile), { probedAt: 0, fullAt: 0 })
  assert.equal(fs.existsSync(stateFile + '.tmp-' + process.pid), false, 'tmp 文件不残留')
})

test('片单缓存读写：缺文件 null；写完可读回；坏 JSON null', () => {
  const { cacheFile } = tmp()
  assert.equal(readFeedCache(cacheFile), null)
  assert.equal(writeFeedCache(cacheFile, { ts: 42, result: { ok: true, videos: [{ bvid: 'BV1' }] } }), true)
  const c = readFeedCache(cacheFile)
  assert.equal(c.ts, 42)
  assert.deepEqual(c.result.videos, [{ bvid: 'BV1' }])
  fs.writeFileSync(cacheFile, 'null')
  assert.equal(readFeedCache(cacheFile), null)
  assert.equal(writeFeedCache(cacheFile, { ts: 1, result: null }), true)
  assert.equal(readFeedCache(cacheFile), null, 'result=null 视为无缓存')
})

// ── 产品接线：真跑 registerDiscover 的 bili_recommend ──
function makeDiscover(opts = {}) {
  const tools = {}
  const calls = { getJson: 0 }
  let direct = () => ({ ok: true, data: { item: [{ bvid: 'BV1test', title: '测试视频', owner: { name: 'UP' }, stat: { view: 100 }, duration: 60, pubdate: Math.floor(Date.now() / 1000), pic: 'http://x/1.jpg' }] } })
  registerDiscover({
    tool: (d) => { tools[d.name] = d },
    mcpReady: async () => ({ ok: false, why: 'no-mcp' }),
    call: async () => ({ ok: false, why: 'no-mcp' }),
    harvest: () => {},
    cfgGet: () => ({ candMinViews: 0, interests: [] }),
    trimArrays: (x) => x,
    getJson: async (...a) => { calls.getJson++; return direct(...a) },
    readCred: () => ({}),
    annotate: () => {},
    seenOf: () => null,
    feed: opts.feed,
  })
  return { tools, calls, setDirect: (fn) => { direct = fn } }
}

test('接线：第一次冷态取流并写缓存；第二次命中缓存不重拉', async () => {
  const { stateFile, cacheFile } = tmp()
  const { tools, calls } = makeDiscover({ feed: { stateFile, cacheFile } })
  assert.ok(tools.bili_recommend, 'bili_recommend 已注册')
  assert.ok(tools.bili_recommend.parameters.opened, 'opened 参数存在')
  assert.ok(tools.bili_recommend.parameters.refresh, 'refresh 参数存在')
  const r1 = await tools.bili_recommend.execute({ size: 5 })
  assert.equal(r1.ok, true)
  assert.equal(r1.videos.length, 1)
  assert.deepEqual(r1.refresh, { action: 'full', reason: 'cold' })
  assert.equal(calls.getJson, 1)
  const r2 = await tools.bili_recommend.execute({ size: 5 })
  assert.equal(r2.cached, true)
  assert.equal(r2.stale, undefined)
  assert.equal(r2.videos[0].bvid, 'BV1test')
  assert.equal(calls.getJson, 1, '缓存命中不重拉')
  const c = readFeedCache(cacheFile)
  assert.equal(c.result.ok, true)
  const st = loadRefreshState(stateFile)
  assert.ok(st.probedAt > 0 && st.fullAt > 0, '状态落盘')
})

test('接线：refresh:true 强制重拉；cache:false 跳过缓存仍写', async () => {
  const { stateFile, cacheFile } = tmp()
  const { tools, calls } = makeDiscover({ feed: { stateFile, cacheFile } })
  await tools.bili_recommend.execute({})
  assert.equal(calls.getJson, 1)
  const r = await tools.bili_recommend.execute({ refresh: true })
  assert.equal(calls.getJson, 2)
  assert.deepEqual(r.refresh, { action: 'full', reason: 'forced' })
  await tools.bili_recommend.execute({ cache: false })
  assert.equal(calls.getJson, 3)
})

test('接线：opened 档 —— 距探测 4h 带 opened=true 会重拉，不带就吃缓存', async () => {
  const { stateFile, cacheFile } = tmp()
  const now = Date.now()
  saveRefreshState(stateFile, { probedAt: now - 4 * H, fullAt: now - 5 * H })
  writeFeedCache(cacheFile, { ts: now - 4 * H, result: { ok: true, videos: [{ bvid: 'old' }] } })
  const { tools, calls } = makeDiscover({ feed: { stateFile, cacheFile } })
  const r1 = await tools.bili_recommend.execute({ })
  assert.equal(r1.cached, true)
  assert.equal(calls.getJson, 0)
  const r2 = await tools.bili_recommend.execute({ opened: true })
  assert.equal(calls.getJson, 1)
  assert.equal(r2.cached, undefined)
  assert.deepEqual(r2.refresh, { action: 'probe', reason: 'open' })
})

test('接线：取流失败且已有缓存 → 返回 stale 缓存 + failed 原因；取流失败且无缓存 → 原样失败', async () => {
  const { stateFile, cacheFile } = tmp()
  const { tools, setDirect } = makeDiscover({ feed: { stateFile, cacheFile } })
  await tools.bili_recommend.execute({})
  setDirect(() => ({ ok: false, why: '412' }))
  const r = await tools.bili_recommend.execute({ refresh: true })
  assert.equal(r.ok, true, '有缓存时降级给旧片')
  assert.equal(r.cached, true)
  assert.equal(r.stale, true)
  assert.ok(/412/.test(r.refresh.failed || ''), '失败原因带回来')

  const t2 = tmp()
  const d2 = makeDiscover({ feed: { stateFile: t2.stateFile, cacheFile: t2.cacheFile } })
  d2.setDirect(() => ({ ok: false, why: '412' }))
  const r2 = await d2.tools.bili_recommend.execute({})
  assert.equal(r2.ok, false)
  assert.ok(/直连失败/.test(r2.why || ''))
})

test('接线：不传 feed 时行为原样（不碰缓存/状态）', async () => {
  const { tools, calls } = makeDiscover({ feed: undefined })
  const r = await tools.bili_recommend.execute({})
  assert.equal(r.ok, true)
  assert.equal(r.cached, undefined)
  assert.equal(r.refresh, undefined)
  assert.equal(calls.getJson, 1)
})

test('产品接线断言：discover 真的 import 了 refresh.mjs 并包了 recommendWithFeed；index 传了 feed', () => {
  const root = path.resolve(import.meta.dirname, '..')
  const disc = fs.readFileSync(path.join(root, 'lib/ops/discover.mjs'), 'utf8')
  assert.ok(disc.includes("from '../refresh.mjs'"), 'discover import refresh')
  assert.ok(disc.includes('recommendWithFeed(args, async (onRaw) =>'), 'execute 被 recommendWithFeed 包住（onRaw 回调供余粮池）')
  assert.ok(disc.includes('loadRefreshState(feed.stateFile)'), '读状态')
  assert.ok(disc.includes('readFeedCache(feed.cacheFile)'), '读缓存')
  const idx = fs.readFileSync(path.join(root, 'index.js'), 'utf8')
  assert.ok(idx.includes("stateFile: join(paths.dir, 'refresh.json')"), 'index 状态文件')
  assert.ok(idx.includes("cacheFile: join(paths.dir, 'feed-cache.json')"), 'index 缓存文件')
})
