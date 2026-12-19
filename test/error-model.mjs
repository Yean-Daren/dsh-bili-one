/**
 * test/error-model.mjs —— 矩阵 :304 机器可读错误模型
 * 失败带 { ok:false, error:{ code, message, hint } }，按 code 可重试/放弃/转人工。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createBox } from '../box/registry.mjs'
import { ERROR_CODES, ERROR_HINTS, errorCodeOf, modelError, withErrorModel } from '../lib/error-model.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))

test('errorCodeOf：风控 / 验证码 / 登录 / 超时 / 不存在 分层', () => {
  assert.equal(errorCodeOf('B站返回 -412 请求被拦截'), 'RISK')
  assert.equal(errorCodeOf('需要人工验证 12015'), 'CAPTCHA')
  assert.equal(errorCodeOf('账号未登录 (-101)'), 'AUTH')
  assert.equal(errorCodeOf('fetch timeout 30000ms'), 'NETWORK')
  assert.equal(errorCodeOf('404 视频不存在'), 'NOT_FOUND')
  assert.equal(errorCodeOf('这个动作不收参数：foo'), 'BAD_PARAM')
  assert.equal(errorCodeOf(''), 'UNKNOWN')
  assert.equal(errorCodeOf(null), 'UNKNOWN')
})

test('ERROR_CODES 全覆盖 ERROR_HINTS', () => {
  for (const c of ERROR_CODES) assert.ok(typeof ERROR_HINTS[c] === 'string' && ERROR_HINTS[c].length > 4, c)
})

test('modelError：message 原样保留，hint 可执行', () => {
  const why = '触发风控 -412'
  const e = modelError(why)
  assert.equal(e.message, why)
  assert.equal(e.code, 'RISK')
  assert.match(e.hint, /等|停|退|冷却/)
})

test('modelError：显式 code 优先（BAD_PARAM）', () => {
  const e = modelError('x', 'BAD_PARAM')
  assert.equal(e.code, 'BAD_PARAM')
  assert.match(e.hint, /参数/)
})

test('withErrorModel：失败补 error，原字段不动', () => {
  const r = { ok: false, why: '网络 timeout', op: 'x' }
  const n = withErrorModel(r)
  assert.equal(n.why, '网络 timeout')
  assert.equal(n.op, 'x')
  assert.equal(n.error.code, 'NETWORK')
  assert.equal(n.error.message, '网络 timeout')
  assert.ok(n.error.hint)
})

test('withErrorModel：成功 / 非对象 / 已有 error 原样返回', () => {
  const ok = { ok: true, data: 1 }
  assert.equal(withErrorModel(ok), ok)
  assert.equal(withErrorModel(null), null)
  assert.equal(withErrorModel('x'), 'x')
  const has = { ok: false, why: 'a', error: { code: 'X', message: 'a', hint: 'h' } }
  assert.equal(withErrorModel(has), has)
  const strErr = { ok: false, error: '需要通过会话发起（stub parent 拦截）' }
  assert.equal(withErrorModel(strErr), strErr, '字符串 error 不能被覆盖（宿主/父级拦截文案要保留）')
})

test('withErrorModel：显式 code（BAD_PARAM）沿用', () => {
  const n = withErrorModel({ ok: false, code: 'BAD_PARAM', why: '这个动作不收参数：foo' })
  assert.equal(n.error.code, 'BAD_PARAM')
})

function mkBox(execute) {
  const box = createBox({ log: () => {}, safe: (v) => JSON.parse(JSON.stringify(v)), trim: null })
  box.add({ name: 'probe', description: 'd', parameters: {}, execute })
  return box
}
const run = (box, args = {}) => box.toolSpec().execute({ op: 'probe', ...args }, {})

test('registry：execute 返回 ok:false → 结果带 error', async () => {
  const box = mkBox(async () => ({ ok: false, why: '视频不存在 404' }))
  const r = await run(box)
  assert.equal(r.ok, false)
  assert.equal(r.error.code, 'NOT_FOUND')
  assert.equal(r.error.message, '视频不存在 404')
})

test('registry：execute 抛错 → 结果带 error', async () => {
  const box = mkBox(async () => { throw new Error('fetch timeout') })
  const r = await run(box)
  assert.equal(r.ok, false)
  assert.equal(r.error.code, 'NETWORK')
})

test('registry：成功结果不带 error 字段', async () => {
  const box = mkBox(async () => ({ ok: true, v: 1 }))
  const r = await run(box)
  assert.equal(r.ok, true)
  assert.equal(r.error, undefined)
})

test('registry：未知动作 / 未知参数 都带 error', async () => {
  const box = createBox({ log: () => {}, safe: (v) => v, trim: null })
  box.add({ name: 'probe', description: 'd', parameters: {}, execute: async () => ({ ok: true }) })
  const r1 = await box.toolSpec().execute({ op: 'nope' }, {})
  assert.equal(r1.ok, false)
  assert.ok(r1.error && r1.error.code)
  const r2 = await box.toolSpec().execute({ op: 'probe', bogus: 1 }, {})
  assert.equal(r2.ok, false)
  assert.equal(r2.error.code, 'BAD_PARAM')
})

test('registry：空 op 也带 error', async () => {
  const box = mkBox(async () => ({ ok: true }))
  const r = await box.toolSpec().execute({}, {})
  assert.equal(r.ok, false)
  assert.ok(r.error && typeof r.error.hint === 'string')
})

test('接线断言：registry 引 error-model 并包住失败返回', () => {
  const s = readFileSync(path.join(here, '..', 'box', 'registry.mjs'), 'utf8')
  assert.match(s, /from '\.\.\/lib\/error-model\.mjs'/)
  const n = (s.match(/withErrorModel\(/g) || []).length
  assert.ok(n >= 5, 'withErrorModel 调用点应不少于 5 处，实际 ' + n)
})
