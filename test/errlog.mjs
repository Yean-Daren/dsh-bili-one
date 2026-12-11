// test/errlog.mjs —— 错误快照与调用日志的回归（node --test test/errlog.mjs）
// 覆盖她施工单的四条硬要求：脱敏正确 / 超 500 行滚动 / 坏 JSON 不抛 / 写不出来的目录不抛。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeErrLog, redact } from '../lib/errlog.mjs'

function tmp() {
  return mkdtempSync(join(tmpdir(), 'errlog-'))
}

test('redact: 顶层 token/cookie/session 键脱敏', () => {
  const out = redact({ token: 'a', cookie: 'b', session: 'c', keep: 1 })
  assert.equal(out.token, '***')
  assert.equal(out.cookie, '***')
  assert.equal(out.session, '***')
  assert.equal(out.keep, 1)
})

test('redact: 大小写不敏感且命中词根（SessionID/tokenValue）', () => {
  const out = redact({ Cookie: 'x', SESSION_ID: 'y', tokenValue: 'z', soak: 'n' })
  assert.equal(out.Cookie, '***')
  assert.equal(out.SESSION_ID, '***')
  assert.equal(out.tokenValue, '***')
  assert.equal(out.soak, 'n') // 「soak」含 a-o-a，不是 cookie 词根
})

test('redact: 深嵌套也脱敏，且不改动入参', () => {
  const args = { bvid: 'BV1', meta: { cookie: 'secret', list: [{ token: 't' }] } }
  const out = redact(args)
  assert.equal(out.meta.cookie, '***')
  assert.equal(out.meta.list[0].token, '***')
  assert.equal(args.meta.cookie, 'secret') // 原对象未被动
})

test('recordRun: 追加一行合法 JSONL，含五个字段', () => {
  const d = tmp()
  const log = makeErrLog({ dir: d })
  log.recordRun({ op: 'bili_search', ok: true, elapsedMs: 12, code: '' })
  const lines = readFileSync(join(d, 'runs.jsonl'), 'utf8').trim().split('\n')
  assert.equal(lines.length, 1)
  const e = JSON.parse(lines[0])
  assert.equal(e.op, 'bili_search')
  assert.equal(e.ok, true)
  assert.equal(e.elapsedMs, 12)
  assert.ok(e.when)
  rmSync(d, { recursive: true, force: true })
})

test('readRuns: 返回最近 N 条，新→旧', () => {
  const d = tmp()
  const log = makeErrLog({ dir: d })
  for (let i = 1; i <= 5; i++) log.recordRun({ op: `op${i}`, ok: true })
  const runs = log.readRuns(3)
  assert.equal(runs.length, 3)
  assert.equal(runs[0].op, 'op5')
  assert.equal(runs[2].op, 'op3')
  rmSync(d, { recursive: true, force: true })
})

test('超 500 行滚动截断：文件只留最近 500 行', () => {
  const d = tmp()
  const log = makeErrLog({ dir: d })
  for (let i = 1; i <= 502; i++) log.recordRun({ op: `o${i}`, ok: true })
  const lines = readFileSync(join(d, 'runs.jsonl'), 'utf8').trim().split('\n')
  assert.equal(lines.length, 500)
  assert.equal(JSON.parse(lines[0]).op, 'o3')   // 最早的 1、2 行被滚掉
  assert.equal(JSON.parse(lines[499]).op, 'o502')
  rmSync(d, { recursive: true, force: true })
})

test('recordError: 落全字段快照，args 已脱敏', () => {
  const d = tmp()
  const log = makeErrLog({ dir: d })
  const err = new Error('boom')
  err.code = 'EBOOM'
  log.recordError(err, { op: 'bili_reply', args: { bvid: 'BV1', cookie: 's' }, hint: '重试', elapsedMs: 5 })
  const snap = log.readLastError()
  assert.equal(snap.op, 'bili_reply')
  assert.equal(snap.code, 'EBOOM')
  assert.equal(snap.message, 'boom')
  assert.equal(snap.hint, '重试')
  assert.equal(snap.args.cookie, '***')
  assert.equal(snap.args.bvid, 'BV1')
  assert.ok(snap.stack.includes('boom'))
  rmSync(d, { recursive: true, force: true })
})

