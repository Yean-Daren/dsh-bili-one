/**
 * test/error-layers.mjs —— 错误话术分层（矩阵 :198：InputError / ActError / BiliError / 网络）
 * node --test test/error-layers.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { Fault, InputError, ActError, BiliError, NetworkError, layerOf, friendly, LAYER_LABELS } from '../lib/humanism-errors.mjs'
import { classifyResult, classifyError } from '../lib/errcode.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

test('四个分层类都带 layer 且都是 Fault', () => {
  for (const [C, layer] of [[InputError, 'input'], [ActError, 'act'], [BiliError, 'bili'], [NetworkError, 'network']]) {
    const e = new C('X_CODE', '说明')
    assert.ok(e instanceof Fault)
    assert.ok(e instanceof Error)
    assert.equal(e.layer, layer)
    assert.equal(e.code, 'X_CODE')
    assert.equal(e.message, '说明')
  }
})

test('BiliError 保留 bizCode', () => {
  const e = new BiliError('BIZ', '业务拒绝', -412)
  assert.equal(e.bizCode, -412)
  assert.equal(layerOf(e), 'bili')
})

test('layerOf 按 code 名归层（码表映射）', () => {
  assert.equal(layerOf({ code: 'BAD_REQUEST' }), 'input')
  assert.equal(layerOf({ code: 'EMPTY_NOTE' }), 'input')
  assert.equal(layerOf({ code: 'RISK_CONTROL' }), 'act')
  assert.equal(layerOf({ code: 'CAPTCHA_REQUIRED' }), 'act')
  assert.equal(layerOf({ code: 'RATE_LIMITED' }), 'act')
  assert.equal(layerOf({ code: 'NOT_FOUND' }), 'bili')
  assert.equal(layerOf({ code: 'NETWORK' }), 'network')
  assert.equal(layerOf({ code: 'TIMEOUT' }), 'network')
})

test('layerOf 网络异常按 message/name 归层', () => {
  assert.equal(layerOf(new TypeError('x')), 'input')
  assert.equal(layerOf(new Error('getaddrinfo ENOTFOUND bilibili.com')), 'network')
  assert.equal(layerOf(new Error('fetch failed')), 'network')
  assert.equal(layerOf(new Error('ECONNRESET')), 'network')
  assert.equal(layerOf({ code: 'WHAT' }), 'unknown')
})

test('friendly：四层前缀 + 原 message + hint', () => {
  assert.equal(friendly(new InputError('BAD_REQUEST', 'bvid 不对')), '输入有问题：bvid 不对')
  assert.equal(friendly(new ActError('RISK_CONTROL', '被风控')), '操作没成功：被风控')
  assert.equal(friendly(new BiliError('BIZ', '稿件不存在')), 'B 站那边回了：稿件不存在')
  assert.equal(friendly(new NetworkError('NETWORK', '连接被重置')), '网络没通：连接被重置')
  // 带 hint 加括号
  const e = new ActError('RISK_CONTROL', '被风控'); e.hint = '停手等冷却'
  assert.equal(friendly(e), '操作没成功：被风控（停手等冷却）')
  // 普通对象（{ok:false,why,hint}）也能翻
  assert.equal(friendly({ ok: false, code: 'BAD_REQUEST', why: '参数缺了', hint: '补上 uid' }), '输入有问题：参数缺了（补上 uid）')
  assert.equal(friendly({ code: 'WEIRD' }).startsWith(LAYER_LABELS.unknown), true)
})

test('classifyResult 失败结果带 layer', () => {
  const r = classifyResult({ ok: false, why: 'x', code: -412 })
  assert.equal(r.code, 'RATE_LIMITED')
  assert.equal(r.layer, 'act')
  const b = classifyResult({ ok: false, why: '缺参数', code: -400, hint: '看 why' })
  assert.equal(b.code, 'BAD_REQUEST')
  assert.equal(b.layer, 'input')
  assert.equal(b.hint, '看 why')
})

test('classifyResult 成功结果不加 layer/friendly 噪音', () => {
  const ok = { ok: true, data: 1 }
  const out = classifyResult(ok)
  assert.deepEqual(out, ok)
  assert.equal('layer' in out, false)
})

test('classifyError 带 layer 与 friendly', () => {
  const e = new Error('请求超时 timeout')
  const c = classifyError(e)
  assert.equal(c.code, 'TIMEOUT')
  assert.equal(c.layer, 'network')
  assert.equal(typeof c.friendly, 'string')
  assert.ok(c.friendly.startsWith('网络没通：'))
  const c2 = classifyError(new Error('getaddrinfo ENOTFOUND x'))
  assert.equal(c2.code, 'NETWORK')
  assert.equal(c2.layer, 'network')
})

test('接线断言：index.js catch 把 layer/friendly 挂到异常上', () => {
  const s = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.ok(s.includes('e.layer = e.layer ?? c.layer'))
  assert.ok(s.includes('e.friendly = e.friendly ?? c.friendly'))
  assert.ok(s.includes("import { classifyResult, classifyError } from './lib/errcode.mjs'"))
})
