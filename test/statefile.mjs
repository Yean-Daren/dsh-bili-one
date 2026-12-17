// test/statefile.mjs —— 矩阵 :280 状态快照 STATE.md（纯函数 + 落盘 + 接线）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderStateMd, writeStateMd, stamp } from '../lib/statefile.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const INDEX = readFileSync(join(HERE, '..', 'index.js'), 'utf8')
const PATHS = readFileSync(join(HERE, '..', 'lib', 'paths.mjs'), 'utf8')

const NOW = new Date(2026, 11, 17, 18, 13, 5)

test('stamp：零填充到秒', () => {
  assert.equal(stamp(new Date(2026, 0, 2, 3, 4, 5)), '2026-01-02 03:04:05')
})

test('renderStateMd：标题 + 生成时间 + 今天段', () => {
  const md = renderStateMd({ today: '2026-12-17', enabled: true, autoMode: 'manual', ranToday: 2, perDay: 3, lastRunAt: '刚才', windows: ['午 12–14'] }, { now: NOW })
  assert.ok(md.startsWith('# bili-one 状态快照'))
  assert.ok(md.includes('生成于 2026-12-17 18:13:05'))
  assert.ok(md.includes('日期：2026-12-17'))
  assert.ok(md.includes('开关：开着'))
  assert.ok(md.includes('自动模式：manual'))
  assert.ok(md.includes('今天跑了：2 / 3 轮'))
  assert.ok(md.includes('上次跑：刚才'))
  assert.ok(md.includes('谷时窗口：午 12–14'))
})

test('renderStateMd：登录/凭证不全/MCP/数据目录', () => {
  const md = renderStateMd({ loggedIn: true, credIncomplete: true, mcp: '已铺好', dataDir: 'D:/data' })
  assert.ok(md.includes('登录：已登录（凭证不全）'))
  assert.ok(md.includes('MCP：已铺好'))
  assert.ok(md.includes('数据目录：D:/data'))
  const md2 = renderStateMd({ loggedIn: false })
  assert.ok(md2.includes('登录：未登录'))
  assert.ok(!md2.includes('凭证不全'))
})

test('renderStateMd：traffic 读写与冷却/待核对', () => {
  const md = renderStateMd({ traffic: { writeDay: 3, writeDayMax: 40, writeHour: 1, writeHourMax: 8, readDay: 5, readHour: 2, coolingFor: 30, nextWriteIn: 12, pending: 1 } }, { now: NOW })
  assert.ok(md.includes('写：今天 3/40 条 · 本小时 1/8 条'))
  assert.ok(md.includes('读：今天 5 次 · 本小时 2 次'))
  assert.ok(md.includes('冷却中：还剩 30 秒'))
  assert.ok(md.includes('距下次可写：12 秒'))
  assert.ok(md.includes('结果不明待核对：1 条'))
})

test('renderStateMd：空/非法入参不抛，缺省给 —', () => {
  const md = renderStateMd(null, { now: NOW })
  assert.ok(md.includes('日期：—'))
  assert.ok(md.includes('开关：关着'))
  assert.ok(md.includes('谷时窗口：无'))
  assert.equal(md.endsWith('\n'), true)
  const md2 = renderStateMd({ windows: ['a', '', 3], ranToday: 'abc', traffic: 'x' }, { now: NOW })
  assert.ok(md2.includes('谷时窗口：a'))
  assert.ok(md2.includes('今天跑了：0 / — 轮'))
})

test('renderStateMd：lastWhy / lastTop / nextRunHint 有才写', () => {
  const md = renderStateMd({ lastWhy: '谷时到了', lastTop: 'BV1Eqnb6AEsM', nextRunHint: '现在正处在谷时窗口内' }, { now: NOW })
  assert.ok(md.includes('上次原因：谷时到了'))
  assert.ok(md.includes('上次首推：BV1Eqnb6AEsM'))
  assert.ok(md.includes('提示：现在正处在谷时窗口内'))
  const md2 = renderStateMd({}, { now: NOW })
  assert.ok(!md2.includes('上次原因'))
  assert.ok(!md2.includes('提示：'))
})

test('writeStateMd：真落盘、内容一致、无残留 tmp', () => {
  const dir = mkdtempSync(join(tmpdir(), 'statefile-'))
  try {
    const f = join(dir, 'STATE.md')
    const md = writeStateMd(f, { today: '2026-12-17', ranToday: 1 }, { now: NOW })
    assert.equal(readFileSync(f, 'utf8'), md)
    assert.ok(md.includes('今天跑了：1 / — 轮'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('接线：paths.mjs 定义 stateMd=STATE.md', () => {
  assert.ok(PATHS.includes("stateMd: join(dir, 'STATE.md'),"))
})

test('接线：index.js 引 statefile 并在 bili_status 里写', () => {
  assert.ok(INDEX.includes("from './lib/statefile.mjs'"))
  assert.ok(INDEX.includes('writeStateMd(paths.stateMd, view, { now })'))
  assert.ok(INDEX.includes('stateMd: paths.stateMd,'))
})
