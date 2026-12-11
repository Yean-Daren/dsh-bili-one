// test/trim.mjs —— 长返回收窄的回归（node --test test/trim.mjs）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, chmodSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { trimForModel, looksJson } from '../lib/trim.mjs'

const tmp = () => mkdtempSync(join(tmpdir(), 'trim-'))

test('短文本原样返回，不落盘', () => {
  const dir = tmp()
  const r = trimForModel('短', { cap: 100, dir })
  assert.equal(r.text, '短')
  assert.equal(r.trimmed, false)
  assert.equal(r.file, null)
})

test('恰好等于 cap 也不收窄', () => {
  const s = 'a'.repeat(100)
  const r = trimForModel(s, { cap: 100, dir: tmp() })
  assert.equal(r.trimmed, false)
  assert.equal(r.text, s)
})

test('普通长文本 → 保留开头 head 字 + 尾行给绝对路径', () => {
  const dir = tmp()
  const s = 'A'.repeat(500) + 'B'.repeat(5000)
  const r = trimForModel(s, { cap: 600, head: 200, dir, tag: 'info' })
  assert.equal(r.trimmed, true)
  assert.ok(r.file && existsSync(r.file), '全文要落盘')
  assert.equal(r.file.startsWith(dir), true, '路径是绝对路径')
  assert.ok(r.text.startsWith('A'.repeat(200)), '前半是原文开头')
  assert.ok(r.text.includes(r.file), '尾行带路径')
  assert.equal(r.originalLength, s.length)
})

test('尾段本身计入 cap：结果总长不超过 cap', () => {
  const dir = tmp()
  const s = 'x'.repeat(99999)
  const cap = 400
  const r = trimForModel(s, { cap, head: 390, dir })
  assert.ok(r.text.length <= cap, `实际 ${r.text.length} 不该超过 ${cap}`)
})

test('JSON 类超长 → 整体落盘、一个字符片段都不回', () => {
  const dir = tmp()
  const s = JSON.stringify({ rows: Array.from({ length: 500 }, (_, i) => ({ i, t: 'x'.repeat(30) })) })
  const r = trimForModel(s, { cap: 500, dir })
  assert.equal(r.trimmed, true)
  assert.equal(r.text.includes('"rows"'), false, '不能回半截 JSON')
  assert.ok(r.text.includes('不要尝试'))
  // 落盘内容是完整原文，能 parse
  assert.deepEqual(JSON.parse(readFileSync(r.file, 'utf8')), JSON.parse(s))
})

test('JSON 判定先剥 [source: …] 前缀', () => {
  assert.equal(looksJson('[source: x] {"a":1}'), true)
  assert.equal(looksJson('[source: x] plain text'), false)
})

test('落盘失败 → 原样返回，不截（正确性优先）', () => {
  // 造一个必定写不进去的目录：用文件冒充目录
  const base = tmp()
  const notDir = join(base, 'iamfile')
  writeFileSync(notDir, 'x')
  const s = 'y'.repeat(9000)
  const r = trimForModel(s, { cap: 500, dir: notDir })
  assert.equal(r.trimmed, false)
  assert.equal(r.text, s)
  assert.equal(r.file, null)
})

test('noPersist + JSON 超长 → 明说未落盘，不假装存过', () => {
  const s = JSON.stringify({ rows: Array.from({ length: 300 }, (_, i) => ({ i })) })
  const r = trimForModel(s, { cap: 400, dir: tmp(), noPersist: true })
  assert.equal(r.trimmed, true)
  assert.equal(r.file, null)
  assert.ok(r.text.includes('未落盘'))
  assert.equal(r.text.includes('已存'), false)
})

test('同毫秒内连续落盘不互相覆盖', () => {
  const dir = tmp()
  const a = trimForModel('a'.repeat(1000), { cap: 100, dir, tag: 'same' })
  const b = trimForModel('b'.repeat(1000), { cap: 100, dir, tag: 'same' })
  assert.notEqual(a.file, b.file)
  assert.equal(readFileSync(a.file, 'utf8').startsWith('a'), true)
  assert.equal(readFileSync(b.file, 'utf8').startsWith('b'), true)
})
