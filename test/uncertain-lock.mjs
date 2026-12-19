/**
 * uncertain-lock 测试：结果不明锁死不可重试（矩阵 :361）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  WRITE_RESULT_UNKNOWN,
  UNCERTAIN_RE,
  isUncertain,
  uncertainKey,
  lockedModes,
  grantLive,
} from '../lib/uncertain-lock.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

const NOW = Date.parse('2026-12-19T10:00:00Z')

test('错误码常量是 WRITE_RESULT_UNKNOWN', () => {
  assert.equal(WRITE_RESULT_UNKNOWN, 'WRITE_RESULT_UNKNOWN')
  assert.ok(UNCERTAIN_RE instanceof RegExp)
})

test('isUncertain：超时/网络类判为不确定', () => {
  for (const why of [
    'timeout',
    'request timed out',
    'ECONNRESET',
    'socket hang up',
    'fetch failed',
    '网络异常',
    '请求超时',
    'ETIMEDOUT',
  ]) {
    assert.equal(isUncertain(why), true, why)
  }
})

test('isUncertain：普通业务错误不算不确定', () => {
  for (const why of ['参数错误', '-101 未登录', '风控拦截', '评论区已关闭', 'not found', '']) {
    assert.equal(isUncertain(why), false, why)
  }
})

test('isUncertain：null/undefined/数字输入安全', () => {
  assert.equal(isUncertain(null), false)
  assert.equal(isUncertain(undefined), false)
  assert.equal(isUncertain(12345), false)
})

test('uncertainKey 形如 bvid:mode', () => {
  assert.equal(uncertainKey('BV1xx411c7mD', 'coin'), 'BV1xx411c7mD:coin')
})

test('lockedModes：命中 state.uncertainWrites', () => {
  const st = { uncertainWrites: { 'BV1xx411c7mD:coin': { at: 't', why: 'timeout' } } }
  assert.deepEqual(lockedModes(st, 'BV1xx411c7mD', ['like', 'coin']), ['coin'])
})

test('lockedModes：没有状态 / 没 uncertainWrites → 空', () => {
  assert.deepEqual(lockedModes({}, 'BV1xx411c7mD', ['like']), [])
  assert.deepEqual(lockedModes(null, 'BV1xx411c7mD', ['like']), [])
  assert.deepEqual(lockedModes(null, 'BV1xx411c7mD'), [])
})

test('lockedModes：不串到别的 bvid 或别的 mode', () => {
  const st = { uncertainWrites: { 'BV1xx411c7mD:coin': { at: 't' } } }
  assert.deepEqual(lockedModes(st, 'BV1xx411c7mE', ['coin']), [])
  assert.deepEqual(lockedModes(st, 'BV1xx411c7mD', ['like', 'fav']), [])
})

test('grantLive：合法授权放行一次', () => {
  assert.equal(grantLive({ allowUncertainRetry: true, max: 1, used: 0, expiresAt: '2026-12-20T00:00:00Z' }, NOW), true)
  assert.equal(grantLive({ allowUncertainRetry: true, max: 2, used: 1 }, NOW), true)
})

test('grantLive：未签 / 签错 / 过期 / 额度用完都不放行', () => {
  assert.equal(grantLive(null, NOW), false)
  assert.equal(grantLive({ allowUncertainRetry: false, max: 1 }, NOW), false)
  assert.equal(grantLive({ allowUncertainRetry: 'true', max: 1 }, NOW), false)
  assert.equal(grantLive({ allowUncertainRetry: true, max: 1, used: 0, expiresAt: '2026-12-18T00:00:00Z' }, NOW), false)
  assert.equal(grantLive({ allowUncertainRetry: true, max: 1, used: 1 }, NOW), false)
  assert.equal(grantLive({ allowUncertainRetry: true, max: 0, used: 0 }, NOW), false)
})

test('grantLive：expiresAt 坏串 → 视为过期', () => {
  assert.equal(grantLive({ allowUncertainRetry: true, max: 1, used: 0, expiresAt: 'not-a-date' }, NOW), false)
})

test('接线：index.js 导入 uncertain-lock，拦截与结果体都带 WRITE_RESULT_UNKNOWN', () => {
  const idx = read('index.js')
  assert.ok(/from '\.\/lib\/uncertain-lock\.mjs'/.test(idx), 'index.js 没导入 uncertain-lock')
  assert.ok(idx.includes('const grantLive = uncertainGrantLive(grant, Date.now())'), 'grantLive 没走纯函数')
  assert.ok(idx.includes('const UNCERTAIN = UNCERTAIN_RE'), 'UNCERTAIN 没走共享正则')
  const hits = idx.match(/code: WRITE_RESULT_UNKNOWN,/g) || []
  assert.equal(hits.length, 2, '拦截返回 + 结果体应各带一处 code: WRITE_RESULT_UNKNOWN')
})
