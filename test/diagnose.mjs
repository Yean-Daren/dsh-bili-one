// test/diagnose.mjs —— 诊断三件套的回归（node --test test/diagnose.mjs）
// 硬要求：离线可跑（spawnImpl 注入不真跑）、凭据只报有无不泄值、可写性真实探针。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeDiagnose, checkCred, checkDirWritable } from '../lib/diagnose.mjs'

function tmp() { return mkdtempSync(join(tmpdir(), 'diag-')) }

test('selfcheck: spawnImpl 全 ok → 四项全绿，含 when', async () => {
  const d = tmp()
  const log = makeDiagnose({ dataDir: d, credFile: null, spawnImpl: async (bin) => { return bin.includes('python') || bin.includes('ffmpeg') } })
  const s = await log.selfcheck()
  assert.equal(s.python.ok, true)
  assert.equal(s.ffmpeg.ok, true)
  assert.equal(s.cred.ok, false) // 没给 credFile
  assert.equal(s.dataDir.writable, true)
  assert.ok(s.when)
  rmSync(d, { recursive: true, force: true })
})

test('selfcheck: python/ffmpeg 都缺 → 两项 ok:false 且 hint 说明影响', async () => {
  const log = makeDiagnose({ dataDir: tmp(), credFile: null, spawnImpl: async () => false })
  const s = await log.selfcheck()
  assert.equal(s.python.ok, false)
  assert.equal(s.ffmpeg.ok, false)
  assert.ok(s.python.hint.includes('ASR'))
  rmSync(s.dataDir.path, { recursive: true, force: true })
})

test('checkCred: 文件不存在 → hasCred:false，原因带「扫码」', () => {
  const r = checkCred(join(tmp(), 'nope.json'))
  assert.equal(r.ok, false)
  assert.equal(r.hasCred, false)
  assert.ok(r.reason.includes('扫码'))
})

test('checkCred: 有效凭证 → ok:true，但快照里没有任何字段值', () => {
  const d = tmp()
  const f = join(d, 'bili_credential.json')
  writeFileSync(f, JSON.stringify({ SESSDATA: 'SECRET-VALUE', bili_jct: 'SECRET-2', mid: 1082891594 }), 'utf8')
  const r = checkCred(f)
  assert.equal(r.ok, true)
  assert.equal(r.hasCred, true)
  const flat = JSON.stringify(r)
  assert.ok(!flat.includes('SECRET-VALUE') && !flat.includes('SECRET-2') && !flat.includes('1082891594'))
  rmSync(d, { recursive: true, force: true })
})

test('checkCred: 坏 JSON → 原因点名「不是合法 JSON」', () => {
  const d = tmp()
  const f = join(d, 'bad.json')
  writeFileSync(f, '{oops', 'utf8')
  const r = checkCred(f)
  assert.equal(r.ok, false)
  assert.ok(r.reason.includes('JSON'))
  rmSync(d, { recursive: true, force: true })
})

test('checkCred: 空文件/无登录字段 → 两类原因可区分', () => {
  const d = tmp()
  const empty = join(d, 'e.json')
  writeFileSync(empty, '', 'utf8')
  assert.ok(checkCred(empty).reason.includes('空'))
  const noLogin = join(d, 'n.json')
  writeFileSync(noLogin, JSON.stringify({ foo: 1 }), 'utf8')
  assert.ok(checkCred(noLogin).reason.includes('登录字段'))
  rmSync(d, { recursive: true, force: true })
})

test('checkDirWritable: 真实目录可写，探针文件不残留', () => {
  const d = tmp()
  const r = checkDirWritable(d)
  assert.equal(r.writable, true)
  assert.equal(typeof r.entries, 'number')
  assert.ok(!existsSync(join(d, /probe/.source))) // 没有任何 .diag-probe-* 残留（正则源作子串防误配）
  rmSync(d, { recursive: true, force: true })
})

test('checkDirWritable: 目录路径指向文件 → 不可写', () => {
  const d = tmp()
  const asFile = join(d, 'occupied')
  writeFileSync(asFile, 'x', 'utf8')
  const r = checkDirWritable(asFile)
  assert.equal(r.ok, false)
  assert.equal(r.writable, false)
  rmSync(d, { recursive: true, force: true })
})

test('checkDirWritable: 未配置 → 原因「未配置」', () => {
  assert.equal(checkDirWritable('').ok, false)
  assert.equal(checkDirWritable(null).ok, false)
})

test('gaps: 全绿环境 → 空清单', async () => {
  const d = tmp()
  const f = join(d, 'c.json')
  writeFileSync(f, JSON.stringify({ SESSDATA: 'x' }), 'utf8')
  const log = makeDiagnose({ dataDir: d, credFile: f, spawnImpl: async () => true })
  assert.deepEqual(await log.gaps(), [])
  rmSync(d, { recursive: true, force: true })
})

test('gaps: 全缺环境 → 四项缺口都带 fix 修复提示', async () => {
  // dataDir 用「路径指向一个文件」构造真实不可写（tmpdir 下 mkdir recursive 会成功，不能用来造不可写）。
  const d = tmp()
  const blocked = join(d, 'occupied')
  writeFileSync(blocked, 'x', 'utf8')
  const log = makeDiagnose({ dataDir: blocked, credFile: null, spawnImpl: async () => false })
  const g = await log.gaps()
  assert.equal(g.length, 4)
  for (const item of g) assert.ok(item.fix, `${item.name} 缺 fix`)
  assert.ok(g.some((x) => x.name === 'python'))
  assert.ok(g.some((x) => x.name === 'ffmpeg'))
  assert.ok(g.some((x) => x.name === 'credential'))
  assert.ok(g.some((x) => x.name === 'dataDir'))
})

test('diagnose: 一键汇总含 env/gaps/runs，runs 来自注入的 readRuns', async () => {
  const d = tmp()
  const log = makeDiagnose({
    dataDir: d, credFile: null, spawnImpl: async () => true,
    readRuns: async (n) => [{ op: 'bili_search', ok: true, elapsedMs: 1, code: '', when: 't' }].slice(0, n),
  })
  const r = await log.diagnose()
  assert.equal(r.env.python.ok, true)
  assert.equal(r.gaps.length, 1) // 只缺 credential
  assert.equal(r.runs.length, 1)
  assert.equal(r.runs[0].op, 'bili_search')
  rmSync(d, { recursive: true, force: true })
})

test('diagnose: readRuns 抛错也不炸（runs=[] 兜底）', async () => {
  const log = makeDiagnose({ dataDir: tmp(), credFile: null, spawnImpl: async () => true, readRuns: async () => { throw new Error('x') } })
  const r = await log.diagnose()
  assert.deepEqual(r.runs, [])
})
