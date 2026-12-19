import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  USAGE_FILE_NAME, usageDay, normalizeUsage, recordUsage,
  readUsageRows, readUsageToday, readUsageHistory, makeUsageLedger,
} from '../lib/usage-ledger.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = readFileSync(join(root, 'index.js'), 'utf8')
const fresh = () => join(mkdtempSync(join(tmpdir(), 'bili-usage-')), USAGE_FILE_NAME)

test('USAGE_FILE_NAME 是 usage-log.jsonl', () => {
  assert.equal(USAGE_FILE_NAME, 'usage-log.jsonl')
})

test('usageDay 输出本地日历日 YYYY-MM-DD；非法时间给空串', () => {
  const d = new Date(2026, 11, 19, 23, 30, 0)
  assert.equal(usageDay(d), '2026-12-19')
  assert.equal(usageDay(new Date('nope')), '')
})

test('normalizeUsage：负数/NaN/字符串收成非负整数', () => {
  assert.deepEqual(normalizeUsage({ in: 10, cache: -3, out: '7', steps: 1.9 }), { in: 10, cache: 0, out: 7, steps: 1 })
  assert.deepEqual(normalizeUsage(null), { in: 0, cache: 0, out: 0, steps: 0 })
})

test('全 0 不写空账：skipped=true', () => {
  const file = fresh()
  const r = recordUsage(file, { in: 0, cache: 0, out: 0 }, new Date('2026-12-19T05:00:00Z'))
  assert.equal(r.ok, false)
  assert.equal(r.skipped, true)
  assert.equal(readUsageRows(file).length, 0)
})

test('recordUsage 写一行 JSONL，字段齐全', () => {
  const file = fresh()
  const r = recordUsage(file, { in: 100, cache: 20, out: 30, steps: 4 }, new Date('2026-12-19T05:00:00Z'))
  assert.equal(r.ok, true)
  assert.equal(r.row.in, 100)
  assert.equal(r.row.cache, 20)
  assert.equal(r.row.out, 30)
  assert.equal(r.row.steps, 4)
  assert.equal(r.row.at, '2026-12-19T05:00:00.000Z')
  assert.match(r.row.day, /^\d{4}-\d{2}-\d{2}$/)
  const raw = readFileSync(file, 'utf8')
  assert.equal(raw.trimEnd().split('\n').length, 1)
})

test('末尾无换行时先补 \n，不粘成 }{', () => {
  const file = fresh()
  writeFileSync(file, JSON.stringify({ at: 'x', day: '2026-12-19', in: 1, cache: 0, out: 0, steps: 0 }), 'utf8')
  const r = recordUsage(file, { in: 2 }, new Date('2026-12-19T05:00:00Z'))
  assert.equal(r.ok, true)
  const raw = readFileSync(file, 'utf8')
  assert.equal(raw.includes('}{'), false)
  assert.equal(readUsageRows(file).length, 2)
})

test('readUsageRows 跳过坏行与非对象', () => {
  const file = fresh()
  writeFileSync(file, [
    'not json',
    JSON.stringify({ day: '2026-12-19', in: 5, cache: 0, out: 0 }),
    '',
    JSON.stringify([1, 2]),
    JSON.stringify({ day: '2026-12-18', in: 1, cache: 1, out: 1 }),
  ].join('\n'), 'utf8')
  assert.equal(readUsageRows(file).length, 2)
})

test('readUsageToday 只算当天，tokens = in+cache+out', () => {
  const file = fresh()
  const day1 = new Date(2026, 11, 19, 10, 0, 0)
  const day2 = new Date(2026, 11, 18, 10, 0, 0)
  recordUsage(file, { in: 100, cache: 50, out: 10, steps: 2 }, day1)
  recordUsage(file, { in: 1, cache: 1, out: 1 }, day1)
  recordUsage(file, { in: 999, cache: 0, out: 0 }, day2)
  const today = readUsageToday(file, day1)
  assert.equal(today.day, '2026-12-19')
  assert.equal(today.rounds, 2)
  assert.equal(today.tokens, 100 + 50 + 10 + 3)
  assert.equal(today.in, 101)
  assert.equal(today.cache, 51)
  assert.equal(today.out, 11)
  assert.equal(today.steps, 2)
  assert.equal('cost' in today, false)
})

test('readUsageHistory 按天倒序，days 限幅 1..366', () => {
  const file = fresh()
  recordUsage(file, { in: 10 }, new Date(2026, 11, 19, 10, 0, 0))
  recordUsage(file, { in: 20 }, new Date(2026, 11, 18, 10, 0, 0))
  recordUsage(file, { in: 30 }, new Date(2026, 11, 17, 10, 0, 0))
  const h = readUsageHistory(file, { days: 2 })
  assert.equal(h.length, 2)
  assert.deepEqual(h.map((x) => x.day), ['2026-12-19', '2026-12-18'])
  assert.equal(h[0].tokens, 10)
  assert.equal(readUsageHistory(file, { days: 0 }).length, 3) // 0/缺省回落到默认 7 天
  assert.equal(readUsageHistory(file, { days: 1 }).length, 1)
  assert.equal(readUsageHistory(file, { days: 9999 }).length, 3)
})

test('makeUsageLedger 注入 now：record / today / history 一致', () => {
  const file = fresh()
  let now = new Date(2026, 11, 19, 9, 0, 0).getTime()
  const led = makeUsageLedger({ file, now: () => now })
  led.record({ in: 3, cache: 4, out: 5, steps: 1 })
  assert.equal(led.today().tokens, 12)
  assert.equal(led.today().rounds, 1)
  now = new Date(2026, 11, 20, 9, 0, 0).getTime()
  led.record({ in: 1 })
  assert.equal(led.today().tokens, 1)
  assert.equal(led.history(7).length, 2)
})

test('接线断言：index.js 真的用了 usage-ledger', () => {
  assert.match(src, /import \{ makeUsageLedger \} from '\.\/lib\/usage-ledger\.mjs'/)
  assert.match(src, /const usageLedger = makeUsageLedger\(\{ file: join\(paths\.dir, 'usage-log\.jsonl'\) \}\)/)
  assert.match(src, /'GET \/usage':/)
  assert.match(src, /'POST \/usage\/record':/)
  assert.match(src, /usage: usageLedger\.today\(\)/)
  assert.match(src, /name: 'bili_usage'/)
})
