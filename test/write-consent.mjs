/**
 * write-consent 测试：人类授权写入双层门控（矩阵 :359）
 * 参考 dsh-bili-humanism/lib/writer.mjs:26-106（grant）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SWITCHES, CONSENT_KINDS, KIND_OF_ACTION, readPolicy, grant, gate, numeric } from '../lib/write-consent.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

const NOW = Date.parse('2026-12-19T10:00:00Z')
const FUTURE = '2026-12-20T00:00:00Z'
const PAST = '2026-12-18T00:00:00Z'

const tmp = () => mkdtempSync(join(tmpdir(), 'bili-consent-'))

function basePolicy(over = {}) {
  return {
    version: 1,
    enabled: true,
    handoverConfirmed: true,
    accountId: '123456',
    id: 'grant-abc_1',
    expiresAt: FUTURE,
    allReadings: true,
    videos: [],
    likes: { enabled: true, maxWrites: 5 },
    favorites: { enabled: true, maxWrites: 5 },
    coins: { enabled: true, maxWrites: 3, maxPerVideo: 1, maxCoins: 10 },
    history: { enabled: true, maxWrites: 5 },
    ...over,
  }
}

/** 写一份授权文件到临时目录，返回 { dir, path }（调用方负责 rm） */
function withPolicy(policy, fn) {
  const dir = tmp()
  const path = join(dir, 'policy.json')
  writeFileSync(path, typeof policy === 'string' ? policy : JSON.stringify(policy))
  try { return fn({ dir, path }) } finally { rmSync(dir, { recursive: true, force: true }) }
}

const cfgFor = (path, extra = {}) => ({
  writePolicyPath: path,
  enableFavoriteWrites: true,
  enableLikeWrites: true,
  enableCoinWrites: true,
  enableHistoryWrites: true,
  ...extra,
})

test('SWITCHES 表四个 kind 齐全且与 KIND_OF_ACTION 对齐', () => {
  assert.deepEqual(Object.keys(SWITCHES).sort(), ['coins', 'favorites', 'history', 'likes'])
  assert.deepEqual([...CONSENT_KINDS].sort(), Object.keys(SWITCHES).sort())
  assert.equal(KIND_OF_ACTION.like, 'likes')
  assert.equal(KIND_OF_ACTION.fav, 'favorites')
  assert.equal(KIND_OF_ACTION.coin, 'coins')
  assert.equal(KIND_OF_ACTION.history, 'history')
})

test('numeric：只收字符串数字，不接受 number/0 开头/负数', () => {
  assert.equal(numeric('123456'), true)
  assert.equal(numeric(123456), false)
  assert.equal(numeric('0123'), false)
  assert.equal(numeric('-1'), false)
  assert.equal(numeric('12345678901234567890'), false)
})

test('未知 kind → WRITE_SCOPE_DENIED', () => {
  const r = grant(cfgFor('/nonexistent'), 'bogus', { now: NOW })
  assert.equal(r.ok, false)
  assert.equal(r.why, 'WRITE_SCOPE_DENIED')
})

test('第一层：配置开关不是 true → WRITE_DISABLED（哪怕授权文件合法）', () => {
  withPolicy(basePolicy(), ({ path }) => {
    for (const off of [undefined, false, 'true', 1]) {
      const r = grant(cfgFor(path, { enableLikeWrites: off }), 'likes', { now: NOW })
      assert.equal(r.ok, false, `开关=${JSON.stringify(off)} 不该放行`)
      assert.equal(r.why, 'WRITE_DISABLED')
    }
  })
})

test('授权文件不存在 / 非法 JSON / 非对象 → WRITE_POLICY_INVALID', () => {
  const bad = [
    join(tmp(), 'nope.json'),
    '[1,2,3]',
    'not json',
  ]
  assert.equal(grant(cfgFor(bad[0]), 'likes', { now: NOW }).why, 'WRITE_POLICY_INVALID')
  for (const raw of bad.slice(1)) {
    withPolicy(raw, ({ path }) => {
      assert.equal(grant(cfgFor(path), 'likes', { now: NOW }).why, 'WRITE_POLICY_INVALID')
    })
  }
})

test('授权文件超过 64KB → WRITE_POLICY_INVALID', () => {
  const huge = JSON.stringify({ ...basePolicy(), pad: 'x'.repeat(70000) })
  withPolicy(huge, ({ path }) => {
    assert.equal(grant(cfgFor(path), 'likes', { now: NOW }).why, 'WRITE_POLICY_INVALID')
  })
})

test('version / enabled / handoverConfirmed 不过 → INVALID', () => {
  for (const over of [{ version: 2 }, { enabled: false }, { handoverConfirmed: false }, { handoverConfirmed: 'true' }]) {
    withPolicy(basePolicy(over), ({ path }) => {
      assert.equal(grant(cfgFor(path), 'likes', { now: NOW }).why, 'WRITE_POLICY_INVALID', JSON.stringify(over))
    })
  }
})

test('accountId / id 不合规 → INVALID', () => {
  for (const over of [{ accountId: 123 }, { accountId: '0' }, { accountId: '' }, { id: '' }, { id: 'a b' }, { id: 'x'.repeat(81) }]) {
    withPolicy(basePolicy(over), ({ path }) => {
      assert.equal(grant(cfgFor(path), 'likes', { now: NOW }).why, 'WRITE_POLICY_INVALID', JSON.stringify(over))
    })
  }
})

