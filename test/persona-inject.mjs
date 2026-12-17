/**
 * 人设注入测试：AGENTS.md 读入 / 4000 字截断 / 读不到不占位 / 接线断言。
 * 矩阵 §4.3「人设注入（AGENTS.md 4000 字截断）」（参考 dsh-bili-scroll index.js:1159 promptFor）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PERSONA_LIMIT, loadPersonaDoc, personaBlock } from '../lib/persona-inject.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

const tmp = () => mkdtempSync(join(tmpdir(), 'bili-persona-'))

test('上限常量是 4000', () => {
  assert.equal(PERSONA_LIMIT, 4000)
})

test('没有 AGENTS.md → 空文档、空块', () => {
  const d = tmp()
  try {
    const doc = loadPersonaDoc(d)
    assert.equal(doc.text, '')
    assert.equal(doc.chars, 0)
    assert.equal(doc.truncated, false)
    assert.equal(personaBlock(d), '')
  } finally { rmSync(d, { recursive: true, force: true }) }
})

test('workspace 为空/假值 → 空文档，不抛', () => {
  for (const w of ['', null, undefined]) {
    assert.equal(loadPersonaDoc(w).text, '')
    assert.equal(personaBlock(w), '')
  }
})

test('空文件 / 只有空白 → 空块', () => {
  const d = tmp()
  try {
    writeFileSync(join(d, 'AGENTS.md'), '   \n\t\n')
    assert.equal(loadPersonaDoc(d).text, '')
    assert.equal(personaBlock(d), '')
  } finally { rmSync(d, { recursive: true, force: true }) }
})

test('读得到就带人设块：含内容、头尾标记、不截断提示', () => {
  const d = tmp()
  try {
    writeFileSync(join(d, 'AGENTS.md'), '# 我是谁\n说话软一点\n')
    const doc = loadPersonaDoc(d)
    assert.equal(doc.text, '# 我是谁\n说话软一点')
    assert.equal(doc.truncated, false)
    const b = personaBlock(d)
    assert.ok(b.includes('# 我是谁'))
    assert.ok(b.includes('AGENTS.md'))
    assert.ok(b.includes('人设结束'))
    assert.ok(!b.includes('超过上限'))
  } finally { rmSync(d, { recursive: true, force: true }) }
})

test('BOM 去掉，正文不乱', () => {
  const d = tmp()
  try {
    writeFileSync(join(d, 'AGENTS.md'), '\ufeff你好')
    assert.equal(loadPersonaDoc(d).text, '你好')
  } finally { rmSync(d, { recursive: true, force: true }) }
})

test('超过 4000 字 → 只取前 4000 字，truncated:true，块里写明', () => {
  const d = tmp()
  try {
    const big = '甲'.repeat(5000)
    writeFileSync(join(d, 'AGENTS.md'), big)
    const doc = loadPersonaDoc(d)
    assert.equal(doc.text.length, PERSONA_LIMIT)
    assert.equal(doc.chars, 5000)
    assert.equal(doc.truncated, true)
    const b = personaBlock(d)
    assert.ok(b.includes('超过上限 4000'))
    assert.ok(!b.includes('甲'.repeat(4001)))
  } finally { rmSync(d, { recursive: true, force: true }) }
})

test('刚好 4000 字 → 不算截断', () => {
  const d = tmp()
  try {
    writeFileSync(join(d, 'AGENTS.md'), 'a'.repeat(PERSONA_LIMIT))
    const doc = loadPersonaDoc(d)
    assert.equal(doc.truncated, false)
    assert.equal(doc.text.length, PERSONA_LIMIT)
  } finally { rmSync(d, { recursive: true, force: true }) }
})

test('接线：index.js import 了 personaBlock', () => {
  const src = read('index.js')
  assert.ok(/import\s*\{\s*personaBlock\s*\}\s*from\s*'\.\/lib\/persona-inject\.mjs'/.test(src))
})

test('接线：runSubagent 把 personaBlock(cfg.workspace) 拼进 fullPrompt，并送进 startActivation 的 request.prompt', () => {
  const src = read('index.js')
  assert.ok(src.includes('const fullPrompt = prompt + personaBlock(cfg.workspace)'))
  assert.ok(src.includes('prompt: fullPrompt,'))
  // fullPrompt 必须是写在 startActivation 请求之前、且 request 里的 prompt 用的是 fullPrompt
  const iFull = src.indexOf('const fullPrompt = prompt + personaBlock(cfg.workspace)')
  const iStart = src.indexOf('const started = await sub.startActivation({', iFull)
  const iPrompt = src.indexOf('prompt: fullPrompt,', iStart)
  assert.ok(iFull > 0 && iStart > iFull && iPrompt > iStart)
})
