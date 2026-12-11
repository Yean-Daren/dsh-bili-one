/**
 * test/write-audit.mjs —— 写操作审计账本的单元测试。
 * 跑法：`node --test test/write-audit.mjs`
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { record, markVerified, pending, stats, tail, argsHashOf, fileOf, DEFAULT_MAX } from '../lib/write-audit.mjs'

const tmp = () => mkdtempSync(join(tmpdir(), 'bili-wa-'))

test('record 落一行，返回 id', () => {
  const dir = tmp()
  const r = record(dir, { op: 'bili_reply', target: 'BV1xx411c7mD', requestId: 'req-1' })
  assert.equal(r.ok, true)
  assert.match(r.id, /^[0-9a-f-]{36}$/)
  const file = fileOf(dir)
  assert.ok(existsSync(file))
  const lines = readFileSync(file, 'utf8').trim().split('\n')
  assert.equal(lines.length, 1)
  const e = JSON.parse(lines[0])
  assert.equal(e.kind, 'write')
  assert.equal(e.op, 'bili_reply')
  assert.equal(e.target, 'BV1xx411c7mD')
  assert.equal(e.ok, true)
})

test('record 缺 op → ok:false，不写盘', () => {
  const dir = tmp()
  const r = record(dir, { target: 'x' })
  assert.equal(r.ok, false)
  assert.match(r.why, /缺 op/)
  assert.equal(existsSync(fileOf(dir)), false)
})

test('pending 捞到未验证的写，markVerified 后消失', () => {
  const dir = tmp()
  const a = record(dir, { op: 'bili_reply', target: 'BV1' })
  const b = record(dir, { op: 'bili_send_message', target: '42' })
  let p = pending(dir)
  assert.equal(p.length, 2)
  assert.deepEqual(p.map((x) => x.id).sort(), [a.id, b.id].sort())

  const m = markVerified(dir, a.id, { found: true, note: 'rpid 命中' })
  assert.equal(m.ok, true)
  p = pending(dir)
  assert.equal(p.length, 1)
  assert.equal(p[0].id, b.id)
})

test('ok:false 的写不进 pending', () => {
  const dir = tmp()
  record(dir, { op: 'bili_reply', target: 'BV1', ok: false, why: '风控' })
  assert.equal(pending(dir).length, 0)
  assert.equal(stats(dir).failed, 1)
})

test('same args → same hash；不同 args → 不同 hash', () => {
  const h1 = argsHashOf({ bvid: 'BV1', text: 'hi' })
  const h2 = argsHashOf({ bvid: 'BV1', text: 'hi' })
  const h3 = argsHashOf({ bvid: 'BV1', text: 'hi!' })
  assert.equal(h1, h2)
  assert.notEqual(h1, h3)
  assert.equal(h1.length, 16)
})

test('stats 汇总：总数 / 已验证 / 待复核 / 按 op', () => {
  const dir = tmp()
  const a = record(dir, { op: 'bili_reply', target: 'BV1' })
  record(dir, { op: 'bili_reply', target: 'BV2' })
  record(dir, { op: 'bili_del_reply', target: 'BV3' })
  markVerified(dir, a.id, { found: true })
  const s = stats(dir)
  assert.equal(s.total, 3)
  assert.equal(s.verified, 1)
  assert.equal(s.pending, 2)
  assert.equal(s.failed, 0)
  assert.equal(s.byOp.bili_reply, 2)
  assert.equal(s.byOp.bili_del_reply, 1)
})

test('withinMs 之外的老记录不进 pending', () => {
  const dir = tmp()
  const old = new Date(Date.now() - 48 * 3600 * 1000)
  record(dir, { op: 'bili_reply', target: 'BVold', now: old })
  const fresh = record(dir, { op: 'bili_reply', target: 'BVnew' })
  const p = pending(dir, { withinMs: 24 * 3600 * 1000 })
  assert.equal(p.length, 1)
  assert.equal(p[0].id, fresh.id)
})

test('坏行（半截 JSON / 非对象）直接跳过，不影响好行', () => {
  const dir = tmp()
  const a = record(dir, { op: 'bili_reply', target: 'BV1' })
  writeFileSync(fileOf(dir), '{"kind":"write","broken"\nnot json\n\n', { flag: 'a' })
  const p = pending(dir)
  assert.equal(p.length, 1)
  assert.equal(p[0].id, a.id)
})

test('超上限滚动：保留尾部，最早的被丢', () => {
  const dir = tmp()
  const first = record(dir, { op: 'bili_reply', target: 'BV-first' })
  for (let i = 0; i < DEFAULT_MAX; i++) record(dir, { op: 'bili_reply', target: 'BV-' + i })
  const s = stats(dir)
  // 滚过一次后行数应明显小于总写入数
  assert.ok(s.total < DEFAULT_MAX + 1, `total=${s.total} 应小于写入数`)
  const ids = new Set(tail(dir, DEFAULT_MAX).map((e) => e.id))
  assert.equal(ids.has(first.id), false, '最早的记录应已被滚掉')
})

test('tail 返回最近 n 条（含 verify 行），顺序按写入', () => {
  const dir = tmp()
  const a = record(dir, { op: 'bili_reply', target: 'BV1' })
  markVerified(dir, a.id, { found: false, note: '没查到' })
  const t = tail(dir, 5)
  assert.equal(t.length, 2)
  assert.equal(t[0].kind, 'write')
  assert.equal(t[1].kind, 'verify')
  assert.equal(t[1].found, false)
})

test('markVerified 缺 id → ok:false', () => {
  const dir = tmp()
  const r = markVerified(dir, null, { found: true })
  assert.equal(r.ok, false)
})

test('record 的 requestId / argsHash 原样落盘（可回溯幂等键）', () => {
  const dir = tmp()
  const h = argsHashOf({ bvid: 'BV1' })
  record(dir, { op: 'bili_reply', target: 'BV1', requestId: 'rid-9', argsHash: h })
  const e = tail(dir, 1)[0]
  assert.equal(e.requestId, 'rid-9')
  assert.equal(e.argsHash, h)
})
