import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { emptyShown, normalizeShown, loadShown, saveShown, addShown, recentShown, suppressShown, makeShownStore } from '../lib/shown.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const tmp = mkdtempSync(join(tmpdir(), 'bili-shown-'))
const f = join(tmp, 'shown.json')
const BV = (n) => 'BV1' + String(n).padStart(9, '0') // 12 位：BV + 10

test('空/坏数据规整不抛', () => {
  assert.deepEqual(emptyShown(), { rounds: [] })
  assert.deepEqual(normalizeShown(null), { rounds: [] })
  assert.deepEqual(normalizeShown({ rounds: [{ ts: 1, bvids: [BV(1), 'bad', BV(1)] }] }), { rounds: [{ ts: 1, bvids: [BV(1)] }] })
  assert.deepEqual(normalizeShown('x'), { rounds: [] })
})

test('文件不存在时 loadShown 给空', () => {
  assert.deepEqual(loadShown(join(tmp, 'nope.json')), { rounds: [] })
})

test('addShown 追加一轮、去重、丢坏 BV', () => {
  const d = addShown(emptyShown(), [BV(2), 'junk', BV(2), BV(1)], { now: 1000 })
  assert.equal(d.rounds.length, 1)
  assert.equal(d.rounds[0].ts, 1000)
  assert.deepEqual(d.rounds[0].bvids, [BV(2), BV(1)])
})

test('addShown 没有合法 BV 时原样返回', () => {
  const d = addShown(emptyShown(), ['junk', '', null])
  assert.deepEqual(d, { rounds: [] })
})

test('addShown 只保留最近 maxRounds 轮', () => {
  let d = emptyShown()
  for (let i = 0; i < 8; i++) d = addShown(d, [BV(i + 1)], { maxRounds: 5 })
  assert.equal(d.rounds.length, 5)
  assert.equal(d.rounds[0].bvids[0], BV(4))
  assert.equal(d.rounds[4].bvids[0], BV(8))
})

test('recentShown 只看最近 N 轮', () => {
  let d = emptyShown()
  d = addShown(d, [BV(1)])
  d = addShown(d, [BV(2)])
  d = addShown(d, [BV(3)])
  assert.deepEqual([...recentShown(d, { rounds: 2 })].sort(), [BV(2), BV(3)].sort())
  assert.equal(recentShown(d, { rounds: 0 }).size, 0)
  assert.equal(recentShown(emptyShown()).size, 0)
})

test('suppressShown 剔掉最近出现过的', () => {
  const d = addShown(emptyShown(), [BV(1), BV(2)])
  const items = [BV(1), BV(2), BV(3), BV(4), BV(5), BV(6), BV(7)].map((bvid) => ({ bvid }))
  const r = suppressShown(items, d)
  assert.equal(r.dropped, 2)
  assert.equal(r.keptCount, 5)
  assert.deepEqual(r.kept.map((x) => x.bvid), [BV(3), BV(4), BV(5), BV(6), BV(7)])
})

test('suppressShown 剔到不足保底时整批保留并说明', () => {
  const d = addShown(emptyShown(), [BV(1), BV(2), BV(3)])
  const items = [BV(1), BV(2), BV(3), BV(4)].map((bvid) => ({ bvid }))
  const r = suppressShown(items, d, { floor: 5 })
  assert.equal(r.dropped, 0)
  assert.equal(r.kept.length, 4)
  assert.ok(r.note.includes('保底'))
  assert.equal(r.wouldDrop, 3)
})

test('makeShownStore record/recent/suppress 落盘一致', () => {
  const file = join(tmp, 'store.json')
  const st = makeShownStore({ file, rounds: 2, now: () => 5000 })
  const rec = st.record([BV(1), BV(2)])
  assert.equal(rec.ok, true)
  assert.equal(rec.rounds, 1)
  st.record([BV(3)])
  assert.ok(st.recent().has(BV(1)) && st.recent().has(BV(3)))
  assert.equal(st.recent(1).has(BV(1)), false)
  const items = [BV(1), BV(2), BV(3), BV(4), BV(5), BV(6), BV(7), BV(8)].map((bvid) => ({ bvid }))
  const r = st.suppress(items)
  assert.equal(r.dropped, 3)
  const disk = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(disk.rounds.length, 2)
  assert.equal(disk.rounds[0].ts, 5000)
})

test('saveShown 写出后 loadShown 读回', () => {
  const file = join(tmp, 'roundtrip.json')
  const d = addShown(emptyShown(), [BV(9)], { now: 7 })
  assert.equal(saveShown(file, d), true)
  assert.deepEqual(loadShown(file), d)
})

test('坏文件 loadShown 不炸', () => {
  const file = join(tmp, 'bad.json')
  writeFileSync(file, '{not json', 'utf8')
  assert.deepEqual(loadShown(file), { rounds: [] })
})

test('接线：discover 引 shown 并调用 applyShownDedup', () => {
  const src = readFileSync(join(ROOT, 'lib/ops/discover.mjs'), 'utf8')
  assert.ok(src.includes("from '../shown.mjs'"))
  assert.ok(src.includes('function applyShownDedup('))
  assert.ok(src.includes('return applyShownDedup(applyProbeOverlay(out))'))
})

test('接线：index.js 传 shownFile，config 有 shownRounds', () => {
  const idx = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.ok(idx.includes("shownFile: join(paths.dir, 'shown.json')"))
  const cfg = readFileSync(join(ROOT, 'lib/config.mjs'), 'utf8')
  assert.ok(cfg.includes('shownRounds: 5'))
  assert.ok(cfg.includes('c.shownRounds = clampInt(c.shownRounds, 0, 50'))
})

test.after(() => rmSync(tmp, { recursive: true, force: true }))
