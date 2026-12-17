/**
 * UID → 昵称解析测试：normUid / createUserLookup + 接线断言。
 * 参考 dsh-bili-pond 的 resolve-user（call user_info 取 name）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normUid, createUserLookup } from '../lib/user-lookup.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

test('normUid：纯数字串/数字都过，原样字符串返回', () => {
  assert.equal(normUid(2), '2')
  assert.equal(normUid('45123193'), '45123193')
  assert.equal(normUid(' 123 '), '123')
  assert.equal(normUid('00123'), '00123')
})

test('normUid：非数字/空/0 都拒', () => {
  for (const v of ['', '  ', null, undefined, 'abc', '12a', '123456789012345678901', '000', 0, '0', '１２３']) {
    assert.equal(normUid(v), '', `应拒绝 ${JSON.stringify(v)}`)
  }
})

test('resolve：成功取 name，face 补协议、sign 截 80', async () => {
  const stub = {
    user: async (mid) => ({ ok: true, data: { mid: Number(mid), name: '影视飓风', face: '//i0.hdslb.com/x.jpg', sign: 's'.repeat(200), level: 6 } }),
  }
  const r = await createUserLookup(stub).resolve('946974', { sessdata: 'x' })
  assert.equal(r.ok, true)
  assert.equal(r.uid, '946974')
  assert.equal(r.name, '影视飓风')
  assert.equal(r.face, 'https://i0.hdslb.com/x.jpg')
  assert.equal(r.sign.length, 80)
  assert.equal(r.level, 6)
})

test('resolve：name 缺失 → 解析不到昵称', async () => {
  const r = await createUserLookup({ user: async () => ({ ok: true, data: { name: '  ' } }) }).resolve('999', {})
  assert.equal(r.ok, false)
  assert.equal(r.why, '解析不到昵称（UID 可能不存在）')
})

test('resolve：接口失败 → 透传 why', async () => {
  const r = await createUserLookup({ user: async () => ({ ok: false, why: '-404 啥都木有' }) }).resolve('999', {})
  assert.equal(r.ok, false)
  assert.equal(r.why, '-404 啥都木有')
})

test('resolve：抛错不炸，包成 ok:false', async () => {
  const r = await createUserLookup({ user: async () => { throw new Error('boom') } }).resolve('999', {})
  assert.equal(r.ok, false)
  assert.match(r.why, /boom/)
})

test('resolve：坏 uid 不发请求', async () => {
  let called = 0
  const r = await createUserLookup({ user: async () => { called++; return { ok: true, data: { name: 'x' } } } }).resolve('abc', {})
  assert.equal(r.ok, false)
  assert.match(r.why, /纯数字/)
  assert.equal(called, 0)
})

test('resolve：没凭证直接回', async () => {
  const r = await createUserLookup({ user: async () => ({ ok: true, data: { name: 'x' } }) }).resolve('2', null)
  assert.equal(r.ok, false)
  assert.match(r.why, /凭证/)
})

test('接线：index.js 用 createUserLookup，bili_whoami 有 uid/mid 参数', () => {
  const src = read('index.js')
  assert.match(src, /import \{ createUserLookup \} from '\.\/lib\/user-lookup\.mjs'/)
  assert.match(src, /const userLookup = createUserLookup\(\{ user: \(mid, cred\) => reader\.user\(mid, cred\) \}\)/)
  const i = src.indexOf("name: 'bili_whoami'")
  assert.ok(i > 0)
  const seg = src.slice(i, i + 1800)
  assert.match(seg, /uid: \{ type: 'string'/)
  assert.match(seg, /mid: \{ type: 'string'/)
  assert.match(seg, /asId\(args\?\.uid \?\? args\?\.mid \?\? ''\)/)
  assert.match(seg, /userLookup\.resolve\(target, cred\)/)
  // 不传 uid 时仍走原来的登录账号查询
  assert.match(seg, /reader\.user\(cred\.dedeuserid, cred\)/)
})

test('接线：box/groups.mjs 描述带上 uid', () => {
  const g = read('box/groups.mjs')
  const line = g.split(/\r?\n/).find((l) => l.includes('whoami:') && l.includes("'sys'"))
  assert.ok(line, 'groups 里要有 whoami 这一行')
  assert.match(line, /UID 解析成昵称/)
  assert.match(line, /uid \/ mid/)
})
