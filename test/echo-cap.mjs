import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { enforceEchoCap, capCuratedEcho, markFromUps } from '../lib/pool.mjs'

const it = (bvid, fromUpList = false, extra = {}) => ({ bvid, fromUpList, title: bvid, ...extra })

test('enforceEchoCap：熟人超 cap 原位换成非熟人', () => {
  const picked = [it('A', true), it('B', true), it('C', true)]
  const ranking = [it('A', true), it('B', true), it('C', true), it('D', false), it('E', false)]
  const n = enforceEchoCap(picked, ranking, { cap: 1 })
  assert.equal(n, 2)
  assert.equal(picked.filter((x) => x.fromUpList).length, 1)
  assert.deepEqual(picked.map((x) => x.bvid).sort(), ['A', 'D', 'E'])
})

test('enforceEchoCap：非熟人不足时只换能换的', () => {
  const picked = [it('A', true), it('B', true)]
  const ranking = [it('A', true), it('B', true), it('C', false)]
  const n = enforceEchoCap(picked, ranking, { cap: 1 })
  assert.equal(n, 1)
  assert.equal(picked.filter((x) => x.fromUpList).length, 1)
  assert.ok(picked.some((x) => x.bvid === 'C'))
})

test('enforceEchoCap：已过 cap 不裁、不重复替补', () => {
  const picked = [it('A', true), it('B', false)]
  const ranking = [it('A', true), it('B', false), it('C', false)]
  const n = enforceEchoCap(picked, ranking, { cap: 2 })
  assert.equal(n, 0)
  assert.deepEqual(picked.map((x) => x.bvid), ['A', 'B'])
})

test('enforceEchoCap：taken/exclude 里的替补不选', () => {
  const picked = [it('A', true), it('B', true)]
  const ranking = [it('A', true), it('B', true), it('C', false), it('D', false)]
  const taken = new Set(['C'])
  const n = enforceEchoCap(picked, ranking, { cap: 1, taken, exclude: new Set(['D']) })
  assert.equal(n, 0)
  assert.equal(picked.filter((x) => x.fromUpList).length, 2)
  const n2 = enforceEchoCap(picked, ranking, { cap: 1, taken: new Set(), exclude: new Set(['C']) })
  assert.equal(n2, 1)
  assert.ok(picked.some((x) => x.bvid === 'D'))
})

test('capCuratedEcho：熟人超 cap 换成 shortlist 非熟人，统计回显', () => {
  const main = [it('A', true), it('B', true), it('C', true)]
  const shortlist = [it('A', true), it('B', true), it('C', true), it('D', false), it('E', false)]
  const r = capCuratedEcho(main, shortlist, 1)
  assert.equal(r.trimmed, 2)
  assert.equal(r.echo, 1)
  assert.equal(r.main.filter((x) => x.fromUpList).length, 1)
  assert.equal(main[1].bvid, 'B', '原数组不被改')
})

test('capCuratedEcho：cap 足够时原样拷贝', () => {
  const main = [it('A', true)]
  const r = capCuratedEcho(main, [it('B', false)], 1)
  assert.equal(r.trimmed, 0)
  assert.equal(r.echo, 1)
  assert.notEqual(r.main, main)
})

test('markFromUps：按 mid 打标（mid/author_mid/owner.mid 三形态）', () => {
  const list = [
    { bvid: 'A', mid: 100 },
    { bvid: 'B', author_mid: 200 },
    { bvid: 'C', owner: { mid: 300 } },
    { bvid: 'D', mid: 999 },
  ]
  const out = markFromUps(list, [100, 300, '200'])
  assert.deepEqual(out.map((x) => x.fromUpList), [true, true, true, false])
  assert.equal(list[0].fromUpList, undefined, '不改原条目')
})

test('markFromUps：空 mids 全部 false', () => {
  const out = markFromUps([{ bvid: 'A', mid: 1 }], [])
  assert.equal(out[0].fromUpList, false)
  assert.equal(markFromUps(null, [1]).length, 0)
})

test('接线断言：discover 的 bili_recommend 引回音室三函数并有 echoCap/upMids 参数', () => {
  const src = readFileSync(new URL('../lib/ops/discover.mjs', import.meta.url), 'utf8')
  assert.ok(src.includes('capCuratedEcho('), '应调用 capCuratedEcho')
  assert.ok(src.includes('markFromUps('), '应调用 markFromUps')
  assert.ok(src.includes('echoCap'), '应有 echoCap 参数')
  assert.ok(src.includes('upMids'), '应有 upMids 参数')
})
