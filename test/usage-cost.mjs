import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import {
  BJ_OFFSET_MS, PEAK_PRICE, HOLIDAYS, CALENDAR_YEARS,
  beijingParts, isHoliday, isPeak, priceAt, costOf, costOfRow, summarizeUsageCost,
} from '../lib/usage-cost.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const indexSrc = readFileSync(join(root, 'index.js'), 'utf8')
const ledgerSrc = readFileSync(join(root, 'lib/usage-ledger.mjs'), 'utf8')

const bj = (s) => Date.parse(s + '+08:00')
const DAY = 24 * 3600 * 1000

test('峰时窗口：工作日 09:00–12:00、14:00–18:00 左闭右开', () => {
  assert.equal(isPeak(bj('2026-12-17T08:59:00')), false)
  assert.equal(isPeak(bj('2026-12-17T09:00:00')), true)
  assert.equal(isPeak(bj('2026-12-17T11:59:00')), true)
  assert.equal(isPeak(bj('2026-12-17T12:00:00')), false)
  assert.equal(isPeak(bj('2026-12-17T13:59:00')), false)
  assert.equal(isPeak(bj('2026-12-17T14:00:00')), true)
  assert.equal(isPeak(bj('2026-12-17T17:59:00')), true)
  assert.equal(isPeak(bj('2026-12-17T18:00:00')), false)
  assert.equal(isPeak(bj('2026-12-17T23:00:00')), false)
})

test('周末整天谷时', () => {
  assert.equal(isPeak(bj('2026-12-19T10:00:00')), false) // 周六
  assert.equal(isPeak(bj('2026-12-20T15:00:00')), false) // 周日
  assert.equal(isPeak(bj('2026-12-18T10:00:00')), true)  // 周五
})

test('法定节假日（工作日）全天谷时；HOLIDAYS 表含 2026 国庆/春节', () => {
  assert.equal(HOLIDAYS.has('2026-10-01'), true)
  assert.equal(HOLIDAYS.has('2026-02-16'), true)
  assert.equal(isHoliday(bj('2026-10-01T10:00:00')), true)
  assert.equal(isPeak(bj('2026-10-01T10:00:00')), false)
  assert.equal(isPeak(bj('2026-05-01T15:00:00')), false) // 周五劳动节
  assert.equal(isHoliday(bj('2026-12-17T10:00:00')), false)
  assert.equal(isHoliday(bj('2026-10-02T10:00:00')), true)
})

test('判断用北京时间而非本机时区：同一瞬时的 UTC 写法结果一致', () => {
  // 2026-12-17T02:00Z = 北京周四 10:00 → 峰
  assert.equal(isPeak(Date.parse('2026-12-17T02:00:00Z')), true)
  // 2026-12-17T16:30Z = 北京周五 00:30 → 谷
  assert.equal(isPeak(Date.parse('2026-12-17T16:30:00Z')), false)
  // 2026-12-17T06:30Z = 北京周四 14:30 → 峰
  assert.equal(isPeak(Date.parse('2026-12-17T06:30:00Z')), true)
  const p = beijingParts(bj('2026-12-17T09:05:00'))
  assert.equal(p.dateKey, '2026-12-17')
  assert.equal(p.weekday, 4)
  assert.equal(p.minuteOfDay, 9 * 60 + 5)
  assert.equal(beijingParts('nope'), null)
  assert.equal(isPeak('nope'), false)
})

test('priceAt：峰价 = 基价，谷价 = 半价，含 period/discount/unit', () => {
  const peak = priceAt(bj('2026-12-17T10:00:00'))
  assert.equal(peak.period, 'peak')
  assert.equal(peak.discount, 1)
  assert.deepEqual(peak.unit, { cacheHit: 0.04, cacheMiss: 2, output: 8 })
  const off = priceAt(bj('2026-12-19T10:00:00'))
  assert.equal(off.period, 'off-peak')
  assert.equal(off.discount, 0.5)
  assert.deepEqual(off.unit, { cacheHit: 0.02, cacheMiss: 1, output: 4 })
  assert.equal(peak.calendarCovered, true)
})

test('节假日日历覆盖年份标记：2026 覆盖，2025 未覆盖', () => {
  assert.equal(CALENDAR_YEARS.has(2026), true)
  assert.equal(priceAt(bj('2025-06-18T10:00:00')).calendarCovered, false)
  assert.equal(priceAt(bj('2026-06-18T10:00:00')).calendarCovered, true)
})

