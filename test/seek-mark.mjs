/**
 * test/seek-mark.mjs —— 双层历史断点续播（矩阵 §5.2 P2 widget）
 * node --test test/seek-mark.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeSeekMark } from '../lib/seek-mark.mjs'

function tmpFile() {
  return join(mkdtempSync(join(tmpdir(), 'sm-')), 'marks.json')
}

test('remember→recall 往返', () => {
  let t = 1000
  const s = makeSeekMark({ file: tmpFile(), now: () => t })
  const r = s.remember('BV1a', 300)
  assert.equal(r.ok, true)
  assert.equal(s.recall('BV1a'), 300)
})

test('recall 不存在的 key 返回 null', () => {
  const s = makeSeekMark({ file: tmpFile(), now: () => 1000 })
  assert.equal(s.recall('BV404'), null)
})

test('merge 两边都有取较大秒（remote 领先）', () => {
  let t = 1000
  const s = makeSeekMark({ file: tmpFile(), now: () => t })
  s.remember('BV1a', 100)
  const out = s.merge([{ key: 'BV1a', sec: 500 }])
  assert.deepEqual(out, [{ key: 'BV1a', localSec: 100, remoteSec: 500, picked: 500, why: 'remote-ahead' }])
  assert.equal(s.recall('BV1a'), 500)
})

test('merge 两边都有取较大秒（local 领先）', () => {
  let t = 1000
  const s = makeSeekMark({ file: tmpFile(), now: () => t })
  s.remember('BV1a', 800)
  const out = s.merge([{ key: 'BV1a', sec: 200 }])
  assert.equal(out[0].picked, 800)
  assert.equal(out[0].why, 'local-ahead')
  assert.equal(s.recall('BV1a'), 800) // 本地不动
})

test('merge 相等 → equal 且不重写', () => {
  let t = 1000
  const s = makeSeekMark({ file: tmpFile(), now: () => t })
  s.remember('BV1a', 300)
  const out = s.merge([{ key: 'BV1a', sec: 300 }])
  assert.equal(out[0].why, 'equal')
  assert.equal(out[0].picked, 300)
})

test('merge 只在一侧存在：只有 remote', () => {
  const s = makeSeekMark({ file: tmpFile(), now: () => 1000 })
  const out = s.merge([{ bvid: 'BV2', sec: 120 }])
  assert.equal(out[0].picked, 120)
  assert.equal(out[0].why, 'only-remote')
  assert.equal(s.recall('BV2'), 120)
})

test('merge 非法秒（负数/NaN/缺失）跳过该条', () => {
  let t = 1000
  const s = makeSeekMark({ file: tmpFile(), now: () => t })
  s.remember('BV1a', 100)
  const out = s.merge([{ key: 'BV1a', sec: -5 }, { key: 'BV1b', sec: NaN }, { key: 'BV1c' }, { nope: 1 }])
  assert.equal(out.length, 0)
  assert.equal(s.recall('BV1a'), 100) // 本地不被脏数据覆盖
})

test('remember 非法秒拒绝（不写脏数据）', () => {
  let t = 1000
  const s = makeSeekMark({ file: tmpFile(), now: () => t })
  assert.equal(s.remember('BVx', -1).ok, false)
  assert.equal(s.remember('BVx', NaN).ok, false)
  assert.equal(s.remember('BVx', Infinity).ok, false)
  assert.equal(s.recall('BVx'), null)
})

test('坏文件当空表，不抛', () => {
  const f = tmpFile()
  writeFileSync(f, 'not json {{{', 'utf8')
  const s = makeSeekMark({ file: f, now: () => 1000 })
  assert.equal(s.recall('BV1a'), null)
  assert.equal(s.remember('BV1a', 50).ok, true) // 覆盖成好表
  const s2 = makeSeekMark({ file: f, now: () => 1000 })
  assert.equal(s2.recall('BV1a'), 50)
})

test('export() 快照拷贝（改快照不影响内部）', () => {
  let t = 1000
  const s = makeSeekMark({ file: tmpFile(), now: () => t })
  s.remember('BV1a', 10)
  const snap = s.export()
  assert.equal(snap.BV1a.sec, 10)
  snap.BV1a.sec = 999
  assert.equal(s.recall('BV1a'), 10)
})

test('落盘失败不挡 remember（file 是同名目录）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sm-ro-'))
  const asDir = join(dir, 'occupied')
  mkdirSync(asDir)
  let t = 1000
  const s = makeSeekMark({ file: asDir, now: () => t })
  const r = s.remember('BV1a', 30)
  assert.equal(r.ok, true)
  assert.equal(r.persisted, false)
  assert.equal(s.recall('BV1a'), 30) // 内存账本继续
})

test('非法参数抛错', () => {
  assert.throws(() => makeSeekMark({}))
})

test('重启后从盘上恢复（新工厂读同一文件）', () => {
  const f = tmpFile()
  let t = 1000
  const s1 = makeSeekMark({ file: f, now: () => t })
  s1.remember('BV1a', 777)
  const s2 = makeSeekMark({ file: f, now: () => t })
  assert.equal(s2.recall('BV1a'), 777)
})
