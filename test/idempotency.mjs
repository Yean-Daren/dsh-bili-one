/**
 * test/idempotency.mjs —— 幂等键派生与命中语义（2026-12-11）
 *
 * 重点守的是这一条：**护栏理由这类元参数不能进幂等键**。
 * 原来的全参数哈希里混着 reason，模型重试时换个说法 → 键变了 → 同一句话发两遍。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { hashArgs, META_ARGS, withIdempotency, _resetIdempotency, defaultStore } from '../lib/idempotency.mjs'

const base = { bvid: 'BV1YsjG6aEwZ', text: '这条视频的运镜很有意思', reason: '本人让我评价一下' }

test('同参数恒同键', () => {
  assert.equal(hashArgs(base), hashArgs({ ...base }))
})

test('键顺序不影响结果', () => {
  const a = { bvid: 'BV1', text: 't', rpid: 0 }
  const b = { rpid: 0, text: 't', bvid: 'BV1' }
  assert.equal(hashArgs(a), hashArgs(b))
})

test('reason 措辞变化不改键（这是原来重发的根因）', () => {
  const a = { ...base, reason: '本人让我评价一下' }
  const b = { ...base, reason: '主人说的，去留个言' }
  assert.equal(hashArgs(a), hashArgs(b))
})

test('force 开关不改键', () => {
  assert.equal(hashArgs({ ...base, force: false }), hashArgs({ ...base, force: true }))
})

test('personaSentence / personaCandidateId 不改键', () => {
  const a = hashArgs(base)
  assert.equal(hashArgs({ ...base, personaSentence: '随便一句人格台词' }), a)
  assert.equal(hashArgs({ ...base, personaCandidateId: 'cand-42' }), a)
})

test('requestId 自身不进哈希（它单独参与）', () => {
  assert.equal(hashArgs(base), hashArgs({ ...base, requestId: 'abc-123' }))
})

test('正文变化必须改键', () => {
  assert.notEqual(hashArgs(base), hashArgs({ ...base, text: '换一句话' }))
})

test('bvid 变化必须改键（不同视频同文不算重复）', () => {
  assert.notEqual(hashArgs(base), hashArgs({ ...base, bvid: 'BV1other' }))
})

test('只差元参数的对象仍然等价（嵌套也剔）', () => {
  const a = { bvid: 'BV1', text: 'x', extra: { reason: 'A', k: 1 } }
  const b = { bvid: 'BV1', text: 'x', extra: { reason: 'B', k: 1 } }
  assert.equal(hashArgs(a), hashArgs(b))
})

test('元参数表包含关键的四个', () => {
  for (const k of ['reason', 'force', 'personaSentence', 'requestId']) assert.ok(META_ARGS.has(k), k)
})

test('withIdempotency：同键第二次返回首次结果并标重放', async () => {
  _resetIdempotency()
  let calls = 0
  const store = { file: null }
  const fn = async () => { calls += 1; return { ok: true, rpid: 1001 } }
  const r1 = await withIdempotency(store, 'k1', fn)
  const r2 = await withIdempotency(store, 'k1', fn)
  assert.equal(calls, 1)
  assert.equal(r1.rpid, 1001)
  assert.equal(r2.rpid, 1001)
  assert.equal(r2.idempotentReplay, true)
  assert.equal(r1.idempotentReplay, undefined, '首次结果不该被污染')
})

test('withIdempotency：空键直通不记表', async () => {
  _resetIdempotency()
  let calls = 0
  const fn = async () => { calls += 1; return { ok: true } }
  await withIdempotency({ file: null }, '', fn)
  await withIdempotency({ file: null }, '', fn)
  assert.equal(calls, 2)
})

test('withIdempotency：落盘后重新载入仍命中', async () => {
  _resetIdempotency()
  const dir = mkdtempSync(join(tmpdir(), 'idem-'))
  try {
    const store = defaultStore(dir)
    let calls = 0
    await withIdempotency(store, 'k-file', async () => { calls += 1; return { ok: true, rpid: 7 } })
    assert.ok(JSON.parse(readFileSync(join(dir, 'idempotency.json'), 'utf8'))['k-file'])

    _resetIdempotency() // 模拟进程重启：内存清空，只剩磁盘
    const again = await withIdempotency(store, 'k-file', async () => { calls += 1; return { ok: true, rpid: 99 } })
    assert.equal(calls, 1, '重启后不该再执行一次')
    assert.equal(again.rpid, 7)
    assert.equal(again.idempotentReplay, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('withIdempotency：坏落盘文件当空处理不抛', async () => {
  _resetIdempotency()
  const dir = mkdtempSync(join(tmpdir(), 'idem-'))
  try {
    writeFileSync(join(dir, 'idempotency.json'), '{不是合法 JSON', 'utf8')
    let calls = 0
    const r = await withIdempotency(defaultStore(dir), 'k-bad', async () => { calls += 1; return { ok: true } })
    assert.equal(calls, 1)
    assert.equal(r.ok, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
