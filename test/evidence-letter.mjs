import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { validateLetter, evidenceUrl, LETTER_FIELDS, MAX_EVIDENCE } from '../lib/evidence-letter.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = readFileSync(join(root, 'index.js'), 'utf8')

const base = { encounter: '看了这个视频', facts: '第三分钟讲了原理', missing: '作者没说结论' }

test('合法信笺：八字段齐全 + 证据在时长内 → ok', () => {
  const r = validateLetter({ ...base, evidence: [{ at: 12.7, claim: '讲了原理' }] }, 100)
  assert.equal(r.ok, true)
  assert.equal(r.letter.evidence.length, 1)
  assert.equal(r.letter.evidence[0].at, 12.7)
  assert.equal(r.letter.encounter, '看了这个视频')
})

test('八字段表固定（顺序对齐 humanism）', () => {
  assert.deepEqual(LETTER_FIELDS, ['encounter', 'facts', 'author_view', 'inference', 'previous_judgment', 'revision', 'missing', 'next_response'])
})

test('缺 encounter / missing 被拒', () => {
  assert.equal(validateLetter({ facts: 'x', missing: 'y' }, 100).ok, false)
  assert.equal(validateLetter({ facts: 'x', encounter: 'y' }, 100).ok, false)
})

test('evidence.at 越界被拒（负数 / 超过时长）', () => {
  assert.equal(validateLetter({ ...base, evidence: [{ at: -1, claim: 'x' }] }, 100).ok, false)
  assert.equal(validateLetter({ ...base, evidence: [{ at: 100.1, claim: 'x' }] }, 100).ok, false)
})

test('evidence.at 边界 0 与 duration 合法', () => {
  assert.equal(validateLetter({ ...base, evidence: [{ at: 0, claim: 'x' }, { at: 100, claim: 'y' }] }, 100).ok, true)
})

test('evidence.at 非数字被拒', () => {
  assert.equal(validateLetter({ ...base, evidence: [{ at: '12', claim: 'x' }] }, 100).ok, false)
  assert.equal(validateLetter({ ...base, evidence: [{ at: NaN, claim: 'x' }] }, 100).ok, false)
})

test('facts / author_view 非空却没证据被拒', () => {
  assert.equal(validateLetter({ ...base }, 100).ok, false)
  assert.equal(validateLetter({ encounter: 'e', missing: 'm', author_view: '我认为…' }, 100).ok, false)
})

test('只有 encounter + missing、无可证据字段 → 空证据合法', () => {
  assert.equal(validateLetter({ encounter: 'e', missing: 'm' }, 100).ok, true)
})

test('未知字段被拒', () => {
  assert.equal(validateLetter({ ...base, foo: 'bar' }, 100).ok, false)
})

test('证据超过 20 条被拒', () => {
  const ev = Array.from({ length: MAX_EVIDENCE + 1 }, (_, i) => ({ at: i, claim: 'c' }))
  assert.equal(validateLetter({ ...base, evidence: ev }, 100).ok, false)
})

test('单条 claim 超过 2000 字被拒', () => {
  assert.equal(validateLetter({ ...base, evidence: [{ at: 1, claim: 'x'.repeat(2001) }] }, 100).ok, false)
  assert.equal(validateLetter({ ...base, evidence: [{ at: 1, claim: 'x'.repeat(2000) }] }, 100).ok, true)
})

test('字段非字符串 / 超长被拒', () => {
  assert.equal(validateLetter({ ...base, revision: 123 }, 100).ok, false)
  assert.equal(validateLetter({ ...base, revision: 'x'.repeat(12001), evidence: [{ at: 1, claim: 'c' }] }, 100).ok, false)
})

test('duration 非法被拒', () => {
  assert.equal(validateLetter({ ...base, evidence: [{ at: 1, claim: 'c' }] }, 0).ok, false)
  assert.equal(validateLetter({ ...base, evidence: [{ at: 1, claim: 'c' }] }, NaN).ok, false)
})

test('evidenceUrl 补 &t= 并 floor 小数', () => {
  assert.equal(evidenceUrl('BV1xx411c7mD', 12.9), 'https://www.bilibili.com/video/BV1xx411c7mD?t=12')
})

test('接线：index.js 有路由 + import', () => {
  assert.match(src, /'POST \/evidence-letter': route\('POST', '\/evidence-letter'/)
  assert.match(src, /from '\.\/lib\/evidence-letter\.mjs'/)
  const at = src.indexOf("'POST /evidence-letter'")
  const block = src.slice(at, at + 900)
  assert.match(block, /bili\.videoInfo\(bvid, readCred\(\)\)/)
  assert.match(block, /validateEvidenceLetter\(body\?\.letter, dur\)/)
  assert.match(block, /evidenceLetterUrl\(bvid, e\.at\)/)
})
