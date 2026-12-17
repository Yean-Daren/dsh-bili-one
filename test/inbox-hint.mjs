// test/inbox-hint.mjs —— 矩阵 :199 收件箱提示后缀（接线断言 + 纯函数）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { inboxHint, renderWithHint } from '../lib/inbox-hint.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const INDEX = readFileSync(join(HERE, '..', 'index.js'), 'utf8')

test('未读 > 0：尾巴带 N 和 bili_inbox', () => {
  const h = inboxHint({ inboxLastUnread: 3 })
  assert.ok(h.includes('3 条新消息'))
  assert.ok(h.includes('bili_inbox'))
  assert.ok(h.startsWith('\n\n（'))
})

test('未读 0 / 缺字段 / 非法值 → 空串', () => {
  assert.equal(inboxHint({ inboxLastUnread: 0 }), '')
  assert.equal(inboxHint({}), '')
  assert.equal(inboxHint(null), '')
  assert.equal(inboxHint({ inboxLastUnread: 'abc' }), '')
  assert.equal(inboxHint({ inboxLastUnread: -2 }), '')
})

test('数字字符串也认', () => {
  assert.ok(inboxHint({ inboxLastUnread: '5' }).includes('5 条'))
})

test('开关关（inboxOn:false）→ 空串', () => {
  assert.equal(inboxHint({ inboxLastUnread: 9 }, { inboxOn: false }), '')
})

test('小数向下取整，不吐 .5', () => {
  assert.ok(inboxHint({ inboxLastUnread: 2.7 }).includes('2 条'))
})

test('renderWithHint：字符串原样拼', () => {
  assert.equal(renderWithHint('abc', 'X'), 'abcX')
  assert.equal(renderWithHint('abc', ''), 'abc')
})

test('renderWithHint：对象走 JSON 再拼', () => {
  const s = renderWithHint({ ok: true }, 'X')
  assert.ok(s.endsWith('}X'))
  assert.ok(s.includes('"ok": true'))
  assert.equal(renderWithHint({ a: 1 }, ''), JSON.stringify({ a: 1 }, null, 2))
})

test('接线：index.js 引了 inbox-hint 并改 render 走 renderWithHint', () => {
  assert.ok(INDEX.includes("from './lib/inbox-hint.mjs'"))
  assert.ok(INDEX.includes('renderWithHint(v, inboxHintForRender())'))
  assert.ok(INDEX.includes('function inboxHintForRender()'))
  assert.ok(INDEX.includes("cfg.inboxOn === false"))
  assert.ok(INDEX.includes('inboxHint(readJson(paths.state, {}) || {})'))
})
