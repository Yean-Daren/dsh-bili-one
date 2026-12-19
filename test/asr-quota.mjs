// ASR 每日熔断测试（node:test + tmpdir 真文件 + 产品接线断言）
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeAsrQuota, localDay, DEFAULT_ASR_PER_DAY, KEEP_DAYS } from '../lib/asr-quota.mjs'
import { DEFAULTS } from '../lib/config.mjs'

const tmpFile = () => join(mkdtempSync(join(tmpdir(), 'asr-quota-')), 'asr-count.json')
const NOW = () => new Date(2026, 11, 19, 12)

test('localDay 用本地日期 YYYY-MM-DD', () => {
  assert.equal(localDay(new Date(2026, 11, 19, 23, 59)), '2026-12-19')
  assert.equal(localDay(new Date(2026, 0, 2, 0, 1)), '2026-01-02')
})

test('默认上限 10；没账本 → ok, used 0, left 10', () => {
  assert.equal(DEFAULT_ASR_PER_DAY, 10)
  assert.equal(DEFAULTS.asrPerDay, 10)
  const q = makeAsrQuota({ file: tmpFile(), now: NOW })
  const c = q.check()
  assert.deepEqual({ ok: c.ok, used: c.used, limit: c.limit, left: c.left }, { ok: true, used: 0, limit: 10, left: 10 })
})

test('record 累加并落盘；换一个实例能读到（跨进程同文件）', () => {
  const f = tmpFile()
  const q = makeAsrQuota({ file: f, now: NOW })
  assert.equal(q.record(1), 1)
  assert.equal(q.record(1), 2)
  const q2 = makeAsrQuota({ file: f, now: NOW })
  assert.equal(q2.used(), 2)
  const raw = JSON.parse(readFileSync(f, 'utf8'))
  assert.equal(raw['2026-12-19'], 2)
})

test('到上限 → ok=false reason=asr-daily-cap left=0', () => {
  const q = makeAsrQuota({ file: tmpFile(), now: NOW })
  for (let i = 0; i < 10; i++) q.record(1)
  const c = q.check(10)
  assert.equal(c.ok, false)
  assert.equal(c.reason, 'asr-daily-cap')
  assert.equal(c.used, 10)
  assert.equal(c.left, 0)
})

test('limit 0 / 负 / 非数字 = 不限（ok 恒 true，left null）', () => {
  const q = makeAsrQuota({ file: tmpFile(), now: NOW })
  for (let i = 0; i < 20; i++) q.record(1)
  for (const lim of [0, -1, 'abc', null]) {
    const c = q.check(lim)
    assert.equal(c.ok, true)
    assert.equal(c.left, null)
  }
})

test('跨天自动清零（本地日期切天）', () => {
  let d = new Date(2026, 11, 19, 23, 0)
  const q = makeAsrQuota({ file: tmpFile(), now: () => d })
  for (let i = 0; i < 3; i++) q.record(1)
  assert.equal(q.check(10).left, 7)
  d = new Date(2026, 11, 20, 0, 1)
  assert.equal(q.day(), '2026-12-20')
  assert.equal(q.used(), 0)
  assert.equal(q.check(10).left, 10)
})

test('账本只留最近 7 天', () => {
  const f = tmpFile()
  const j = {}
  for (let i = 1; i <= 12; i++) j[`2026-12-${String(i).padStart(2, '0')}`] = i
  writeFileSync(f, JSON.stringify(j), 'utf8')
  const q = makeAsrQuota({ file: f, now: () => new Date(2026, 11, 12, 12) })
  q.record(1)
  const raw = JSON.parse(readFileSync(f, 'utf8'))
  const keys = Object.keys(raw).sort()
  assert.equal(keys.length, KEEP_DAYS)
  assert.equal(keys[0], '2026-12-06')
  assert.equal(raw['2026-12-01'], undefined)
})

test('stats 形状：day/used/limit/left；熔断时带 reason', () => {
  const q = makeAsrQuota({ file: tmpFile(), now: NOW })
  q.record(10)
  const s = q.stats(10)
  assert.deepEqual(s, { day: '2026-12-19', used: 10, limit: 10, left: 0, reason: 'asr-daily-cap' })
})

test('reset 只清今天，旧天还在', () => {
  const f = tmpFile()
  writeFileSync(f, JSON.stringify({ '2026-12-18': 5, '2026-12-19': 3 }), 'utf8')
  const q = makeAsrQuota({ file: f, now: NOW })
  q.reset()
  const raw = JSON.parse(readFileSync(f, 'utf8'))
  assert.equal(raw['2026-12-19'], undefined)
  assert.equal(raw['2026-12-18'], 5)
})

test('账本坏了不炸：当空账本，check 仍 ok', () => {
  const f = tmpFile()
  writeFileSync(f, '{not json', 'utf8')
  const q = makeAsrQuota({ file: f, now: NOW })
  assert.equal(q.check().ok, true)
  assert.equal(q.used(), 0)
})

test('产品接线：index.js 建 asrQuota、bili_asr 传 quota+asrPerDay、asr_ready 附统计；asr.mjs 熔断在本地 whisper 前并在 run 后 record', () => {
  const idx = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.ok(idx.includes("import { makeAsrQuota } from './lib/asr-quota.mjs'"))
  assert.ok(idx.includes("const asrQuota = makeAsrQuota({ file: join(CRED_BASE, 'asr-count.json') })"))
  assert.ok(idx.includes('quota: asrQuota, asrPerDay: cfg.asrPerDay'))
  assert.ok(idx.includes('asrQuotaNow = asrQuota.stats(cfg.asrPerDay)'))
  assert.ok(idx.includes('return { ...deep, asrQuota: asrQuotaNow }'))

  const asr = readFileSync(new URL('../lib/asr.mjs', import.meta.url), 'utf8')
  const iCheck = asr.indexOf('if (quota) {')
  const iRun = asr.indexOf("const r = await run(py, [ASR_SCRIPT, file,")
  const iRec = asr.indexOf('if (quota) quota.record(1)')
  assert.ok(iCheck > 0 && iRun > iCheck && iRec > iRun, 'quota.check 在本地 whisper 之前、record 在 run 之后')
  assert.ok(asr.includes("reason: q.reason, used: q.used, limit: q.limit"))
  assert.ok(asr.includes('bcutError: bc.why'))

  const cfg = readFileSync(new URL('../lib/config.mjs', import.meta.url), 'utf8')
  assert.ok(cfg.includes('asrPerDay: 10,'))
  assert.ok(cfg.includes('.default(DEFAULTS.asrPerDay).description('))
  assert.ok(cfg.includes('c.asrPerDay = clampInt(c.asrPerDay, 0, 100, DEFAULTS.asrPerDay)'))
})