test('costOf：100 万 in、100 万 cache、100 万 out 峰时 = 2 + 0.04 + 8 = 10.04 元', () => {
  const ts = bj('2026-12-17T10:00:00')
  assert.equal(costOf({ in: 1e6 }, ts), 2)
  assert.equal(costOf({ cache: 1e6 }, ts), 0.04)
  assert.equal(costOf({ out: 1e6 }, ts), 8)
  assert.equal(costOf({ in: 1e6, cache: 1e6, out: 1e6 }, ts), 10.04)
  assert.equal(costOf({ in: 1e6, cache: 1e6, out: 1e6 }, bj('2026-12-19T10:00:00')), 5.02)
})

test('costOf 负数/非数字按 0 计；空对象 0； BJ_OFFSET_MS 固定 8h', () => {
  const ts = bj('2026-12-17T10:00:00')
  assert.equal(costOf({ in: -1, out: 'x' }, ts), 0)
  assert.equal(costOf({}, ts), 0)
  assert.equal(costOf(undefined, ts), 0)
  assert.equal(BJ_OFFSET_MS, 8 * 3600 * 1000)
})

test('costOfRow：读 row.at 按时段计价；缺 at 用 row.day 当天正午；坏日期 0', () => {
  const peakRow = { at: '2026-12-17T02:00:00.000Z', day: '2026-12-17', in: 1e6, cache: 0, out: 0 }
  assert.equal(costOfRow(peakRow), 2)
  // day 当天正午（12:00 北京 → 12:00 是谷时）
  assert.equal(costOfRow({ day: '2026-12-17', in: 1e6 }), 1)
  // 节假日正午也是谷时
  assert.equal(costOfRow({ day: '2026-10-01', in: 1e6 }), 1)
  // 9 点后：2026-12-17 09:30 峰，但缺 at 走 12:00 谷（明确约定）
  assert.equal(costOfRow({ day: '2026-12-17', in: 1e6, out: 0 }), 1)
  assert.equal(costOfRow({ day: 'bad-date', in: 1e6 }), 0)
  assert.equal(costOfRow({}), 0)
})

test('summarizeUsageCost：按天合计、倒序、days 限幅、rounds 计数、estimate 标记', () => {
  const rows = [
    { day: '2026-12-17', at: '2026-12-17T02:00:00.000Z', in: 1e6, cache: 0, out: 0 }, // 2
    { day: '2026-12-17', at: '2026-12-17T10:00:00.000Z', in: 0, cache: 0, out: 1e6 },  // 18:00 北京→谷 4
    { day: '2026-12-18', at: '2026-12-18T02:00:00.000Z', in: 0, cache: 1e6, out: 0 },  // 0.04
    { day: 'bad', in: 1e6 },
  ]
  const s = summarizeUsageCost(rows, { days: 7 })
  assert.equal(s.days, 7)
  assert.equal(s.currency, 'CNY')
  assert.equal(s.estimate, true)
  assert.equal(s.total, 6.04)
  assert.deepEqual(s.byDay.map((d) => d.day), ['2026-12-18', '2026-12-17'])
  assert.equal(s.byDay[1].cost, 6)
  assert.equal(s.byDay[1].rounds, 2)
  assert.equal(s.byDay[0].cost, 0.04)
  assert.equal(summarizeUsageCost(rows, { days: 1 }).byDay.length, 1)
  assert.equal(summarizeUsageCost(rows, { days: 0 }).days, 7)
  assert.equal(summarizeUsageCost(rows, { days: 9999 }).days, 366)
  assert.deepEqual(summarizeUsageCost(null), { days: 7, byDay: [], total: 0, currency: 'CNY', estimate: true })
})

test('接线断言：index.js 用上了 usage-cost（GET /usage 带 cost/price，bili_usage 也带）', () => {
  assert.match(indexSrc, /import \{ priceAt, summarizeUsageCost \} from '\.\/lib\/usage-cost\.mjs'/)
  assert.match(indexSrc, /cost: summarizeUsageCost\(usageLedger\.rows\(\), \{ days \}\)/)
  assert.match(indexSrc, /price: priceAt\(\)/)
  const matches = indexSrc.match(/summarizeUsageCost\(usageLedger\.rows\(\)/g) || []
  assert.ok(matches.length >= 2, 'GET /usage 与 bili_usage 两处都要出 cost')
  assert.match(ledgerSrc, /rows: \(\) => readUsageRows\(file\)/)
})

test('接线断言：PEAK_PRICE 与官方价一致（缓存 0.04 / 未命中 2 / 输出 8）', () => {
  assert.deepEqual(PEAK_PRICE, { cacheHit: 0.04, cacheMiss: 2, output: 8 })
})