test('expiresAt：过期 → WRITE_GRANT_EXPIRED；缺失/坏串 → INVALID', () => {
  withPolicy(basePolicy({ expiresAt: PAST }), ({ path }) => {
    assert.equal(grant(cfgFor(path), 'likes', { now: NOW }).why, 'WRITE_GRANT_EXPIRED')
  })
  withPolicy(basePolicy({ expiresAt: 'not-a-date' }), ({ path }) => {
    assert.equal(grant(cfgFor(path), 'likes', { now: NOW }).why, 'WRITE_POLICY_INVALID')
  })
  withPolicy(basePolicy({ expiresAt: undefined }), ({ path }) => {
    assert.equal(grant(cfgFor(path), 'likes', { now: NOW }).why, 'WRITE_POLICY_INVALID')
  })
})

test('该 kind 没 enabled → WRITE_SCOPE_DENIED；maxWrites 越界 → INVALID', () => {
  withPolicy(basePolicy({ likes: { enabled: false, maxWrites: 5 } }), ({ path }) => {
    assert.equal(grant(cfgFor(path), 'likes', { now: NOW }).why, 'WRITE_SCOPE_DENIED')
  })
  for (const mw of [0, 101, 2.5, '5']) {
    withPolicy(basePolicy({ likes: { enabled: true, maxWrites: mw } }), ({ path }) => {
      assert.equal(grant(cfgFor(path), 'likes', { now: NOW }).why, 'WRITE_POLICY_INVALID', `maxWrites=${mw}`)
    })
  }
})

test('范围：allReadings 或 videos 二选一；空/超 100/坏 BV → INVALID', () => {
  withPolicy(basePolicy({ allReadings: false, videos: ['BV1xx411c7mD'] }), ({ path }) => {
    assert.equal(grant(cfgFor(path), 'likes', { now: NOW }).ok, true)
  })
  for (const videos of [[], Array(101).fill('BV1xx411c7mD'), ['BV1xx411c7mD', 'not-bv'], [123]]) {
    withPolicy(basePolicy({ allReadings: false, videos }), ({ path }) => {
      assert.equal(grant(cfgFor(path), 'likes', { now: NOW }).why, 'WRITE_POLICY_INVALID')
    })
  }
})

test('coins 专属：maxPerVideo ∈ {1,2} 且 maxCoins 1..200，否则 INVALID', () => {
  for (const coins of [
    { enabled: true, maxWrites: 1, maxPerVideo: 3, maxCoins: 10 },
    { enabled: true, maxWrites: 1, maxPerVideo: 1, maxCoins: 0 },
    { enabled: true, maxWrites: 1, maxPerVideo: 1, maxCoins: 201 },
    { enabled: true, maxWrites: 1, maxPerVideo: 1 },
  ]) {
    withPolicy(basePolicy({ coins }), ({ path }) => {
      assert.equal(grant(cfgFor(path), 'coins', { now: NOW }).why, 'WRITE_POLICY_INVALID', JSON.stringify(coins))
    })
  }
  withPolicy(basePolicy(), ({ path }) => {
    assert.equal(grant(cfgFor(path), 'coins', { now: NOW }).ok, true)
  })
})

test('合法政策：grant 通过并回原 policy；likes/favorites/history 都放行', () => {
  withPolicy(basePolicy(), ({ path }) => {
    for (const k of ['likes', 'favorites', 'history', 'coins']) {
      const r = grant(cfgFor(path), k, { now: NOW })
      assert.equal(r.ok, true, k)
      assert.equal(r.policy.id, 'grant-abc_1')
    }
  })
})

test('gate：writePolicyPath 留空 → skipped；填了走 grant；readPolicy 直读对象', () => {
  assert.deepEqual(gate({ enableLikeWrites: true, writePolicyPath: '' }, 'likes', { now: NOW }), { ok: true, skipped: true })
  assert.deepEqual(gate({ enableLikeWrites: true }, 'likes', { now: NOW }), { ok: true, skipped: true })
  withPolicy(basePolicy(), ({ path }) => {
    const ok = gate(cfgFor(path), 'favorites', { now: NOW })
    assert.equal(ok.ok, true)
    assert.equal(ok.skipped, undefined)
    const bad = gate(cfgFor(path, { enableFavoriteWrites: false }), 'favorites', { now: NOW })
    assert.equal(bad.ok, false)
    assert.equal(bad.why, 'WRITE_DISABLED')
    assert.equal(readPolicy(path).ok, true)
  })
})

test('接线：index.js 导入并在 runTriple / bili_favorite 调 consentGate；config 有 writePolicyPath', () => {
  const idx = read('index.js')
  assert.ok(/from '\.\/lib\/write-consent\.mjs'/.test(idx), 'index.js 没导入 write-consent')
  assert.ok(idx.includes('consentGate(cfg, KIND_OF_ACTION[m])'), 'runTriple 没接 consentGate')
  assert.ok(idx.includes("consentGate(cfg, 'favorites')"), 'bili_favorite 没接 consentGate')
  const cfg = read('lib/config.mjs')
  assert.ok(cfg.includes("writePolicyPath: ''"), 'DEFAULTS 缺 writePolicyPath')
  assert.ok(cfg.includes('enableHistoryWrites: false'), 'DEFAULTS 缺 enableHistoryWrites')
  assert.ok(cfg.includes('c.writePolicyPath = String(c.writePolicyPath'), 'normalize 没钳 writePolicyPath')
})
