// test/credibility-store.mjs — 矩阵 X3：三档判定必须落盘
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { verdictOf, record, get, list, stats, readStore, DEFAULT_MAX } from '../lib/credibility-store.mjs'

const tmp = () => join(mkdtempSync(join(tmpdir(), 'credstore-')), 'credibility.json')

test('verdictOf：ok 且不可疑 → trust', () => {
  assert.equal(verdictOf({ credibility: { ok: true }, suspect: false }), 'trust')
})

test('verdictOf：ok 但踩可疑 → doubt', () => {
  assert.equal(verdictOf({ credibility: { ok: true }, suspect: true }), 'doubt')
})

test('verdictOf：ok 不为 true → untrust', () => {
  assert.equal(verdictOf({ credibility: { ok: false } }), 'untrust')
  assert.equal(verdictOf({}), 'untrust')
  assert.equal(verdictOf(null), 'unknown')
})

test('record：合法 bvid 落盘，读得回来且字段完整', () => {
  const f = tmp()
  const r = record(f, 'BV1xx411c7mD', { credibility: { ok: true, speed: { ok: true, wpm: 220 }, keywords: { hit: 2, total: 3 } }, suspect: false, reasons: [] }, { now: Date.parse('2026-12-11T10:00:00Z'), title: '测试视频' })
  assert.equal(r.ok, true)
  assert.equal(r.verdict, 'trust')
  const row = get(f, 'BV1xx411c7mD')
  assert.equal(row.verdict, 'trust')
  assert.equal(row.title, '测试视频')
  assert.equal(row.speed.wpm, 220)
  assert.equal(row.keywords.hit, 2)
  assert.equal(row.at, '2026-12-11T10:00:00.000Z')
})

test('record：非法 bvid 不记，且不创建文件', () => {
  const f = tmp()
  const r = record(f, 'av12345', { credibility: { ok: true } })
  assert.equal(r.ok, false)
  assert.equal(get(f, 'av12345'), null)
})

test('record：skipped 记成 unknown（区别于「不可信」）', () => {
  const f = tmp()
  record(f, 'BV1xx411c7mE', { credibility: { ok: false } }, { skipped: true, why: '字幕过短' })
  const row = get(f, 'BV1xx411c7mE')
  assert.equal(row.verdict, 'unknown')
  assert.equal(row.why, '字幕过短')
})

test('record：同一 bvid 再记一次是覆盖，不是追加', () => {
  const f = tmp()
  record(f, 'BV1xx411c7mF', { credibility: { ok: true }, suspect: false }, { now: 1 })
  record(f, 'BV1xx411c7mF', { credibility: { ok: true }, suspect: true }, { now: 2 })
  assert.equal(stats(f).total, 1)
  assert.equal(get(f, 'BV1xx411c7mF').verdict, 'doubt')
})

test('record：超上限按时间淘汰最旧', () => {
  const f = tmp()
  for (let i = 0; i < 6; i++) {
    record(f, `BV1xx411c7${String.fromCharCode(65 + i)}x`, { credibility: { ok: true }, suspect: false }, { now: 1000 + i, max: 3 })
  }
  const s = stats(f)
  assert.equal(s.total, 3)
  // 最早三条（A/B/C）被淘汰
  assert.equal(get(f, 'BV1xx411c7Ax'), null)
  assert.equal(get(f, 'BV1xx411c7Fx')?.verdict, 'trust')
})

test('list：按时间倒序，verdict=suspect 只要 doubt+untrust', () => {
  const f = tmp()
  record(f, 'BV1xx411c7mG', { credibility: { ok: true }, suspect: false }, { now: 1 })
  record(f, 'BV1xx411c7mH', { credibility: { ok: true }, suspect: true }, { now: 2 })
  record(f, 'BV1xx411c7mJ', { credibility: { ok: false } }, { now: 3 })
  const all = list(f)
  assert.deepEqual(all.items.map((x) => x.bvid), ['BV1xx411c7mJ', 'BV1xx411c7mH', 'BV1xx411c7mG'])
  const sus = list(f, { verdict: 'suspect' })
  assert.equal(sus.items.length, 2)
  assert.ok(sus.items.every((x) => x.verdict === 'doubt' || x.verdict === 'untrust'))
})

test('读坏文件：当空账本，不抛', () => {
  const f = tmp()
  writeFileSync(f, '{ 这不是 json')
  assert.deepEqual(readStore(f).items, {})
  assert.equal(stats(f).total, 0)
  // 坏文件状态下还能正常写入并恢复
  assert.equal(record(f, 'BV1xx411c7mK', { credibility: { ok: true } }).ok, true)
  assert.equal(get(f, 'BV1xx411c7mK').verdict, 'trust')
})

test('账本是合法 JSON 且带版本号', () => {
  const f = tmp()
  record(f, 'BV1xx411c7mL', { credibility: { ok: true } })
  const raw = JSON.parse(readFileSync(f, 'utf8'))
  assert.equal(raw.v, 1)
  assert.ok(raw.items['BV1xx411c7mL'])
})

test('DEFAULT_MAX 是有限上限（不能是 Infinity）', () => {
  assert.ok(Number.isFinite(DEFAULT_MAX) && DEFAULT_MAX > 0)
})
