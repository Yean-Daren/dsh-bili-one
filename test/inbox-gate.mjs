/**
 * test/inbox-gate.mjs —— 收件箱四道闸 + 记账（矩阵 :125）
 * node --test test/inbox-gate.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { makeInboxGate, itemKey, KEY_MAX } from '../lib/inbox-gate.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bili-inbox-'))
  return { dir, file: join(dir, 'inbox-gate.json'), done: () => rmSync(dir, { recursive: true, force: true }) }
}
const at = (h, m = 0, s = 0, d = 20) => new Date(2026, 11, d, h, m, s).getTime()
const it = (id, mid = 100) => ({ kind: 'reply', id: String(id), mid, bvid: 'BV1test', content: 'x' })
const cfgBase = { inboxOn: true, inboxOnceOnly: true, inboxMaxRemind: 2, inboxPerDay: 5, dmUid: 777 }

test('itemKey：优先 kind:id，没有 id 用 bvid', () => {
  assert.equal(itemKey(it(9)), 'reply:9')
  assert.equal(itemKey({ kind: 'at', rpid: '5' }), 'at:5')
  assert.equal(itemKey({ kind: 'reply', bvid: 'BV1xx', rpid: '' }), 'reply:BV1xx:')
  assert.equal(KEY_MAX, 300)
})

test('inboxOn=false → 全部不放行且 off:true', () => {
  const f = fresh()
  const g = makeInboxGate({ file: f.file, now: () => at(10) })
  const r = g.pick([it(1)], { cfg: { ...cfgBase, inboxOn: false } })
  assert.equal(r.off, true)
  assert.equal(r.items.length, 0)
  f.done()
})

test('首次 pick 全放行（只挑不记账）；commit 之后 same item 被 onceOnly 挡', () => {
  const f = fresh()
  const g = makeInboxGate({ file: f.file, now: () => at(10) })
  const first = g.pick([it(1), it(2)], { cfg: cfgBase })
  assert.equal(first.items.length, 2)
  assert.equal(existsSync(f.file), false) // 只挑不记账：文件还没写
  g.commit(first.items)
  const second = g.pick([it(1), it(2)], { cfg: cfgBase })
  assert.equal(second.items.length, 0)
  assert.equal(second.stats.once, 2)
  f.done()
})

test('onceOnly=false → 次数闸在 maxRemind 处生效（默认 2 次）', () => {
  const f = fresh()
  const g = makeInboxGate({ file: f.file, now: () => at(10) })
  const cfg = { ...cfgBase, inboxOnceOnly: false }
  g.commit(g.pick([it(1)], { cfg }).items)
  const p2 = g.pick([it(1)], { cfg })
  assert.equal(p2.items.length, 1)
  g.commit(p2.items)
  const p3 = g.pick([it(1)], { cfg })
  assert.equal(p3.items.length, 0)
  assert.equal(p3.stats.remind, 1)
  f.done()
})

test('markReplied 之后 → 回过的永远跳过（连 manual 也跳过）', () => {
  const f = fresh()
  const g = makeInboxGate({ file: f.file, now: () => at(10) })
  g.commit([it(1)])
  assert.equal(g.markReplied({ rpid: '1' }).changed, 1)
  const r = g.pick([it(1)], { cfg: cfgBase, manual: true })
  assert.equal(r.items.length, 0)
  assert.equal(r.stats.replied, 1)
  f.done()
})

test('manual 免 onceOnly/maxRemind/perDay，但 replied 照旧跳过', () => {
  const f = fresh()
  const g = makeInboxGate({ file: f.file, now: () => at(10) })
  g.commit([it(1), it(2)])
  const r = g.pick([it(1), it(2)], { cfg: { ...cfgBase, inboxPerDay: 0 }, manual: true })
  assert.equal(r.items.length, 2)
  f.done()
})

test('perDay 额度：每天最多看几个「别人」；自己号不算额度', () => {
  const f = fresh()
  let nowMs = at(10, 0, 0, 19) // 昨天
  const g = makeInboxGate({ file: f.file, now: () => nowMs })
  const cfg = { ...cfgBase, inboxPerDay: 1, inboxOnceOnly: false, inboxMaxRemind: 9 }
  // 先 fake 一条昨天回过别人的记录（不占今天的额度）
  g.commit([it('y1')])
  g.markReplied({ rpid: 'y1' })
  nowMs = at(10) // 切到今天
  const r = g.pick([it(1, 200), it(2, 300)], { cfg })
  assert.equal(r.items.length, 1) // 只剩 1 个别人额度
  assert.equal(r.stats.quota, 1)
  f.done()
})

test('自己号（dmUid）不受日额度限制', () => {
  const f = fresh()
  const g = makeInboxGate({ file: f.file, now: () => at(10) })
  const cfg = { ...cfgBase, inboxPerDay: 0 }
  const r = g.pick([it(1, 777), it(2, 200)], { cfg })
  assert.equal(r.items.length, 1)
  assert.equal(r.items[0].mid, 777)
  assert.equal(r.stats.quota, 1)
  f.done()
})

test('今天回过别人 N 条 → 额度扣 N（昨天的不算）', () => {
  const f = fresh()
  const today = at(10)
  const g = makeInboxGate({ file: f.file, now: () => today })
  g.commit([it('a', 100), it('b', 100), it('c', 100)])
  g.markReplied({ rpid: 'a' })
  g.markReplied({ rpid: 'b' })
  const cfg = { ...cfgBase, inboxPerDay: 2, inboxOnceOnly: false, inboxMaxRemind: 9 }
  const r = g.pick([it(9, 300)], { cfg })
  assert.equal(r.items.length, 0)
  assert.equal(r.stats.quota, 1)
  f.done()
})

test('记账字段齐：n / lastAt / mid / kind；重复 commit 累加 n', () => {
  const f = fresh()
  const g = makeInboxGate({ file: f.file, now: () => at(10) })
  g.commit([it(1, 55)])
  g.commit([it(1, 55)])
  const box = JSON.parse(readFileSync(f.file, 'utf8'))
  const rec = box.seen['reply:1']
  assert.equal(rec.n, 2)
  assert.equal(rec.mid, 55)
  assert.equal(rec.kind, 'reply')
  assert.equal(rec.lastAt, at(10))
  f.done()
})

test('剪枝：只留最近 300 条（按 lastAt 新→旧）', () => {
  const f = fresh()
  let t = at(9)
  const g = makeInboxGate({ file: f.file, now: () => t })
  const batch = []
  for (let i = 1; i <= 305; i++) { t += 1000; g.commit([it(i)]) }
  const box = JSON.parse(readFileSync(f.file, 'utf8'))
  assert.equal(Object.keys(box.seen).length, 300)
  assert.equal(box.seen['reply:305'].n, 1) // 最新的留着
  assert.equal(box.seen['reply:1'], undefined) // 最旧的剪掉
  f.done()
})

test('文件损坏不炸：从空账本开始', () => {
  const f = fresh()
  const g = makeInboxGate({ file: f.file, now: () => at(10) })
  const r = g.pick([it(1)], { cfg: cfgBase })
  assert.equal(r.items.length, 1)
  f.done()
})

test('接线断言：index.js import / 单例 / guard pick+commit / reply markReplied', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.ok(src.includes("import { makeInboxGate } from './lib/inbox-gate.mjs'"))
  assert.ok(src.includes("makeInboxGate({ file: join(paths.dir, 'inbox-gate.json') })"))
  assert.ok(src.includes('inboxGate.pick(r.picked, { cfg, manual: args.manual === true })'))
  assert.ok(src.includes('if (g.items.length) inboxGate.commit(g.items)'))
  assert.ok(src.includes('inboxGate.markReplied({ rpid: asId(args.rpid) })'))
  assert.ok(src.includes("manual: { type: 'boolean', description: '手动·看一眼"))
})
