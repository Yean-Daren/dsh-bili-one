/**
 * 报告强度三档 reportLevel 测试：三档语义 / 归一化 / 宿主写作闸 / 接线断言。
 * 矩阵 §4.3「报告强度三档 reportLevel」（参考 dsh-bili-scroll index.js:930/1260-1266）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { REPORT_LEVELS, normReportLevel, scanReportNote, shouldWriteReport } from '../lib/report-level.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

test('三档：full / brief / off', () => {
  assert.deepEqual(REPORT_LEVELS, ['full', 'brief', 'off'])
})

test('normReportLevel：认识的透传，不认识的回落 full', () => {
  assert.equal(normReportLevel('full'), 'full')
  assert.equal(normReportLevel('brief'), 'brief')
  assert.equal(normReportLevel('off'), 'off')
  assert.equal(normReportLevel(' FULL '), 'full')
  assert.equal(normReportLevel('verbose'), 'full')
  assert.equal(normReportLevel(''), 'full')
  assert.equal(normReportLevel(undefined), 'full')
  assert.equal(normReportLevel(null), 'full')
})

test('scanReportNote：brief 说薄版', () => {
  const s = scanReportNote('brief')
  assert.ok(s.includes('薄版'))
  assert.ok(s.includes('一两行'))
  assert.ok(!s.includes('写完整版'))
})

test('scanReportNote：off 说不写日报、别生成报告', () => {
  const s = scanReportNote('off')
  assert.ok(s.includes('不要写日报'))
  assert.ok(s.includes('别生成任何报告'))
})

test('scanReportNote：full 说完整版，认不出的也回落完整版', () => {
  assert.ok(scanReportNote('full').includes('完整版'))
  assert.equal(scanReportNote('weird'), scanReportNote('full'))
  assert.equal(scanReportNote(undefined), scanReportNote('full'))
})

test('shouldWriteReport：只有 off 不落文件', () => {
  assert.equal(shouldWriteReport('full'), true)
  assert.equal(shouldWriteReport('brief'), true)
  assert.equal(shouldWriteReport('off'), false)
  assert.equal(shouldWriteReport('weird'), true)
})

test('接线：index.js import 了 report-level', () => {
  const src = read('index.js')
  assert.ok(/import\s*\{[^}]*scanReportNote[^}]*shouldWriteReport[^}]*\}\s*from\s*'\.\/lib\/report-level\.mjs'/.test(src))
})

test('接线：SCAN_PROMPT 带 reportLevel 参数，并把说明拼进提示词', () => {
  const src = read('index.js')
  assert.ok(src.includes("const SCAN_PROMPT = (direction, n, reportLevel = 'full') =>"))
  assert.ok(src.includes('scanReportNote(reportLevel)'))
})

test('接线：buildScanPrompt 把 cfg.reportLevel 传进 SCAN_PROMPT', () => {
  const src = read('index.js')
  assert.ok(src.includes('SCAN_PROMPT(direction, n, cfg.reportLevel)'))
})

test('接线：afterScan 落文件受 shouldWriteReport 闸门保护', () => {
  const src = read('index.js')
  assert.ok(src.includes('if (shouldWriteReport(cfg.reportLevel)) {'))
})

test('配置侧：config.mjs 有 reportLevel（默认 full，只认三档）', () => {
  const src = read('lib/config.mjs')
  assert.ok(src.includes('reportLevel'))
  assert.ok(src.includes("'full'") && src.includes("'brief'") && src.includes("'off'"))
})
