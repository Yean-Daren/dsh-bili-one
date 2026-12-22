// 后台心跳 / 调度参数化：tickSec / tickBootSec / heartbeatMs / heartbeatLagFactor
// 覆盖：DEFAULTS + schema + normalize clamp、看门狗与 judge 读自定义 lagFactor、
// index.js 接线（makeWatchdog 用 cfg、tick 用 setTimeout 链重读 cfg、withDeadline 传 lagFactor）、设置页 FIELDS。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const { DEFAULTS, normalize } = await import('../lib/config.mjs')
const { makeWatchdog, judge, LAG_FACTOR, HEARTBEAT_MS } = await import('../lib/deadline.mjs')
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const idx = fs.readFileSync(path.join(root, 'index.js'), 'utf8')
const cfgSrc = fs.readFileSync(path.join(root, 'lib/config.mjs'), 'utf8')
const cliSrc = fs.readFileSync(path.join(root, 'client.js'), 'utf8')

test('DEFAULTS：四个参数默认值', () => {
  assert.equal(DEFAULTS.tickSec, 60)
  assert.equal(DEFAULTS.tickBootSec, 8)
  assert.equal(DEFAULTS.heartbeatMs, 250)
  assert.equal(DEFAULTS.heartbeatLagFactor, 4)
})

test('schema：四键齐全且 volatile', () => {
  for (const k of ['tickSec', 'tickBootSec', 'heartbeatMs', 'heartbeatLagFactor']) {
    const line = cfgSrc.split(String.fromCharCode(10)).find((l) => l.includes(k + ': Schemastery.natural().default(DEFAULTS.' + k + ')'))
    assert.ok(line, 'schema line missing: ' + k)
    assert.ok(line.includes(".extra('volatile', true)"), 'volatile missing: ' + k)
  }
})

test('normalize：越界钳制与取整', () => {
  const d = normalize({})
  assert.equal(d.tickSec, 60)
  assert.equal(d.tickBootSec, 8)
  assert.equal(d.heartbeatMs, 250)
  assert.equal(d.heartbeatLagFactor, 4)
  const lo = normalize({ tickSec: 1, tickBootSec: -5, heartbeatMs: 1, heartbeatLagFactor: 1 })
  assert.equal(lo.tickSec, 5)
  assert.equal(lo.tickBootSec, 0)
  assert.equal(lo.heartbeatMs, 50)
  assert.equal(lo.heartbeatLagFactor, 2)
  const hi = normalize({ tickSec: 99999, tickBootSec: 9999, heartbeatMs: 99999, heartbeatLagFactor: 999 })
  assert.equal(hi.tickSec, 3600)
  assert.equal(hi.tickBootSec, 300)
  assert.equal(hi.heartbeatMs, 5000)
  assert.equal(hi.heartbeatLagFactor, 50)
  const fl = normalize({ tickSec: 12.9, heartbeatLagFactor: 3.7 })
  assert.equal(fl.tickSec, 12)
  assert.equal(fl.heartbeatLagFactor, 3)
})

test('看门狗：默认常量导出，snapshot 带自定义 heartbeatMs / lagFactor', () => {
  assert.equal(HEARTBEAT_MS, 250)
  assert.equal(LAG_FACTOR, 4)
  const wd = makeWatchdog({ heartbeatMs: 1000, lagFactor: 7 })
  const snap = wd.snapshot()
  assert.equal(snap.heartbeatMs, 1000)
  assert.equal(snap.lagFactor, 7)
  wd.stop()
})

test('judge：自定义 watchdog.lagFactor 生效（350ms 在 factor 3 下算卡，factor 4 下不算）', () => {
  const w3 = { snapshot: () => ({ maxGap: 350, sinceLastBeat: 20, heartbeatMs: 100, lagFactor: 3 }) }
  const w4 = { snapshot: () => ({ maxGap: 350, sinceLastBeat: 20, heartbeatMs: 100, lagFactor: 4 }) }
  assert.equal(judge({ watchdog: w3, inFlight: 1 }), 'event-loop-stuck')
  assert.equal(judge({ watchdog: w4, inFlight: 1 }), 'net-slow')
  // 显式传参优先级高于 watchdog 自带
  assert.equal(judge({ watchdog: w4, inFlight: 0, lagFactor: 3 }), 'frozen')
})

test('index.js 接线：makeWatchdog 读 cfg、withDeadline 传 lagFactor、tick 用 setTimeout 链重读 tickSec/tickBootSec', () => {
  assert.ok(idx.includes('makeWatchdog({ heartbeatMs: cfg.heartbeatMs, lagFactor: cfg.heartbeatLagFactor })'), 'watchdog not wired to cfg')
  assert.ok(idx.includes('lagFactor: refreshCfg().heartbeatLagFactor'), 'withDeadline lagFactor not wired')
  assert.ok(!idx.includes('setInterval(() => {\n      tick()'), 'old setInterval tick still present')
  const seg = idx.slice(idx.indexOf('const armTick = ()'), idx.indexOf('ctx.effect', idx.indexOf('const armTick = ()')))
  assert.ok(seg.includes('refreshCfg().tickSec'), 'tickSec not read per arm')
  assert.ok(seg.includes('refreshCfg().tickBootSec'), 'tickBootSec not read')
  assert.ok(idx.includes('deadlineWd.stop()'), 'watchdog not stopped on dispose')
})

test('设置页：FIELDS 含运行环境四键', () => {
  for (const k of ['tickSec', 'tickBootSec', 'heartbeatMs', 'heartbeatLagFactor']) {
    const needle = 'group: "运行环境", kind: "number", path: ["' + k + '"]'
    assert.ok(cliSrc.includes(needle), 'missing field: ' + k)
  }
})