test('recordError: 非 Error 抛出物（字符串/对象）也不抛', () => {
  const d = tmp()
  const log = makeErrLog({ dir: d })
  log.recordError('plain string fail', { op: 'x' })
  assert.equal(log.readLastError().message, 'plain string fail')
  log.recordError({ code: 'C1', message: 'obj fail' }, { op: 'x' })
  assert.equal(log.readLastError().code, 'C1')
  log.recordError(undefined, { op: 'x' }) // undefined 也不抛
  rmSync(d, { recursive: true, force: true })
})

test('readLastError: 文件不存在 → null', () => {
  const log = makeErrLog({ dir: tmp() })
  assert.equal(log.readLastError(), null)
})

test('readLastError: 坏 JSON → null 不抛', () => {
  const d = tmp()
  mkdirSync(d, { recursive: true })
  writeFileSync(join(d, 'last-error.json'), '{oops', 'utf8')
  assert.equal(makeErrLog({ dir: d }).readLastError(), null)
  rmSync(d, { recursive: true, force: true })
})

test('readRuns: 坏 JSON → [] 不抛', () => {
  const d = tmp()
  mkdirSync(d, { recursive: true })
  writeFileSync(join(d, 'runs.jsonl'), 'not json\n{bad', 'utf8')
  assert.deepEqual(makeErrLog({ dir: d }).readRuns(10), [])
  rmSync(d, { recursive: true, force: true })
})

test('readRuns: 文件不存在 → []', () => {
  assert.deepEqual(makeErrLog({ dir: tmp() }).readRuns(), [])
})

test('写只读目录不抛：dir 指向一个已存在的文件路径', () => {
  const d = tmp()
  const asFile = join(d, 'occupied')
  writeFileSync(asFile, 'x', 'utf8')
  const log = makeErrLog({ dir: asFile }) // mkdir 会撞 ENOENT/EEXIST 类错误
  assert.doesNotThrow(() => log.recordRun({ op: 'x', ok: true }))
  assert.doesNotThrow(() => log.recordError(new Error('e'), { op: 'x' }))
  assert.doesNotThrow(() => log.readLastError())
  rmSync(d, { recursive: true, force: true })
})

test('dir 缺省：四个函数全部 no-op 不抛', () => {
  const log = makeErrLog()
  assert.doesNotThrow(() => log.recordRun({ op: 'x', ok: true }))
  assert.doesNotThrow(() => log.recordError(new Error('e'), { op: 'x' }))
  assert.equal(log.readLastError(), null)
  assert.deepEqual(log.readRuns(), [])
})

test('dir 参数即一切：不读任何环境变量（BILI_ONE_HOME 设脏也不影响）', () => {
  const d = tmp()
  process.env.BILI_ONE_HOME = 'D:/should/not/be/used'
  const log = makeErrLog({ dir: d })
  log.recordRun({ op: 'x', ok: true })
  assert.ok(existsSync(join(d, 'runs.jsonl')))
  assert.ok(!existsSync('D:/should/not/be/used'))
  delete process.env.BILI_ONE_HOME
  rmSync(d, { recursive: true, force: true })
})

test('redact: B 站真实凭证键名也脱（验收时补的漏洞）', () => {
  const out = redact({
    SESSDATA: 'abc',
    bili_jct: 'def',
    DedeUserID: '123',
    buvid3: 'xyz',
    access_key: 'k',
    refresh_token: 'r',
    csrf: 'c',
    normal: 'keep',
    bvid: 'BV1xx',
  })
  for (const k of ['SESSDATA', 'bili_jct', 'DedeUserID', 'buvid3', 'access_key', 'refresh_token', 'csrf']) {
    assert.equal(out[k], '***', `${k} 必须脱敏`)
  }
  assert.equal(out.normal, 'keep', '普通字段不能被误脱')
  assert.equal(out.bvid, 'BV1xx', 'bvid 不是凭证，不该脱')
})

test('recordError: 真实凭证结构整个进快照也脱干净', () => {
  const dir = mkdtempSync(join(tmpdir(), 'errlog-cred-'))
  const log = makeErrLog({ dir })
  log.recordError(new Error('boom'), {
    op: 'bili_reply',
    args: { cookies: { SESSDATA: 'secret-value', bili_jct: 'jct-value' }, bvid: 'BV1xx' },
  })
  const raw = readFileSync(join(dir, 'last-error.json'), 'utf8')
  assert.ok(!raw.includes('secret-value'), 'SESSDATA 值不能出现在文件里')
  assert.ok(!raw.includes('jct-value'), 'bili_jct 值不能出现在文件里')
  assert.ok(raw.includes('BV1xx'), '非凭证字段应保留')
})
