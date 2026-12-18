/**
 * test/candidates-pool.mjs —— 候选池 400 上限 / lastSeen 定锚 / 老库迁移
 * node --test test/candidates-pool.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createCandidatePool } from '../lib/candidates.mjs'

const dirs = []
function mkPool() {
  const dir = mkdtempSync(join(tmpdir(), 'bili-cand-'))
  dirs.push(dir)
  return { dir, pool: createCandidatePool({ dir }) }
}
const bv = (i) => 'BV' + String(i).padStart(10, '0')
const total = (dir) => {
  const db = new DatabaseSync(join(dir, 'ledger.sqlite'))
  const n = db.prepare('SELECT COUNT(*) AS n FROM candidates').get().n
  db.close(); return n
}
const setCol = (dir, col, val, bvid) => {
  const db = new DatabaseSync(join(dir, 'ledger.sqlite'))
  if (bvid) db.prepare(`UPDATE candidates SET ${col}=? WHERE bvid=?`).run(val, bvid)
  else db.prepare(`UPDATE candidates SET ${col}=?`).run(val)
  db.close()
}
const getRow = (dir, bvid) => {
  const db = new DatabaseSync(join(dir, 'ledger.sqlite'))
  const r = db.prepare('SELECT * FROM candidates WHERE bvid=?').get(bvid)
  db.close(); return r
}
test.after(() => { for (const d of dirs) { try { rmSync(d, { recursive: true, force: true }) } catch {} } })

test('池上限 400：灌 401 条再 harvest(null) 触发 trim → 400', () => {
  const { dir, pool } = mkPool()
  for (let i = 1; i <= 401; i++) pool.add(bv(i), { title: 'T' + i })
  assert.equal(total(dir), 401)
  pool.harvest(null)
  assert.equal(total(dir), 400)
  pool.close()
})

test('lastSeen 定锚：老条目被重新见到 → 回收时保住（按 lastSeen 不按 added）', () => {
  const { dir, pool } = mkPool()
  for (let i = 1; i <= 401; i++) pool.add(bv(i), { title: 'T' + i })
  setCol(dir, 'lastSeen', '2026-12-01 00:00:00')
  setCol(dir, 'lastSeen', '2026-12-18 11:00:00', bv(1))
  pool.harvest(null)
  assert.equal(total(dir), 400)
  assert.ok(getRow(dir, bv(1)), 'BV…01 最近见过，应保住')
  pool.close()
})

test('harvest 见到池里已有的 bvid → added=0 且 lastSeen 刷新为 now', () => {
  const { dir, pool } = mkPool()
  pool.add(bv(1), { title: 'old' })
  setCol(dir, 'lastSeen', '2026-12-01 00:00:00', bv(1))
  const r = pool.harvest({ list: [{ bvid: bv(1), title: 'new title', play: 999 }] }, { sourceOp: 'test' })
  assert.equal(r.added, 0)
  const row = getRow(dir, bv(1))
  assert.notEqual(row.lastSeen, '2026-12-01 00:00:00')
  assert.equal(row.title, 'old', '标题不被覆盖')
  assert.equal(row.views, 999, '播放数刷新')
  pool.close()
})

test('30 天清理看 lastSeen：lastSeen 超期就删，added 很新也没用', () => {
  const { dir, pool } = mkPool()
  pool.add(bv(1), { title: 'a' })
  setCol(dir, 'lastSeen', '2026-01-01 00:00:00', bv(1))
  pool.harvest(null)
  assert.equal(total(dir), 0)
  pool.close()
})

test('lastSeen 缺失时用 added 兜底：老行也能参与清 30 天', () => {
  const { dir, pool } = mkPool()
  pool.add(bv(1), { title: 'a' })
  pool.add(bv(2), { title: 'b' })
  setCol(dir, 'lastSeen', '', bv(1))
  setCol(dir, 'added', '2026-01-01 00:00:00', bv(1))
  pool.harvest(null)
  assert.equal(getRow(dir, bv(1)), undefined)
  assert.ok(getRow(dir, bv(2)))
  pool.close()
})

test('add 已在池里的 bvid：刷新 lastSeen，空 why 不清旧备注，created=false', () => {
  const { dir, pool } = mkPool()
  const a = pool.add(bv(1), { title: 'T', why: '留着' })
  assert.equal(a.created, true)
  setCol(dir, 'lastSeen', '2026-12-01 00:00:00', bv(1))
  const b = pool.add(bv(1), { title: '', why: '' })
  assert.equal(b.created, false)
  const row = getRow(dir, bv(1))
  assert.equal(row.why, '留着')
  assert.notEqual(row.lastSeen, '2026-12-01 00:00:00')
  pool.close()
})

test('老库无 lastSeen 列：打开时自动 ALTER 并回填 added', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bili-cand-legacy-'))
  dirs.push(dir)
  const db = new DatabaseSync(join(dir, 'ledger.sqlite'))
  db.exec(`CREATE TABLE candidates (bvid TEXT PRIMARY KEY, title TEXT, why TEXT, source TEXT, views INTEGER, added TEXT, consumed INTEGER DEFAULT 0)`)
  db.prepare(`INSERT INTO candidates (bvid,title,why,source,views,added,consumed) VALUES (?,?,?,?,?,?,0)`)
    .run(bv(1), 'legacy', '', 'manual', 0, '2026-12-10 00:00:00')
  db.close()
  const pool = createCandidatePool({ dir })
  const r = pool.list({ limit: 5 })
  assert.equal(r.candidates.length, 1)
  const row = getRow(dir, bv(1))
  assert.equal(row.lastSeen, '2026-12-10 00:00:00')
  pool.close()
})

test('list 带 lastSeen 并按其倒序，consume 依旧生效', () => {
  const { dir, pool } = mkPool()
  pool.add(bv(1), { title: 'a' })
  pool.add(bv(2), { title: 'b' })
  setCol(dir, 'lastSeen', '2026-12-01 00:00:00', bv(1))
  setCol(dir, 'lastSeen', '2026-12-18 00:00:00', bv(2))
  const r = pool.list({ limit: 5 })
  assert.equal(r.candidates[0].bvid, bv(2))
  assert.equal(r.candidates[0].lastSeen, '2026-12-18 00:00:00')
  assert.equal(pool.consume(bv(2)).ok, true)
  assert.equal(pool.list({ limit: 5 }).candidates.length, 1)
  pool.close()
})

test('接线断言：KEEP_MAX=400 且回收用 lastSeen（不是 added 500）', async () => {
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../lib/candidates.mjs', import.meta.url), 'utf8')
  assert.match(src, /const KEEP_MAX = 400/)
  assert.doesNotMatch(src, /LIMIT 500/)
  assert.match(src, /ORDER BY COALESCE\(NULLIF\(lastSeen,''\), added\) DESC LIMIT \$\{KEEP_MAX\}/)
  assert.match(src, /ADD COLUMN lastSeen TEXT/)
})
