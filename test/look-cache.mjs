/**
 * test/look-cache.mjs —— 看片结果缓存（矩阵 :183：sha1 参数 key + 24h TTL）
 * node --test test/look-cache.mjs
 * 临时目录 + 注入 now；最后一条读 index.js 源码钉「产品真的接了缓存」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { lookCacheKey, makeLookCache, LOOK_TTL_MS } from '../lib/look-cache.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const mk = () => {
  const dir = mkdtempSync(join(tmpdir(), 'look-cache-'))
  return { dir, clean: () => rmSync(dir, { recursive: true, force: true }) }
}

test('lookCacheKey：40 位 sha1 十六进制且稳定', () => {
  const k = lookCacheKey({ bvid: 'BV1Eqnb6AEsM', frames: 8, strategy: 'compact', detail: 'low', maxSheets: 4 })
  assert.match(k, /^[0-9a-f]{40}$/)
  assert.equal(k, lookCacheKey({ maxSheets: 4, detail: 'low', strategy: 'compact', frames: 8, bvid: 'BV1Eqnb6AEsM' }))
})

test('lookCacheKey：bvid 前后空白/缺省值归一后同 key', () => {
  const a = lookCacheKey({ bvid: ' BV1Eqnb6AEsM ', frames: 8 })
  const b = lookCacheKey({ bvid: 'BV1Eqnb6AEsM', frames: 8, strategy: 'compact', detail: 'low', maxSheets: 0, height: 0 })
  assert.equal(a, b)
})

test('lookCacheKey：任一参数变 → key 变', () => {
  const base = { bvid: 'BV1Eqnb6AEsM', frames: 8, strategy: 'compact', detail: 'low', maxSheets: 4 }
  const k0 = lookCacheKey(base)
  assert.notEqual(k0, lookCacheKey({ ...base, frames: 12 }))
  assert.notEqual(k0, lookCacheKey({ ...base, strategy: 'full' }))
  assert.notEqual(k0, lookCacheKey({ ...base, detail: 'high' }))
  assert.notEqual(k0, lookCacheKey({ ...base, maxSheets: 2 }))
  assert.notEqual(k0, lookCacheKey({ ...base, bvid: 'BV1xx411c7mD' }))
})

test('put/get 往返：存进去能原样取回，带 at', () => {
  const t = mk()
  try {
    let clock = 1_000_000
    const c = makeLookCache({ dir: t.dir, now: () => clock })
    const key = lookCacheKey({ bvid: 'BV1Eqnb6AEsM', frames: 8 })
    const value = { ok: true, bvid: 'BV1Eqnb6AEsM', sheetList: ['a.png'], frames: [{ t: 1 }] }
    assert.equal(c.put(key, value), true)
    const hit = c.get(key)
    assert.deepEqual(hit.value, value)
    assert.equal(hit.at, 1_000_000)
  } finally { t.clean() }
})

test('get：没写过 / 空 key / 坏 JSON 都返回 null', () => {
  const t = mk()
  try {
    const c = makeLookCache({ dir: t.dir, now: () => 1000 })
    assert.equal(c.get(''), null)
    assert.equal(c.get(null), null)
    const key = lookCacheKey({ bvid: 'BV1Eqnb6AEsM' })
    assert.equal(c.get(key), null)
    c.put(key, { ok: true })
    writeFileSync(c.fileOf(key), '{bad json')
    assert.equal(c.get(key), null)
  } finally { t.clean() }
})

test('TTL：24h 内命中，超过 24h 过期当 miss（边界：恰好 ttlMs 仍算命中）', () => {
  const t = mk()
  try {
    let clock = 5_000_000
    const c = makeLookCache({ dir: t.dir, now: () => clock })
    const key = lookCacheKey({ bvid: 'BV1Eqnb6AEsM' })
    c.put(key, { ok: true })
    clock += LOOK_TTL_MS - 1
    assert.ok(c.get(key))
    clock = 5_000_000 + LOOK_TTL_MS
    assert.ok(c.get(key))
    clock = 5_000_000 + LOOK_TTL_MS + 1
    assert.equal(c.get(key), null)
  } finally { t.clean() }
})

test('畸形账目：at 漂到未来 60s 以上 / 存的 key 和查的 key 不一致 → null', () => {
  const t = mk()
  try {
    const c = makeLookCache({ dir: t.dir, now: () => 1000 })
    const key = lookCacheKey({ bvid: 'BV1Eqnb6AEsM' })
    writeFileSync(c.fileOf(key), JSON.stringify({ at: 999_999, key, value: { ok: true } }))
    assert.equal(c.get(key), null)
    writeFileSync(c.fileOf(key), JSON.stringify({ at: 900, key: 'another-key', value: { ok: true } }))
    assert.equal(c.get(key), null)
  } finally { t.clean() }
})

test('prune：过期文件删掉，新鲜文件留着，非缓存文件不碰', () => {
  const t = mk()
  try {
    let clock = 10_000_000
    const c = makeLookCache({ dir: t.dir, now: () => clock })
    const k1 = lookCacheKey({ bvid: 'BV1Eqnb6AEsM' })
    const k2 = lookCacheKey({ bvid: 'BV1xx411c7mD' })
    c.put(k1, { ok: true })
    clock += LOOK_TTL_MS - 10_000
    c.put(k2, { ok: true })
    clock += 20_000 // 现在 k1 过期、k2 新鲜
    writeFileSync(join(t.dir, 'keep.txt'), 'x')
    assert.equal(c.prune(), 1)
    assert.equal(c.get(k1), null)
    assert.ok(c.get(k2))
    assert.equal(readdirSync(t.dir).includes('keep.txt'), true)
    assert.equal(c.size(), 1)
  } finally { t.clean() }
})

test('fileOf：key 里非十六进制字符被剔除；空 key 不写', () => {
  const t = mk()
  try {
    const c = makeLookCache({ dir: t.dir, now: () => 1 })
    assert.equal(c.put('', { x: 1 }), false)
    assert.equal(c.fileOf('ab/../cd'), join(t.dir, 'abcd.json'))
  } finally { t.clean() }
})

test('接线：index.js 的 bili_watch 真的用了 lookCache（import + get/put + refresh 参数）', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(src, /from '\.\/lib\/look-cache\.mjs'/)
  assert.match(src, /lookCacheKey\(/)
  assert.match(src, /makeLookCache\(\{ dir: join\(paths\.dir, 'look-cache'\) \}\)/)
  assert.match(src, /lookStore\.get\(lookKey\)/)
  assert.match(src, /lookStore\.put\(lookKey, lookResult\)/)
  assert.match(src, /refresh: \{ type: 'boolean', description: '忽略 24 小时看片缓存/)
  assert.match(src, /if \(args\.refresh !== true\)/)
  assert.match(src, /fromCache: true,\s*\n\s*cache: \{ key: lookKey/)
})
