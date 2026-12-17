/**
 * AGENTS.md 模板测试：没有才写 / 已有不覆盖 / 建目录 / 接线断言。
 * 参考 dsh-bili-pond index.js:3328（existsSync 就直接拒，不覆盖）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AGENTS_TEMPLATE, ensureAgentsTemplate, readAgentsFile } from '../lib/agents-template.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

const tmp = () => mkdtempSync(join(tmpdir(), 'bili-agents-'))

test('模板是骨架：六节标题齐全', () => {
  for (const h of ['# 我是谁（人设）', '## 我是谁', '## 我关心什么', '## 我不关心什么', '## 判断值得看的标准', '## 说话口吻']) {
    assert.ok(AGENTS_TEMPLATE.includes(h), `模板缺 ${h}`)
  }
})

test('没有文件 → 写模板，created:true', () => {
  const d = tmp()
  try {
    const f = join(d, 'AGENTS.md')
    const r = ensureAgentsTemplate(f)
    assert.equal(r.ok, true)
    assert.equal(r.created, true)
    assert.equal(r.path, f)
    assert.equal(readFileSync(f, 'utf8'), AGENTS_TEMPLATE)
  } finally { rmSync(d, { recursive: true, force: true }) }
})

test('已有文件 → 不覆盖，exists:true', () => {
  const d = tmp()
  try {
    const f = join(d, 'AGENTS.md')
    const mine = '# 我自己写的人设\n别动我\n'
    writeFileSync(f, mine, 'utf8')
    const r = ensureAgentsTemplate(f)
    assert.equal(r.ok, false)
    assert.equal(r.exists, true)
    assert.match(r.error, /不会覆盖/)
    assert.equal(readFileSync(f, 'utf8'), mine)
  } finally { rmSync(d, { recursive: true, force: true }) }
})

test('父目录不存在 → 自动建目录再写', () => {
  const d = tmp()
  try {
    const f = join(d, 'ws', 'sub', 'AGENTS.md')
    const r = ensureAgentsTemplate(f)
    assert.equal(r.ok, true)
    assert.ok(existsSync(f))
  } finally { rmSync(d, { recursive: true, force: true }) }
})

test('空路径 / 非字符串 → 明确报错', () => {
  for (const v of ['', '   ', null, undefined]) {
    const r = ensureAgentsTemplate(v)
    assert.equal(r.ok, false)
    assert.ok(r.error)
  }
})

test('readAgentsFile：不存在返回 null，存在返回正文', () => {
  const d = tmp()
  try {
    const f = join(d, 'AGENTS.md')
    assert.equal(readAgentsFile(f), null)
    writeFileSync(f, 'x', 'utf8')
    assert.equal(readAgentsFile(f), 'x')
  } finally { rmSync(d, { recursive: true, force: true }) }
})

test('接线：index.js import 了 ensureAgentsTemplate，且在 linkPersonality 之前调用', () => {
  const s = read('index.js')
  assert.match(s, /import \{ ensureAgentsTemplate \} from '\.\/lib\/agents-template\.mjs'/)
  const a = s.indexOf('ensureAgentsTemplate(agentsFile)')
  const b = s.indexOf('linkPersonality(agentsFile)')
  assert.ok(a > -1, 'index.js 没调用 ensureAgentsTemplate')
  assert.ok(b > a, 'ensureAgentsTemplate 必须在 linkPersonality 之前')
  assert.ok(s.includes("join(String(cfg.workspace), 'AGENTS.md')"))
})

test('接线：只在 bili_journal 写入成功后走（不会被无 workspace 的路径触发）', () => {
  const s = read('index.js')
  assert.match(s, /if \(args\.action === 'write' && r && r\.ok && cfg && cfg\.workspace\) \{/)
})
