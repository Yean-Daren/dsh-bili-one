/**
 * 守护提示词自动注入（矩阵 :227）：bili_guard 扫完把待回候选落盘 guard-pending.json，
 * 下一轮 scan 提示词自动带上（带 rpid / 1-3 句 ≤120 字 / 末尾一表情）；已回复过的 rpid 过滤掉。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { pendingGuardItems, guardPromptPart, readGuardAnswered, appendGuardLog } from '../lib/reply-guard.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')
const IDX = read('index.js')

test('pendingGuardItems：去掉已回过的 rpid，保持原顺序', () => {
  const items = [
    { rpid: '111', content: 'a' },
    { rpid: '222', content: 'b' },
    { rpid: '333', content: 'c' },
  ]
  const left = pendingGuardItems(items, new Set(['222']))
  assert.deepEqual(left.map((x) => x.rpid), ['111', '333'])
})

test('pendingGuardItems：缺 rpid 的丢掉；空/坏输入不炸', () => {
  assert.deepEqual(pendingGuardItems([null, {}, { rpid: '' }, { rpid: '9' }], new Set()).map((x) => x.rpid), ['9'])
  assert.deepEqual(pendingGuardItems(null, new Set()), [])
  assert.deepEqual(pendingGuardItems([{ rpid: '5' }], undefined), [{ rpid: '5' }])
  assert.deepEqual(pendingGuardItems([{ id: '7' }], new Set(['7'])), [])
})

test('guardPromptPart：带 rpid/bvid/toUid 与「1-3 句、≤120 字、末尾一个表情」要求', () => {
  const txt = guardPromptPart([{ rpid: '111', bvid: 'BV1Eqnb6AEsM', mid: '42', nickname: '小明', content: '问个问题', kind: 'comment' }])
  assert.match(txt, /rpid=111/)
  assert.match(txt, /bvid=BV1Eqnb6AEsM/)
  assert.match(txt, /toUid=42/)
  assert.match(txt, /1-3 句/)
  assert.match(txt, /≤120 字/)
  assert.match(txt, /末尾一个表情/)
})

test('guardPromptPart：空列表不给提示词', () => {
  assert.equal(guardPromptPart([]), '')
  assert.equal(guardPromptPart(null), '')
})

test('index.js：bili_guard 扫完写 guard-pending.json（只有 ok 才写）', () => {
  assert.match(IDX, /guard-pending\.json/)
  assert.match(IDX, /if \(r\?\.ok\) atomicWriteJson\(join\(paths\.dir, 'guard-pending\.json'\)/)
  assert.match(IDX, /items: pending/)
})

test('index.js：buildScanPrompt 自动拼入未回候选', () => {
  const i = IDX.indexOf('function buildScanPrompt')
  const body = IDX.slice(i, i + 2400)
  assert.match(body, /guard-pending\.json/)
  assert.match(body, /pendingGuardItems\(gpend\?\.items \|\| \[\], ans\.all\)/)
  assert.match(body, /pickTemplate\('guard', guardPromptPart\(todo\), cfg\.promptOverrides\)/)
  assert.match(body, /\+ guardPart/)
})

test('index.js：从 reply-guard 导入 pendingGuardItems', () => {
  assert.match(IDX, /import \{ makeReplyGuard, guardPromptPart, readGuardAnswered, appendGuardLog, readGuardLog, pendingGuardItems \} from '\.\/lib\/reply-guard\.mjs'/)
})

test('端到端：落盘 → 账本已回 → 过滤 → 提示词只剩未回的', () => {
  const dir = mkdtempSync(join(tmpdir(), 'g-inj-'))
  try {
    const pend = join(dir, 'guard-pending.json')
    const log = join(dir, 'guard-log.jsonl')
    writeFileSync(pend, JSON.stringify({ ts: 1, items: [
      { rpid: '111', bvid: 'BV1Eqnb6AEsM', mid: '42', nickname: '甲', content: '这个多少钱？' },
      { rpid: '222', bvid: 'BV1Eqnb6AEsM', mid: '43', nickname: '乙', content: '求教程' },
    ] }), 'utf8')
    appendGuardLog(log, { type: 'reply', ok: true, rpid: '222' })
    const g = JSON.parse(readFileSync(pend, 'utf8'))
    const ans = readGuardAnswered(log)
    const todo = pendingGuardItems(g.items, ans.all)
    assert.deepEqual(todo.map((x) => x.rpid), ['111'])
    const txt = guardPromptPart(todo)
    assert.match(txt, /rpid=111/)
    assert.doesNotMatch(txt, /rpid=222/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
