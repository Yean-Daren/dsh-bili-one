/**
 * test/pool-diversity.mjs —— 多样性 Gumbel 噪声重排（矩阵 §5.2「多样性 Gumbel 噪声重排（可复现种子）」）
 * node --test test/pool-diversity.mjs
 * 纯函数测试 + 最后一条读 lib/ops/discover.mjs 源码钉产品接线（bili_recommend 的 diversity/seed 参数）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { mulberry32, diversityToTau, applyDiversity } from '../lib/pool.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const mk = () => Array.from({ length: 12 }, (_, i) => ({ bvid: 'BV' + String(i).padStart(10, '0'), _score: Number((1 - i * 0.07).toFixed(3)) }))
const ids = (arr) => arr.map((x) => x.bvid)

test('mulberry32：同种子同序列、不同种子不同、值落在 [0,1)', () => {
  const a = mulberry32(42), b = mulberry32(42), c = mulberry32(43)
  const xs = Array.from({ length: 5 }, () => a())
  const ys = Array.from({ length: 5 }, () => b())
  const zs = Array.from({ length: 5 }, () => c())
  assert.deepEqual(xs, ys)
  assert.notDeepEqual(xs, zs)
  for (const v of xs) assert.ok(v >= 0 && v < 1, `越界: ${v}`)
})

test('mulberry32：seed 缺省/字符串也稳定（Number 归一）', () => {
  const a = Array.from({ length: 3 }, mulberry32('7'))
  const b = Array.from({ length: 3 }, mulberry32(7))
  assert.deepEqual(a, b)
})

test('diversityToTau：0→0，1→0.10，0.5→0.05，越界夹住', () => {
  assert.equal(diversityToTau(0), 0)
  assert.equal(diversityToTau(1), 0.1)
  assert.equal(diversityToTau(0.5), 0.05)
  assert.equal(diversityToTau(-3), 0)
  assert.equal(diversityToTau(9), 0.1)
  assert.equal(diversityToTau(undefined), 0)
  assert.equal(diversityToTau('abc'), 0)
})

test('applyDiversity：tau=0 原样返回拷贝（不同引用、同顺序）', () => {
  const list = mk()
  const out = applyDiversity(list, { tau: 0, keepTop: 3, seed: 1 })
  assert.notEqual(out, list)
  assert.deepEqual(ids(out), ids(list))
})

test('applyDiversity：前 keepTop 名固定不动', () => {
  const list = mk()
  for (const seed of [1, 2, 3, 7, 42, 99]) {
    const out = applyDiversity(list, { tau: 0.1, keepTop: 3, seed })
    assert.equal(ids(out).slice(0, 3).join(','), ids(list).slice(0, 3).join(','), `seed=${seed} 头部变了`)
  }
})

test('applyDiversity：同种子同结果（可复现），不同种子会出不同次序', () => {
  const list = mk()
  const a = applyDiversity(list, { tau: 0.1, keepTop: 3, seed: 11 })
  const b = applyDiversity(list, { tau: 0.1, keepTop: 3, seed: 11 })
  assert.deepEqual(ids(a), ids(b))
  const orders = new Set()
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) orders.add(ids(applyDiversity(list, { tau: 0.1, keepTop: 3, seed })).join(','))
  assert.ok(orders.size >= 2, '换种子次序没变——Gumbel 噪声没起作用')
})

test('applyDiversity：条目一个不少、不重复、不改原数组', () => {
  const list = mk()
  const before = JSON.stringify(list)
  const out = applyDiversity(list, { tau: 0.1, keepTop: 3, seed: 5 })
  assert.equal(out.length, list.length)
  assert.equal(new Set(ids(out)).size, list.length)
  assert.deepEqual([...ids(out)].sort(), [...ids(list)].sort())
  assert.equal(JSON.stringify(list), before)
})

test('applyDiversity：没有 _score 时回落 score；没有分也当 0 不抛', () => {
  const list = [{ id: 'a', score: 0.9 }, { id: 'b', score: 0.8 }, { id: 'c', score: 0.7 }, { id: 'd' }]
  const out = applyDiversity(list, { tau: 0.05, keepTop: 1, seed: 3 })
  assert.equal(out.length, 4)
  assert.equal(out[0].id, 'a')
})

test('applyDiversity：条目数 <= keepTop 或空/非数组不抛', () => {
  assert.deepEqual(applyDiversity([], { tau: 0.1, keepTop: 3 }), [])
  const two = mk().slice(0, 2)
  assert.deepEqual(ids(applyDiversity(two, { tau: 0.1, keepTop: 3, seed: 1 })), ids(two))
  assert.deepEqual(applyDiversity(null, { tau: 0.1 }), [])
  assert.deepEqual(applyDiversity(undefined, { tau: 0.1 }), [])
})

test('产品接线：discover.mjs 引 applyDiversity 并给 bili_recommend 加了 diversity/seed 参数', () => {
  const src = readFileSync(join(ROOT, 'lib/ops/discover.mjs'), 'utf8')
  assert.match(src, /import \{ rankCandidates, applyDiversity, diversityToTau \} from '\.\.\/pool\.mjs'/)
  assert.match(src, /diversity: \{ type: 'number'/)
  assert.match(src, /seed: \{ type: 'number'/)
  assert.match(src, /applyDiversity\(ranked, \{ tau: diversityToTau\(divN\), keepTop: 3, seed: args\.seed \?\? 1 \}\)/)
  assert.match(src, /rankedFinal, ranked: true/)
})
