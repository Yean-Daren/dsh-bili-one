/**
 * test/reply-draft.mjs —— 待审回复队列（矩阵 §5.2 P2 reply-draft）
 * 只测 lib/reply-draft.mjs：存、取、列、定案、淘汰、坏文件容错。
 * 全部用临时文件，不碰真实数据目录。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { saveDraft, getDraft, listDrafts, decideDraft, newId, readStore, STORE_VERSION, DEFAULT_MAX } from '../lib/reply-draft.mjs'

const dir = mkdtempSync(join(tmpdir(), 'draft-'))
const f = (n) => join(dir, `d-${n}.json`)
let seq = 0
const fresh = () => f(++seq)

test('saveDraft → getDraft 往返，字段齐', () => {
  const file = fresh()
  const r = saveDraft(file, { bvid: 'BV1xx411c7mD', text: '这条先别发', reason: '拿不准语气', evidence: '标题里的原话' })
  assert.equal(r.ok, true)
  assert.match(r.id, /^d[0-9a-z]+/)
  const d = getDraft(file, r.id)
  assert.equal(d.bvid, 'BV1xx411c7mD')
  assert.equal(d.text, '这条先别发')
  assert.equal(d.reason, '拿不准语气')
  assert.equal(d.evidence, '标题里的原话')
  assert.equal(d.status, 'pending')
  assert.ok(d.at > 0)
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(raw.v, STORE_VERSION)
})

test('超过 max 时淘汰最旧的一条', () => {
  const file = fresh()
  const ids = []
  for (let i = 0; i < 4; i++) {
    const r = saveDraft(file, { bvid: `BV${i}`, text: `第 ${i} 条` }, { max: 3, now: 1000 + i })
    assert.equal(r.ok, true)
    ids.push(r.id)
  }
  assert.equal(getDraft(file, ids[0]), null, '最旧那条被淘汰')
  assert.ok(getDraft(file, ids[3]), '最新那条还在')
  assert.equal(Object.keys(readStore(file).items).length, 3)
})

test('listDrafts 默认只给 pending，按时间倒序，limit 生效', () => {
  const file = fresh()
  const a = saveDraft(file, { text: 'A' }, { now: 100 }).id
  const b = saveDraft(file, { text: 'B' }, { now: 200 }).id
  const c = saveDraft(file, { text: 'C' }, { now: 300 }).id
  decideDraft(file, b, 'dropped', { dropReason: '不要了' }, { now: 400 })
  const list = listDrafts(file, { limit: 10 })
  assert.deepEqual(list.map((x) => x.id), [c, a], 'C 最新在前，B 已弃不在')
  assert.equal(listDrafts(file, { limit: 1 }).length, 1)
  assert.equal(listDrafts(file, { status: 'dropped' }).length, 1)
})

test('decideDraft 改状态 + 记 decidedAt + 合并 extra', () => {
  const file = fresh()
  const id = saveDraft(file, { text: '待定' }, { now: 10 }).id
  const r = decideDraft(file, id, 'sent', { rpid: 322843370081 }, { now: 99 })
  assert.equal(r.ok, true)
  const d = getDraft(file, id)
  assert.equal(d.status, 'sent')
  assert.equal(d.decidedAt, 99)
  assert.equal(d.rpid, '322843370081')
})

test('decideDraft 对不存在 / 非法状态都拒绝，且不写坏账本', () => {
  const file = fresh()
  saveDraft(file, { text: 'x' })
  const r1 = decideDraft(file, 'dnotexist', 'sent')
  assert.equal(r1.ok, false)
  assert.match(r1.why, /没有这条草稿/)
  const id = listDrafts(file)[0].id
  const r2 = decideDraft(file, id, 'whatever')
  assert.equal(r2.ok, false)
  assert.ok(r2.why.includes('状态'))
  assert.equal(getDraft(file, id).status, 'pending', '非法状态不落地')
})

test('坏文件当空账本读，不抛', () => {
  const file = fresh()
  writeFileSync(file, '{ 这不是 json', 'utf8')
  assert.deepEqual(Object.keys(readStore(file).items), [])
  assert.equal(getDraft(file, 'dany'), null)
  assert.deepEqual(listDrafts(file), [])
  const r = saveDraft(file, { text: '坏文件之后还能存' })
  assert.equal(r.ok, true)
  assert.equal(getDraft(file, r.id).text, '坏文件之后还能存')
})

test('newId 不重复', () => {
  const seen = new Set()
  for (let i = 0; i < 500; i++) seen.add(newId(1700000000000 + i, i / 500))
  assert.equal(seen.size, 500)
})

test('默认上限是 200，且空 entry 也能存（只要求 id 与 status）', () => {
  const file = fresh()
  const r = saveDraft(file, {})
  assert.equal(r.ok, true)
  const d = getDraft(file, r.id)
  assert.equal(d.status, 'pending')
  assert.equal(d.text, '')
  assert.equal(DEFAULT_MAX, 200)
  rmSync(dir, { recursive: true, force: true })
})
