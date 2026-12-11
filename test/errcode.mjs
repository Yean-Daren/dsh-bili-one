import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CODES, BIZ_CODES, codeOf, fromText, classifyResult, classifyError } from '../lib/errcode.mjs'

test('业务码 -101 → LOGIN_REQUIRED，且不可重试', () => {
  assert.equal(codeOf({ code: -101 }), 'LOGIN_REQUIRED')
  assert.equal(CODES.LOGIN_REQUIRED.retryable, false)
})

test('业务码 -352 → RISK_CONTROL（风控不许硬顶）', () => {
  assert.equal(codeOf({ code: -352 }), 'RISK_CONTROL')
  assert.equal(CODES.RISK_CONTROL.retryable, false)
})

test('业务码 -509 → RATE_LIMITED，可重试', () => {
  assert.equal(codeOf({ code: -509 }), 'RATE_LIMITED')
  assert.equal(CODES.RATE_LIMITED.retryable, true)
})

test('业务码 12061 → COMMENT_CLOSED（换目标，别重发）', () => {
  assert.equal(codeOf({ code: 12061 }), 'COMMENT_CLOSED')
})

test('业务码 12002 → BAD_CONTENT', () => {
  assert.equal(codeOf({ code: 12002 }), 'BAD_CONTENT')
})

test('业务码 62004 → NOT_READY（审核中，可再来）', () => {
  assert.equal(codeOf({ code: 62004 }), 'NOT_READY')
  assert.equal(CODES.NOT_READY.retryable, true)
})

test('字符串码也能认', () => {
  assert.equal(codeOf({ code: '-412' }), 'RATE_LIMITED')
})

test('code 为 0 不算错，落到文案判断', () => {
  assert.equal(codeOf({ code: 0, why: '太频繁' }), 'RATE_LIMITED')
})

test('文案含 SESSDATA 过期 → CRED_EXPIRED', () => {
  assert.equal(fromText('SESSDATA 过期了，重新扫码'), 'CRED_EXPIRED')
})

test('文案里嵌的业务码优先于泛化关键词', () => {
  assert.equal(fromText('提交失败（code=-352）太频繁'), 'RISK_CONTROL')
})

test('文案「还没装」→ NOT_INSTALLED', () => {
  assert.equal(fromText('还没装：先跑 bili_setup'), 'NOT_INSTALLED')
})

test('文案「目标不存在」→ NOT_FOUND', () => {
  assert.equal(fromText('目标不存在或已删除'), 'NOT_FOUND')
})

test('空输入 → UNKNOWN 且不可重试', () => {
  assert.equal(codeOf(''), 'UNKNOWN')
  assert.equal(codeOf(null), 'UNKNOWN')
  assert.equal(CODES.UNKNOWN.retryable, false)
})

test('classifyResult 给失败补 code/retryable/hint，保留原 why', () => {
  const r = classifyResult({ ok: false, why: '太频繁了' })
  assert.equal(r.code, 'RATE_LIMITED')
  assert.equal(r.retryable, true)
  assert.equal(typeof r.hint, 'string')
  assert.equal(r.why, '太频繁了', 'why 原文必须原样保留')
})

test('classifyResult 不覆盖已有 hint', () => {
  const r = classifyResult({ ok: false, why: 'x', hint: '我自己写的建议' })
  assert.equal(r.hint, '我自己写的建议')
})

test('classifyResult 对成功结果不加噪音字段', () => {
  const ok = { ok: true, data: 1 }
  assert.deepEqual(classifyResult(ok), ok)
})

test('classifyResult 对非对象原样返回', () => {
  assert.equal(classifyResult('字符串'), '字符串')
  assert.equal(classifyResult(null), null)
  const arr = [1, 2]
  assert.equal(classifyResult(arr), arr)
})

test('classifyResult：无 ok 字段但 code 非零也算失败', () => {
  const r = classifyResult({ code: -403 })
  assert.equal(r.code, 'FORBIDDEN')
  assert.equal(r.retryable, false)
})

test('classifyError 把异常转成可判断字段', () => {
  const e = new Error('请求超时 timeout')
  const c = classifyError(e)
  assert.equal(c.code, 'TIMEOUT')
  assert.equal(c.retryable, true)
  assert.equal(c.why, '请求超时 timeout')
})

test('码表自洽：BIZ_CODES 的每个目标都在 CODES 里', () => {
  for (const [k, v] of Object.entries(BIZ_CODES)) {
    assert.ok(CODES[v], `业务码 ${k} 指向了不存在的码名 ${v}`)
  }
})
