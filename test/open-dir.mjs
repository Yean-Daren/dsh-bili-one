// test/open-dir.mjs —— 矩阵 :238 打开输出目录（Windows 三路 + 路由/按钮接线）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { planOpenAttempts, openDir } from '../lib/open-dir.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const INDEX = readFileSync(join(HERE, '..', 'index.js'), 'utf8')
const CLIENT = readFileSync(join(HERE, '..', 'client.js'), 'utf8')

test('planOpenAttempts：非 Windows 直接说清只做了 Windows', () => {
  const p = planOpenAttempts('C:\\x', { platform: 'linux' })
  assert.equal(p.ok, false)
  assert.ok(p.error.includes('Windows'))
})

test('planOpenAttempts：空目录拒绝', () => {
  const p = planOpenAttempts('   ', { platform: 'win32' })
  assert.equal(p.ok, false)
  assert.ok(p.error.includes('目录'))
})

test('planOpenAttempts：Windows 三路顺序固定（cmd → explorer → powershell）', () => {
  const p = planOpenAttempts('C:\\out', { platform: 'win32', env: { SystemRoot: 'C:\\Windows' } })
  assert.equal(p.ok, true)
  assert.equal(p.attempts.length, 3)
  assert.equal(p.attempts[0][0], 'cmd.exe')
  assert.deepEqual(p.attempts[0][1], ['/c', 'start', '', 'C:\\out'])
  assert.ok(p.attempts[1][0].includes('explorer.exe'))
  assert.ok(p.attempts[1][0].includes('SystemRoot') === false)
  assert.equal(p.attempts[2][0], 'powershell.exe')
})

test('planOpenAttempts：powershell 命令单引号转义为双写', () => {
  const p = planOpenAttempts("C:\\it's", { platform: 'win32', env: {} })
  const cmd = p.attempts[2][1][2]
  assert.ok(cmd.includes("C:\\it''s"))
  assert.ok(cmd.startsWith('Start-Process -FilePath '))
})

test('openDir：第一路成功就返回 via=cmd.exe，且 detached/stdio ignore/无 windowsHide', async () => {
  const calls = []
  const spawn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts })
    return { on() {}, unref() {} }
  }
  const r = await openDir('C:\\out', { platform: 'win32', env: {}, spawn, waitMs: 5 })
  assert.equal(r.ok, true)
  assert.equal(r.via, 'cmd.exe')
  assert.equal(r.opened, 'C:\\out')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].opts.detached, true)
  assert.equal(calls[0].opts.stdio, 'ignore')
  assert.equal('windowsHide' in calls[0].opts, false)
})

test('openDir：第一路异步 error → 第二路成功', async () => {
  let n = 0
  const spawn = () => {
    n += 1
    if (n === 1) {
      return {
        on(ev, cb) { if (ev === 'error') setImmediate(() => cb(new Error('ENOENT cmd'))) },
        unref() {},
      }
    }
    return { on() {}, unref() {} }
  }
  const r = await openDir('C:\\out', { platform: 'win32', env: {}, spawn, waitMs: 20 })
  assert.equal(r.ok, true)
  assert.ok(r.via.includes('explorer.exe'))
  assert.equal(n, 2)
})

test('openDir：三路全挂 → ok:false 带最后一条错误', async () => {
  let n = 0
  const spawn = () => {
    n += 1
    return {
      on(ev, cb) { if (ev === 'error') setImmediate(() => cb(new Error('boom-' + n))) },
      unref() {},
    }
  }
  const r = await openDir('C:\\out', { platform: 'win32', env: {}, spawn, waitMs: 20 })
  assert.equal(r.ok, false)
  assert.equal(r.error, 'boom-3')
  assert.equal(r.dir, 'C:\\out')
})

test('openDir：spawn 同步抛错也走下一路', async () => {
  let n = 0
  const spawn = () => {
    n += 1
    if (n < 3) throw new Error('sync-' + n)
    return { on() {}, unref() {} }
  }
  const r = await openDir('C:\\out', { platform: 'win32', env: {}, spawn, waitMs: 5 })
  assert.equal(r.ok, true)
  assert.equal(r.via, 'powershell.exe')
})

test('openDir：非 Windows 不 spawn', async () => {
  let called = false
  const r = await openDir('C:\\out', { platform: 'darwin', spawn: () => { called = true; return { on() {}, unref() {} } } })
  assert.equal(r.ok, false)
  assert.equal(called, false)
})

test('接线：index.js 引 openDir 并开 POST /open（out/data 两档）', () => {
  assert.ok(INDEX.includes("import { openDir } from './lib/open-dir.mjs'"))
  assert.ok(INDEX.includes("'POST /open': route('POST', '/open'"))
  assert.ok(INDEX.includes("what === 'data' ? paths.dir : paths.out"))
  assert.ok(INDEX.includes('return openDir(dir)'))
})

test('接线：client.js 设置页有「打开报告目录」「打开数据目录」两个按钮并打 /open', () => {
  assert.ok(CLIENT.includes('api("POST", "/open", { what: "out" })'))
  assert.ok(CLIENT.includes('api("POST", "/open", { what: "data" })'))
  assert.ok(CLIENT.includes('打开报告目录'))
  assert.ok(CLIENT.includes('打开数据目录'))
})
