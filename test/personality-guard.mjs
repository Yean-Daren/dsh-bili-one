/**
 * test/personality-guard.mjs —— 矩阵 :362 人格札记防篡改（非符号链接、nlink=1、hash 比对）
 * node --test test/personality-guard.mjs
 * 走真账本（createHumanity → 临时目录 node:sqlite），不碰真实数据；末尾几条读源码钉接线。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync, writeFileSync, readFileSync, rmSync, symlinkSync, linkSync,
  existsSync, statSync, unlinkSync, mkdirSync,
} from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHumanity } from '../lib/humanity.mjs'
import { linkPersonality, rebuildPersonality } from '../lib/personality.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SRC = (f) => readFileSync(join(ROOT, f), 'utf8')
const tmp = () => mkdtempSync(join(tmpdir(), 'persona-guard-'))
const NOTES = (dir) => join(dir, 'human-world.md')
const withH = (t, dir, fn, enabled = true) => {
  const h = createHumanity({ dir, enabled })
  t.after(() => h.close())
  return fn(h)
}
const codeOf = (fn) => {
  try { fn(); return null } catch (e) { return e?.code ?? String(e?.message ?? e) }
}

test('rebuild：bili_persona 的 rebuild 动作真能建 human-world.md 并记哈希（此前撞 INVALID_PERSONALITY_ACTION）', (t) => {
  const dir = tmp()
  withH(t, dir, (h) => {
    const r = h.persona('rebuild', {})
    assert.equal(r.ok, true)
    assert.equal(r.status, 'rebuilt_from_ledger')
    assert.equal(existsSync(NOTES(dir)), true)
    assert.match(readFileSync(NOTES(dir), 'utf8'), /^# 人格成长札记/)
    const rd = h.persona('read', {})
    assert.equal(rd.ok, true)
    assert.equal(rd.total, 0)
    assert.deepEqual(rd.entries, [])
  })
})

test('干净文件：read 通过', (t) => {
  const dir = tmp()
  withH(t, dir, (h) => {
    h.persona('rebuild', {})
    const rd = h.persona('read', {})
    assert.equal(rd.ok, true)
    assert.equal(rd.partial, false)
  })
})

test('内容被动过：hash 对不上 → PERSONALITY_FILE_CHANGED', (t) => {
  const dir = tmp()
  withH(t, dir, (h) => {
    h.persona('rebuild', {})
    writeFileSync(NOTES(dir), readFileSync(NOTES(dir), 'utf8') + '\n被手动改了一行\n')
    assert.equal(codeOf(() => h.persona('read', {})), 'PERSONALITY_FILE_CHANGED')
  })
})

test('文件被删但账本里有哈希 → PERSONALITY_FILE_CHANGED（不是默默当空）', (t) => {
  const dir = tmp()
  withH(t, dir, (h) => {
    h.persona('rebuild', {})
    unlinkSync(NOTES(dir))
    assert.equal(codeOf(() => h.persona('read', {})), 'PERSONALITY_FILE_CHANGED')
  })
})

test('有文件但没有哈希（非本账本生成）→ PERSONALITY_FILE_UNOWNED', (t) => {
  const dir = tmp()
  writeFileSync(NOTES(dir), '# 伪造的札记\n')
  withH(t, dir, (h) => {
    assert.equal(codeOf(() => h.persona('read', {})), 'PERSONALITY_FILE_UNOWNED')
  })
})

test('human-world.md 是符号链接 → PERSONALITY_FILE_UNSAFE', (t) => {
  const dir = tmp()
  const real = join(dir, 'real.md')
  writeFileSync(real, '# 真身\n')
  try { symlinkSync(real, NOTES(dir), 'file') } catch (e) { t.skip(`本机不能建符号链接：${e.code}`); return }
  withH(t, dir, (h) => {
    assert.equal(codeOf(() => h.persona('read', {})), 'PERSONALITY_FILE_UNSAFE')
  })
})

test('hardlink（nlink=2）→ PERSONALITY_FILE_UNSAFE', (t) => {
  const dir = tmp()
  withH(t, dir, (h) => {
    h.persona('rebuild', {})
    const other = join(dir, 'copy.md')
    try { linkSync(NOTES(dir), other) } catch (e) { t.skip(`本机不能建硬链接：${e.code}`); return }
    assert.equal(statSync(NOTES(dir)).nlink, 2)
    assert.equal(codeOf(() => h.persona('read', {})), 'PERSONALITY_FILE_UNSAFE')
  })
})

test('文件超过 1MiB → PERSONALITY_FILE_UNSAFE', (t) => {
  const dir = tmp()
  withH(t, dir, (h) => {
    h.persona('rebuild', {})
    writeFileSync(NOTES(dir), 'x'.repeat(1024 * 1024 + 1))
    assert.equal(codeOf(() => h.persona('read', {})), 'PERSONALITY_FILE_UNSAFE')
  })
})

test('enabled=false：rebuild 拒（PERSONALITY_LEARNING_DISABLED），read 仍可读', (t) => {
  const dir = tmp()
  withH(t, dir, (h) => {
    assert.equal(codeOf(() => h.persona('rebuild', {})), 'PERSONALITY_LEARNING_DISABLED')
    const rd = h.persona('read', {})
    assert.equal(rd.ok, true)
  }, false)
})

test('linkPersonality：AGENTS.md 追加引用块，重复调用幂等', () => {
  const dir = tmp()
  const agents = join(dir, 'AGENTS.md')
  writeFileSync(agents, '# 项目说明\n', 'utf8')
  linkPersonality(agents)
  const once = readFileSync(agents, 'utf8')
  assert.match(once, /<!-- bili-humanism:personality-reference -->/)
  assert.match(once, /<!-- \/bili-humanism:personality-reference -->/)
  assert.match(once, /bili_persona/)
  linkPersonality(agents)
  assert.equal(readFileSync(agents, 'utf8'), once)
})

test('linkPersonality：目标是非指令文件 → INVALID_INSTRUCTION_FILE', () => {
  const dir = tmp()
  const f = join(dir, 'notes.md')
  writeFileSync(f, 'x')
  assert.equal(codeOf(() => linkPersonality(f)), 'INVALID_INSTRUCTION_FILE')
})

test('linkPersonality：AGENTS.md 是符号链接 → PERSONALITY_FILE_UNSAFE', (t) => {
  const dir = tmp()
  const real = join(dir, 'real.md')
  writeFileSync(real, '# 真身\n')
  const agents = join(dir, 'AGENTS.md')
  try { symlinkSync(real, agents, 'file') } catch (e) { t.skip(`本机不能建符号链接：${e.code}`); return }
  assert.equal(codeOf(() => linkPersonality(agents)), 'PERSONALITY_FILE_UNSAFE')
})

test('human-world.md 是目录（非普通文件）→ PERSONALITY_FILE_UNSAFE', (t) => {
  const dir = tmp()
  mkdirSync(NOTES(dir))
  withH(t, dir, (h) => {
    assert.equal(codeOf(() => h.persona('read', {})), 'PERSONALITY_FILE_UNSAFE')
  })
})

test('linkPersonality：AGENTS.md 是目录 → PERSONALITY_FILE_UNSAFE', () => {
  const dir = tmp()
  mkdirSync(join(dir, 'AGENTS.md'))
  assert.equal(codeOf(() => linkPersonality(join(dir, 'AGENTS.md'))), 'PERSONALITY_FILE_UNSAFE')
})

test('接线：index.js 的 bili_persona 走 humanity.persona；写 AGENTS.md 时调 linkPersonality', () => {
  const idx = SRC('index.js')
  assert.match(idx, /name: 'bili_persona'/)
  assert.match(idx, /H\(\)\.persona\(args\.action \|\| 'read', args\)/)
  assert.match(idx, /linkPersonality\(agentsFile\)/)
})

test('接线：humanity.mjs 的 rebuild 分支调 rebuildPersonality；personality.mjs 保全三项防篡改', () => {
  const hum = SRC('lib/humanity.mjs')
  assert.match(hum, /import \{[^}]*rebuildPersonality[^}]*\} from '\.\/personality\.mjs'/)
  assert.match(hum, /action === 'rebuild'/)
  assert.match(hum, /rebuildPersonality\(s\)/)
  const per = SRC('lib/personality.mjs')
  assert.match(per, /!stat\.isSymbolicLink\(\)/)
  assert.match(per, /stat\.nlink === 1/)
  assert.match(per, /personality:file-hash/)
  assert.match(per, /PERSONALITY_FILE_CHANGED/)
  assert.match(per, /PERSONALITY_FILE_UNSAFE/)
})
