/**
 * dismiss = 永久负反馈（同时从普通推荐剔除）+ skip 窗口过滤（矩阵 :331）
 * 覆盖：纯函数（feedback.mjs）、存储（feedback-store.mjs）、bili_recommend 接线（discover.mjs + index.js）
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CHOICES,
  ALL_ACTIONS,
  foldFeedback,
  recentSkips,
  dismissedBvids,
  hiddenBvids,
} from '../lib/feedback.mjs'
import {
  feedbackFile,
  feedbackState,
  recordFeedback,
  hiddenFromFeedback,
} from '../lib/feedback-store.mjs'
import { registerDiscover } from '../lib/ops/discover.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..')
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8')
const DAY = 86400e3
const NOW = Date.parse('2026-12-19T04:00:00Z')

function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-dismiss-'))
  return feedbackFile(dir)
}

test('CHOICES 包含 dismiss，ALL_ACTIONS 包含 none', () => {
  assert.ok(CHOICES.includes('dismiss'))
  assert.ok(CHOICES.includes('skip'))
  assert.deepEqual(ALL_ACTIONS, [...CHOICES, 'none'])
})

test('foldFeedback：同 bvid 后写覆盖前写（dismiss 覆盖 skip；none 清掉 dismiss）', () => {
  const st = foldFeedback([
    { ts: 1, bvid: 'BV1skip', action: 'skip' },
    { ts: 2, bvid: 'BV1skip', action: 'dismiss' },
    { ts: 3, bvid: 'BV1none', action: 'dismiss' },
    { ts: 4, bvid: 'BV1none', action: 'none' },
  ])
  assert.equal(st.get('BV1skip').action, 'dismiss')
  assert.equal(st.has('BV1none'), false)
})

test('dismissedBvids：只返回 dismiss，不受时间窗口影响', () => {
  const st = foldFeedback([
    { ts: 1, bvid: 'BV1dis', action: 'dismiss' },
    { ts: 1, bvid: 'BV1skip', action: 'skip' },
    { ts: 1, bvid: 'BV1like', action: 'like' },
    { ts: 1, bvid: 'BV1dislike', action: 'dislike' },
  ])
  assert.deepEqual(dismissedBvids(st), ['BV1dis'])
})

test('hiddenBvids：skip 过窗口失效、窗口内保留；dismiss 永不过期', () => {
  const old = NOW - 30 * DAY
  const st = foldFeedback([
    { ts: old, bvid: 'BV1oldskip', action: 'skip' },
    { ts: NOW - 1 * DAY, bvid: 'BV1newskip', action: 'skip' },
    { ts: old, bvid: 'BV1dis', action: 'dismiss' },
  ])
  assert.deepEqual(recentSkips(st, { now: NOW, days: 14 }), ['BV1newskip'])
  const hid = hiddenBvids(st, { now: NOW, days: 14 })
  assert.ok(hid.includes('BV1newskip'))
  assert.ok(hid.includes('BV1dis'), 'dismiss 30 天后仍然隐藏')
  assert.ok(!hid.includes('BV1oldskip'), 'skip 过窗口失效')
})

test('recordFeedback：dismiss 可写；非法 action 报错文案含 dismiss；空/坏 bvid 拒绝', () => {
  const f = tmpFile()
  const r = recordFeedback(f, { bvid: 'BV1dis', action: 'dismiss', now: NOW })
  assert.deepEqual(r, { ok: true, bvid: 'BV1dis', action: 'dismiss' })
  const bad = recordFeedback(f, { bvid: 'BV1x', action: 'nope', now: NOW })
  assert.equal(bad.ok, false)
  assert.ok(bad.error.includes('dismiss'), bad.error)
  const bad2 = recordFeedback(f, { bvid: '', action: 'dismiss', now: NOW })
  assert.equal(bad2.ok, false)
})

test('feedbackState：返回 dismissed / hidden / dismissedTotal；skips 不含 dismiss', () => {
  const f = tmpFile()
  recordFeedback(f, { bvid: 'BV1dis', action: 'dismiss', now: NOW - 100 * DAY })
  recordFeedback(f, { bvid: 'BV1skip', action: 'skip', now: NOW - DAY })
  recordFeedback(f, { bvid: 'BV1like', action: 'like', now: NOW })
  const st = feedbackState(f, { now: NOW, days: 14 })
  assert.equal(st.ok, true)
  assert.deepEqual(st.dismissed, ['BV1dis'])
  assert.deepEqual(st.skips, ['BV1skip'])
  assert.ok(st.hidden.includes('BV1dis') && st.hidden.includes('BV1skip'))
  assert.equal(st.dismissedTotal, 1)
  assert.equal(st.skipsTotal, 1)
  assert.equal(st.state.BV1dis, 'dismiss')
})

test('hiddenFromFeedback：文件不存在/坏行都返回安全值（不阻断推荐）', () => {
  const missing = path.join(os.tmpdir(), 'bili-dismiss-missing-' + Date.now(), 'feedback.jsonl')
  assert.deepEqual(hiddenFromFeedback(missing), [])
  const f = tmpFile()
  fs.writeFileSync(f, '{bad json\n' + JSON.stringify({ ts: NOW, bvid: 'BV1dis', action: 'dismiss' }) + '\n', 'utf8')
  assert.deepEqual(hiddenFromFeedback(f, { now: NOW }), ['BV1dis'])
})

test('接线断言：index.js 导入 hiddenFromFeedback、registerDiscover 传 hiddenOf、文案含 dismiss', () => {
  const idx = read('index.js')
  assert.ok(idx.includes("import { feedbackFile, feedbackState, recordFeedback, hiddenFromFeedback } from './lib/feedback-store.mjs'"))
  assert.ok(idx.includes('hiddenOf: (bvids) => {'))
  assert.ok(idx.includes('new Set(hiddenFromFeedback(feedbackFile(dir)))'))
  assert.ok(idx.includes('dismiss=永久负反馈'))
  assert.ok(idx.includes('dismiss 永久不再推这条（无窗口）'))
})

test('接线断言：discover.mjs 接收 hiddenOf 并在 skipSeen 之后、打标之前过滤', () => {
  const d = read('lib/ops/discover.mjs')
  assert.ok(d.includes('seenOf, feed, hiddenOf, probeOverlay, axisNode, upsOf, shownFile })'))
  assert.ok(d.includes("if (typeof hiddenOf === 'function')"))
  assert.ok(d.includes('hiddenNote = { dropped: curH.length - kept.length, kept: kept.length }'))
  assert.ok(d.includes('...(hiddenNote ? { hidden: hiddenNote } : {})'))
  const iSeen = d.indexOf('skipSeen: skipNote')
  const iHidden = d.indexOf('if (typeof hiddenOf')
  const iMark = d.indexOf('防回音室标记')
  assert.ok(iHidden > 0 && iMark > 0 && iHidden < iMark, 'hidden 过滤要在打标之前')
  assert.ok(iSeen > 0, 'skipSeen 存在')
})

test('真跑 bili_recommend：dismiss 与窗口内 skip 都被剔除，正常视频保留', async () => {
  const f = tmpFile()
  recordFeedback(f, { bvid: 'BV1DISMISS', action: 'dismiss', now: NOW - 200 * DAY })
  recordFeedback(f, { bvid: 'BV1SKIP', action: 'skip', now: NOW - DAY })
  const tools = {}
  registerDiscover({
    tool: (d) => { tools[d.name] = d },
    mcpReady: async () => ({ ok: false, why: 'no-mcp' }),
    call: async () => ({ ok: false, why: 'no-mcp' }),
    harvest: () => {},
    cfgGet: () => ({ candMinViews: 0, interests: [] }),
    trimArrays: (x) => x,
    getJson: async () => ({
      ok: true,
      data: {
        item: [
          { bvid: 'BV1DISMISS', title: 'dismissed', owner: { name: 'UP' }, stat: { view: 1 }, duration: 60, pubdate: 1 },
          { bvid: 'BV1SKIP', title: 'skipped', owner: { name: 'UP' }, stat: { view: 1 }, duration: 60, pubdate: 1 },
          { bvid: 'BV1OK1', title: 'ok1', owner: { name: 'UP' }, stat: { view: 1 }, duration: 60, pubdate: 1 },
          { bvid: 'BV1OK2', title: 'ok2', owner: { name: 'UP' }, stat: { view: 1 }, duration: 60, pubdate: 1 },
        ],
      },
    }),
    readCred: () => ({}),
    annotate: () => {},
    seenOf: () => null,
    hiddenOf: (bvids) => {
      const hid = new Set(hiddenFromFeedback(f, { now: NOW }))
      return bvids.map(String).filter((b) => hid.has(b))
    },
  })
  assert.ok(tools.bili_recommend, 'bili_recommend 已注册')
  const r = await tools.bili_recommend.execute({ size: 5 })
  assert.equal(r.ok, true)
  assert.deepEqual(r.videos.map((v) => v.bvid), ['BV1OK1', 'BV1OK2'])
  assert.deepEqual(r.hidden, { dropped: 2, kept: 2 })
})

test('真跑 bili_recommend：全部被 dismiss 时诚实返回空列表 + hidden 说明', async () => {
  const f = tmpFile()
  recordFeedback(f, { bvid: 'BV1A', action: 'dismiss', now: NOW })
  const tools = {}
  registerDiscover({
    tool: (d) => { tools[d.name] = d },
    mcpReady: async () => ({ ok: false, why: 'no-mcp' }),
    call: async () => ({ ok: false, why: 'no-mcp' }),
    harvest: () => {},
    cfgGet: () => ({ candMinViews: 0, interests: [] }),
    trimArrays: (x) => x,
    getJson: async () => ({ ok: true, data: { item: [{ bvid: 'BV1A', title: 'a', owner: { name: 'UP' }, stat: { view: 1 }, duration: 60, pubdate: 1 }] } }),
    readCred: () => ({}),
    annotate: () => {},
    seenOf: () => null,
    hiddenOf: (bvids) => bvids.filter((b) => b === 'BV1A'),
  })
  const r = await tools.bili_recommend.execute({ size: 5 })
  assert.equal(r.ok, true)
  assert.deepEqual(r.videos, [])
  assert.deepEqual(r.hidden, { dropped: 1, kept: 0 })
})

test('真跑 bili_recommend：负反馈过滤失败不砸推荐（hiddenOf 抛错）', async () => {
  const tools = {}
  registerDiscover({
    tool: (d) => { tools[d.name] = d },
    mcpReady: async () => ({ ok: false, why: 'no-mcp' }),
    call: async () => ({ ok: false, why: 'no-mcp' }),
    harvest: () => {},
    cfgGet: () => ({ candMinViews: 0, interests: [] }),
    trimArrays: (x) => x,
    getJson: async () => ({ ok: true, data: { item: [{ bvid: 'BV1X', title: 'x', owner: { name: 'UP' }, stat: { view: 1 }, duration: 60, pubdate: 1 }] } }),
    readCred: () => ({}),
    annotate: () => {},
    seenOf: () => null,
    hiddenOf: () => { throw new Error('boom') },
  })
  const r = await tools.bili_recommend.execute({ size: 5 })
  assert.equal(r.ok, true)
  assert.equal(r.videos.length, 1)
  assert.equal(r.hidden, undefined)
})
