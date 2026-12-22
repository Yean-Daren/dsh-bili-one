/**
 * test/ignore.mjs —— 不想理的人（矩阵 :353，lib/ignore.mjs）
 * node --test test/ignore.mjs
 * 临时目录 + 真读写；最后两条读源码钉：守护已接 isIgnored、路由已挂四条。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  ignoredFile, ignoreKey, readIgnored, listIgnored, isIgnored, addIgnored,
  removeIgnored, clearIgnored, countRounds, shouldIgnore, runIgnoredAction,
} from '../lib/ignore.mjs'
import { guardPass, filterGuard } from '../lib/reply-guard.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const tmpDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'ignore-'))
  return { dir, clean: () => rmSync(dir, { recursive: true, force: true }) }
}

test('ignoredFile / ignoreKey：路径落在 dir 下，键是 BV#uid', () => {
  assert.equal(ignoredFile('/x/data'), join('/x/data', 'ignored.json'))
  assert.equal(ignoreKey('BV1xx411c7mD', 123), 'BV1xx411c7mD#123')
})

test('readIgnored：文件不存在 / 坏 JSON / 数组 都当空对象', () => {
  const t = tmpDir()
  try {
    assert.deepEqual(readIgnored(t.dir), {})
    const f = join(t.dir, 'ignored.json')
    writeRaw(f, '{not json')
    assert.deepEqual(readIgnored(t.dir), {})
    writeRaw(f, '[]')
    assert.deepEqual(readIgnored(t.dir), {})
  } finally { t.clean() }
})

test('addIgnored：写盘、含 at/rounds/reason，uname 截 40、reason 截 120', () => {
  const t = tmpDir()
  try {
    const ok = addIgnored(t.dir, { bvid: 'BV1a', uid: 42, uname: 'x'.repeat(60), rounds: 3, reason: 'r'.repeat(200) })
    assert.equal(ok, true)
    const rec = isIgnored(t.dir, 'BV1a', 42)
    assert.equal(rec.uid, '42')
    assert.equal(rec.bvid, 'BV1a')
    assert.equal(rec.uname.length, 40)
    assert.equal(rec.reason.length, 120)
    assert.equal(rec.rounds, 3)
    assert.ok(!Number.isNaN(Date.parse(rec.at)))
    assert.ok(existsSync(join(t.dir, 'ignored.json')))
  } finally { t.clean() }
})

test('addIgnored：缺 bvid / 非数字 uid / uid<=0 都拒绝，不写盘', () => {
  const t = tmpDir()
  try {
    assert.equal(addIgnored(t.dir, { bvid: '', uid: 1 }), false)
    assert.equal(addIgnored(t.dir, { bvid: 'BV1a', uid: 'abc' }), false)
    assert.equal(addIgnored(t.dir, { bvid: 'BV1a', uid: 0 }), false)
    assert.equal(addIgnored(t.dir, { bvid: 'BV1a', uid: -5 }), false)
    assert.deepEqual(readIgnored(t.dir), {})
  } finally { t.clean() }
})

test('作用域按 (bvid, uid)：同人在别的视频下不算忽略', () => {
  const t = tmpDir()
  try {
    addIgnored(t.dir, { bvid: 'BV1a', uid: 42 })
    assert.ok(isIgnored(t.dir, 'BV1a', 42))
    assert.equal(isIgnored(t.dir, 'BV1b', 42), null)
    assert.equal(isIgnored(t.dir, 'BV1a', 43), null)
    assert.equal(isIgnored(t.dir, '', 42), null)
    assert.equal(isIgnored(t.dir, 'BV1a', ''), null)
  } finally { t.clean() }
})

test('addIgnored 重复写：同键覆盖（不产生两条）', () => {
  const t = tmpDir()
  try {
    addIgnored(t.dir, { bvid: 'BV1a', uid: 42, rounds: 1, reason: 'a' })
    addIgnored(t.dir, { bvid: 'BV1a', uid: 42, rounds: 3, reason: 'b' })
    const all = listIgnored(t.dir)
    assert.equal(all.length, 1)
    assert.equal(all[0].rounds, 3)
    assert.equal(all[0].reason, 'b')
  } finally { t.clean() }
})

test('listIgnored：按 at 倒序', () => {
  const t = tmpDir()
  try {
    addIgnored(t.dir, { bvid: 'BV1a', uid: 1 })
    addIgnored(t.dir, { bvid: 'BV1b', uid: 2 })
    // 手改 at 保证顺序稳定
    const f = join(t.dir, 'ignored.json')
    const map = readIgnored(t.dir)
    map['BV1a#1'].at = '2026-01-01T00:00:00.000Z'
    map['BV1b#2'].at = '2026-06-01T00:00:00.000Z'
    writeRaw(f, JSON.stringify(map))
    const list = listIgnored(t.dir)
    assert.equal(list[0].bvid, 'BV1b')
    assert.equal(list[1].bvid, 'BV1a')
  } finally { t.clean() }
})

test('removeIgnored：删掉后查不到、再删返回 false', () => {
  const t = tmpDir()
  try {
    addIgnored(t.dir, { bvid: 'BV1a', uid: 42 })
    assert.equal(removeIgnored(t.dir, 'BV1a', 42), true)
    assert.equal(isIgnored(t.dir, 'BV1a', 42), null)
    assert.equal(removeIgnored(t.dir, 'BV1a', 42), false)
  } finally { t.clean() }
})

test('clearIgnored：清空', () => {
  const t = tmpDir()
  try {
    addIgnored(t.dir, { bvid: 'BV1a', uid: 1 })
    addIgnored(t.dir, { bvid: 'BV1b', uid: 2 })
    assert.equal(clearIgnored(t.dir), true)
    assert.equal(listIgnored(t.dir).length, 0)
  } finally { t.clean() }
})

test('countRounds：只数 ok===true 且 kind=reply/replyback 且 bvid+uid 都匹配的', () => {
  const ledger = [
    { ok: true, kind: 'reply', bvid: 'BV1a', toUid: 42 },
    { ok: true, kind: 'replyback', bvid: 'BV1a', uid: '42' },
    { ok: false, kind: 'reply', bvid: 'BV1a', toUid: 42 },
    { ok: true, kind: 'favorite', bvid: 'BV1a', toUid: 42 },
    { ok: true, kind: 'reply', bvid: 'BV1b', toUid: 42 },
    { ok: true, kind: 'reply', bvid: 'BV1a', toUid: 43 },
    null,
  ]
  assert.equal(countRounds(ledger, 'BV1a', 42), 2)
  assert.equal(countRounds(ledger, 'BV1a', 43), 1)
  assert.equal(countRounds(null, 'BV1a', 42), 0)
})

test('shouldIgnore：命中 (bvid,mid) 才 true；无 bvid / 无 mid / uid=0 不判', () => {
  const t = tmpDir()
  try {
    addIgnored(t.dir, { bvid: 'BV1a', uid: 42 })
    assert.equal(shouldIgnore(t.dir, { bvid: 'BV1a', mid: 42 }), true)
    assert.equal(shouldIgnore(t.dir, { bvid: 'BV1a', uid: '42' }), true)
    assert.equal(shouldIgnore(t.dir, { bvid: 'BV1a', mid: 43 }), false)
    assert.equal(shouldIgnore(t.dir, { mid: 42 }), false)
    assert.equal(shouldIgnore(t.dir, { bvid: 'BV1a', mid: 0 }), false)
    assert.equal(shouldIgnore(t.dir, null), false)
  } finally { t.clean() }
})

test('guardPass/filterGuard：ignored 判定命中返回 ignored，不命中照常过', () => {
  const items = [
    { kind: 'comment', mid: 42, rpid: 1, content: '这个讲解真的很有帮助，谢谢分享经验' },
    { kind: 'comment', mid: 43, rpid: 2, content: '这个讲解真的很有帮助，谢谢分享经验' },
  ]
  const ignored = (it) => Number(it.mid) === 42
  assert.deepEqual(guardPass(items[0], { ignored }), { pass: false, why: 'ignored' })
  assert.equal(guardPass(items[1], { ignored }).pass, true)
  const r = filterGuard(items, { ignored, limit: 10 })
  assert.equal(r.picked.length, 1)
  assert.equal(r.picked[0].mid, 43)
  assert.equal(r.byReason.ignored, 1)
})

test('guardPass：ignored 抛异常不拦（判定失败当没忽略）', () => {
  const it = { kind: 'comment', mid: 42, rpid: 1, content: '这个讲解真的很有帮助，谢谢分享经验' }
  const r = guardPass(it, { ignored: () => { throw new Error('boom') } })
  assert.equal(r.pass, true)
})

test('接线：index.js 给 makeReplyGuard 传 isIgnored，并挂 ignored 四路由', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(src, /isIgnored:\s*\(item\)\s*=>\s*shouldIgnore\(paths\.dir,\s*item\)/)
  for (const r of ["'GET /ignored'", "'POST /ignored/add'", "'POST /ignored/delete'", "'POST /ignored/clear'"]) {
    assert.ok(src.includes(r), '缺路由 ' + r)
  }
  const rg = readFileSync(join(ROOT, 'lib', 'reply-guard.mjs'), 'utf8')
  assert.match(rg, /why:\s*'ignored'/)
  assert.match(rg, /ignored:\s*isIgnored/)
})

test('runIgnoredAction：read/add/remove/clear 全链路（临时目录真读写）', () => {
  const t = tmpDir()
  try {
    assert.deepEqual(runIgnoredAction(t.dir), { ok: true, total: 0, items: [] })
    const miss = runIgnoredAction(t.dir, { action: 'add', bvid: 'BV1xx411c7mD' })
    assert.equal(miss.ok, false)
    const add = runIgnoredAction(t.dir, { action: 'add', bvid: 'BV1xx411c7mD', uid: '42', uname: '阿甲', rounds: 3, reason: '烦' })
    assert.deepEqual(add, { ok: true, total: 1 })
    const read = runIgnoredAction(t.dir, { action: 'read' })
    assert.equal(read.total, 1)
    assert.equal(read.items[0].uname, '阿甲')
    assert.equal(read.items[0].rounds, 3)
    assert.equal(shouldIgnore(t.dir, { bvid: 'BV1xx411c7mD', mid: 42 }), true)
    const bad = runIgnoredAction(t.dir, { action: 'nope' })
    assert.equal(bad.ok, false)
    const rm = runIgnoredAction(t.dir, { action: 'remove', bvid: 'BV1xx411c7mD', uid: '42' })
    assert.deepEqual(rm, { ok: true, total: 0 })
    runIgnoredAction(t.dir, { action: 'add', bvid: 'BV1xx411c7mD', uid: '42' })
    assert.deepEqual(runIgnoredAction(t.dir, { action: 'clear' }), { ok: true, total: 0 })
    assert.equal(listIgnored(t.dir).length, 0)
  } finally { t.clean() }
})

test('接线：index.js 挂 bili_ignored 工具（走 runIgnoredAction，action 枚举四条）', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.ok(src.includes("name: 'bili_ignored'"), '缺 bili_ignored 工具')
  const i = src.indexOf("name: 'bili_ignored'")
  const body = src.slice(i, i + 900)
  assert.ok(body.includes('execute(args) { return runIgnoredAction(paths.dir, args) }'), 'execute 要调 runIgnoredAction')
  assert.ok(body.includes("['read', 'add', 'remove', 'clear']"), 'action 枚举要对')
  assert.match(src, /import \{[^}]*runIgnoredAction[^}]*\} from '\.\/lib\/ignore\.mjs'/, 'import 要带 runIgnoredAction')
})

function writeRaw(file, text) {
  // 用 node:fs 直接写，避免额外依赖
  writeFileSync(file, text, 'utf8')
}
import { writeFileSync } from 'node:fs'
