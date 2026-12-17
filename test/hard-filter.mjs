import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { hardFilter, REPLAY_RE } from '../lib/pool.mjs'

const mk = (o = {}) => ({ bvid: 'BV1xxxxxxxxx', title: '标题', author: 'UP', duration: 300, play: 10000, ...o })

test('硬过滤：minMinutes 剔除过短', () => {
  const r = hardFilter([mk({ duration: 60 }), mk({ duration: 600 })], { minMinutes: 5 })
  assert.equal(r.keptCount, 1)
  assert.equal(r.dropped.dur, 1)
})

test('硬过滤：maxMinutes 剔除过长', () => {
  const r = hardFilter([mk({ duration: 3600 }), mk({ duration: 300 })], { maxMinutes: 30 })
  assert.equal(r.keptCount, 1)
  assert.equal(r.dropped.dur, 1)
})

test('硬过滤：minPlay 剔除低播放（含 stat.view 形态）', () => {
  const r = hardFilter([mk({ play: 5 }), mk({ play: undefined, stat: { view: 9000 } })], { minPlay: 1000 })
  assert.equal(r.keptCount, 1)
  assert.equal(r.dropped.lowPlay, 1)
})

test('硬过滤：默认剔除充电专属，allowCharging 保留', () => {
  const list = [mk({ isCharge: true }), mk({ is_charge: true }), mk()]
  assert.equal(hardFilter(list).keptCount, 1)
  assert.equal(hardFilter(list).dropped.charge, 2)
  assert.equal(hardFilter(list, { allowCharging: true }).keptCount, 3)
})

test('硬过滤：默认剔除直播回放（标题/作者），allowReplay 保留', () => {
  const list = [mk({ title: '直播回放 2026' }), mk({ author: '录播存档' }), mk()]
  const r = hardFilter(list)
  assert.equal(r.keptCount, 1)
  assert.equal(r.dropped.replay, 2)
  assert.equal(hardFilter(list, { allowReplay: true }).keptCount, 3)
  assert.ok(REPLAY_RE.test('直播切片'))
})

test('硬过滤：无参数时原样全保留、不改原条目', () => {
  const a = mk()
  const r = hardFilter([a])
  assert.equal(r.keptCount, 1)
  assert.equal(r.droppedTotal, 0)
  assert.equal(r.kept[0], a)
})

test('硬过滤：非数组输入返回空结果', () => {
  assert.equal(hardFilter(null).keptCount, 0)
  assert.equal(hardFilter(undefined).droppedTotal, 0)
})

test('硬过滤：droppedTotal 等于分项之和', () => {
  const r = hardFilter([mk({ duration: 10 }), mk({ play: 1 }), mk({ isCharge: true })], { minMinutes: 5, minPlay: 100 })
  assert.equal(r.droppedTotal, r.dropped.dur + r.dropped.charge + r.dropped.replay + r.dropped.lowPlay)
  assert.equal(r.droppedTotal, 3)
})

test('接线断言：discover 的 bili_recommend 真调用 hardFilter 且有参数', () => {
  const src = readFileSync(new URL('../lib/ops/discover.mjs', import.meta.url), 'utf8')
  assert.ok(src.includes('hardFilter('), 'discover 应调用 hardFilter')
  assert.ok(src.includes('minMinutes'), 'bili_recommend 应有 minMinutes 参数')
  assert.ok(src.includes('allowReplay'), 'bili_recommend 应有 allowReplay 参数')
  assert.ok(src.includes('filtered: filteredInfo'), '应回显 filtered 统计')
})
