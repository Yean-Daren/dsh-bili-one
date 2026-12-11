/**
 * test/tile-limit.mjs —— 分批拼图限额（矩阵 §5.2 P2 nuko）
 * node --test test/tile-limit.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { planTiles, checkSheet } from '../lib/tile-limit.mjs'

// —— planTiles：整除/不整除/丢弃 ——

test('整除：36 帧 9 格 4 张正好铺满', () => {
  const r = planTiles(36)
  assert.deepEqual(r.sheets, [9, 9, 9, 9])
  assert.equal(r.dropped, 0)
})

test('不整除：20 帧 → 9+9+2', () => {
  const r = planTiles(20)
  assert.deepEqual(r.sheets, [9, 9, 2])
  assert.equal(r.dropped, 0)
})

test('超容量丢弃：50 帧 9×4=36 容量，丢 14', () => {
  const r = planTiles(50)
  assert.deepEqual(r.sheets, [9, 9, 9, 9])
  assert.equal(r.dropped, 14)
  assert.match(r.why, /丢 14/)
})

test('自定义参数：perSheet=4 maxSheets=2，10 帧 → 4+4 丢 2', () => {
  const r = planTiles(10, { perSheet: 4, maxSheets: 2 })
  assert.deepEqual(r.sheets, [4, 4])
  assert.equal(r.dropped, 2)
})

// —— planTiles：边界不许 NaN ——

test('frames=0 → 空计划不 NaN', () => {
  const r = planTiles(0)
  assert.deepEqual(r.sheets, [])
  assert.equal(r.dropped, 0)
})

test('非法 frames（负数/NaN/字符串）按 0 处理', () => {
  for (const bad of [-5, NaN, 'abc', undefined]) {
    const r = planTiles(bad)
    assert.deepEqual(r.sheets, [])
    assert.equal(r.dropped, 0)
    assert.ok(Number.isFinite(r.dropped))
  }
})

test('非法 perSheet/maxSheets 回默认（不许 NaN）', () => {
  const r1 = planTiles(20, { perSheet: NaN }) // 回 9
  assert.deepEqual(r1.sheets, [9, 9, 2])
  const r2 = planTiles(20, { maxSheets: -1 }) // 回 4
  assert.deepEqual(r2.sheets, [9, 9, 2])
  const r3 = planTiles(20, { perSheet: 0.5 }) // floor 后 <1 也回 9
  assert.deepEqual(r3.sheets, [9, 9, 2])
})

// —— checkSheet：字节与格数 ——

test('字节和格数都在限内 → ok', () => {
  const r = checkSheet({ bytes: 3 * 1024 * 1024, tiles: 9 })
  assert.equal(r.ok, true)
  assert.equal(r.suggestSplit, 0)
})

test('超字节 → ok:false + suggestSplit 至少 2', () => {
  const r = checkSheet({ bytes: 9 * 1024 * 1024, tiles: 9 }) // 2.25×
  assert.equal(r.ok, false)
  assert.equal(r.suggestSplit, 3)
  const r2 = checkSheet({ bytes: 4 * 1024 * 1024 + 1, tiles: 9 }) // 刚超一点
  assert.equal(r2.ok, false)
  assert.equal(r2.suggestSplit, 2)
})

test('超格数 → ok:false，suggestSplit = ceil(tiles/perSheet)', () => {
  const r = checkSheet({ bytes: 100, tiles: 20 })
  assert.equal(r.ok, false)
  assert.equal(r.suggestSplit, 3) // ceil(20/9)
  assert.match(r.why, /超过单张上限 9 格/)
})

test('格数超限优先于字节判断（两超时给格数拆分）', () => {
  const r = checkSheet({ bytes: 9 * 1024 * 1024, tiles: 27 })
  assert.equal(r.ok, false)
  assert.equal(r.suggestSplit, 3) // ceil(27/9)=3（按格拆）
})

test('非法字节/格数按 0 处理不 NaN', () => {
  const r1 = checkSheet({ bytes: NaN, tiles: 5 })
  assert.equal(r1.ok, true)
  const r2 = checkSheet({ bytes: 100, tiles: -3 })
  assert.equal(r2.ok, true)
  const r3 = checkSheet({ bytes: 'x', tiles: 'y' })
  assert.equal(r3.ok, true)
})

test('非法 maxBytes/perSheet 回默认不 NaN', () => {
  const r = checkSheet({ bytes: 9 * 1024 * 1024, tiles: 9 }, { maxBytes: NaN, perSheet: NaN })
  assert.equal(r.ok, false) // 用默认 4MB 判断
  assert.equal(r.suggestSplit, 3)
})

// —— 接线断言：库写了不等于接上了（P31 教训：vendor/watch 1066 行零引用）——
test('index.js 的 bili_watch 真的用了 planTiles，且 maxSheets 进了参数表', () => {
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.ok(/import \{ planTiles as tilePlanOf \} from '\.\/lib\/tile-limit\.mjs'/.test(src), '没 import planTiles')
  assert.ok(/const tilePlan = tilePlanOf\(wantFrames, \{ perSheet: 9, maxSheets \}\)/.test(src), '没调用 planTiles')
  assert.ok(/frames: Math\.max\(1, wantFrames - tilePlan\.dropped\)/.test(src), 'frames 没按 plan 夹')
  assert.ok(/maxSheets: \{ type: 'number'/.test(src), 'maxSheets 没进参数表')
  assert.ok(/tilePlan: \{/.test(src), '返回体没带 tilePlan')
  assert.ok(/keptSheets = allSheets\.slice\(0, maxSheets\)/.test(src), 'sheetList 没按 maxSheets 截断')
})
