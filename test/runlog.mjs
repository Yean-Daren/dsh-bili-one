/**
 * test/runlog.mjs —— 本轮进度 runlog（矩阵 §5.2「本轮进度 runlog」）
 * node --test test/runlog.mjs
 * 纯文件/字符串注入，不碰真实时间；最后一条读 index.js 源码钉「产品真的调了」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { inferStage, logTail, runsToLines, recentRunLines, runLogSnapshot, makeRunLog } from '../lib/runlog.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

test('inferStage：六档按参考实现命中', () => {
  assert.equal(inferStage('bili_send_message'), '发私信')
  assert.equal(inferStage('bili_reply'), '发评论')
  assert.equal(inferStage('报告 out/2026.md'), '写报告')
  assert.equal(inferStage('whisper 转写中'), '转写')
  assert.equal(inferStage('bili_subtitle'), '读字幕')
  assert.equal(inferStage('bili_search 搜索'), '检索')
  assert.equal(inferStage('bili_view 无关内容'), '')
  assert.equal(inferStage(''), '')
})

test('inferStage：优先级 私信 > 评论 > 报告 > 转写 > 字幕 > 检索', () => {
  assert.equal(inferStage('bili_reply 和 bili_send_message 都在'), '发私信')
  assert.equal(inferStage('bili_reply 报告'), '发评论')
  assert.equal(inferStage('报告 whisper'), '写报告')
  assert.equal(inferStage('whisper bili_subtitle'), '转写')
  assert.equal(inferStage('bili_subtitle bili_search'), '读字幕')
})

test('logTail：去 ANSI、去空行、每行截 300', () => {
  const text = '\u001b[31m红字\u001b[0m\n\n' + '长'.repeat(400) + '\n尾行\n'
  const out = logTail(text, 30)
  assert.equal(out.length, 3)
  assert.equal(out[0], '红字')
  assert.equal(out[1].length, 300)
  assert.equal(out[2], '尾行')
})

test('logTail：n 夹在 5..200', () => {
  const text = Array.from({ length: 300 }, (_, i) => 'l' + i).join('\n')
  assert.equal(logTail(text, 1).length, 5)
  assert.equal(logTail(text, 999).length, 200)
  assert.equal(logTail(text, 0).length, 30)
  assert.equal(logTail(text, 'abc').length, 30)
})

test('runsToLines：坏行跳过，ok/fail 与 code 原样', () => {
  const text = [
    JSON.stringify({ when: '2026-12-17T13:00:00Z', op: 'bili_view', ok: true }),
    'not json',
    JSON.stringify({ when: '2026-12-17T13:01:00Z', op: 'bili_search', ok: false, code: -412 }),
    '',
  ].join('\n')
  const lines = runsToLines(text)
  assert.equal(lines.length, 2)
  assert.equal(lines[0], '2026-12-17T13:00:00Z bili_view ok')
  assert.equal(lines[1], '2026-12-17T13:01:00Z bili_search FAIL -412')
})

test('recentRunLines：没有 run.log 时走 runs.jsonl 尾部，stage 跟着走', () => {
  const dir = mkdtempSync(join(tmpdir(), 'runlog-'))
  try {
    const runs = join(dir, 'runs.jsonl')
    writeFileSync(runs, [
      JSON.stringify({ when: 't1', op: 'bili_view', ok: true }),
      JSON.stringify({ when: 't2', op: 'bili_search', ok: true }),
    ].join('\n') + '\n', 'utf8')
    const snap = runLogSnapshot({ runFile: join(dir, 'none.log'), runsFile: runs, n: 30 })
    assert.equal(snap.ok, true)
    assert.equal(snap.source, 'runs.jsonl')
    assert.equal(snap.lines.length, 2)
    assert.equal(snap.stage, '检索')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('recentRunLines：run.log 优先于 runs.jsonl', () => {
  const dir = mkdtempSync(join(tmpdir(), 'runlog-'))
  try {
    const runFile = join(dir, 'run.log')
    const runs = join(dir, 'runs.jsonl')
    writeFileSync(runFile, 'bili_send_message 私信\n', 'utf8')
    writeFileSync(runs, JSON.stringify({ when: 't1', op: 'bili_search', ok: true }) + '\n', 'utf8')
    const snap = makeRunLog({ runFile, runsFile: runs }).snapshot(30)
    assert.equal(snap.source, 'run.log')
    assert.equal(snap.stage, '发私信')
    assert.deepEqual(snap.lines, ['bili_send_message 私信'])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('runLogSnapshot：文件都不存在 → ok / 空列表 / 空阶段', () => {
  const snap = makeRunLog({ runFile: '', runsFile: '' }).snapshot(30)
  assert.deepEqual(snap, { ok: true, stage: '', lines: [], source: 'runs.jsonl' })
})

test('makeRunLog.snapshot：n 限制尾部条数（最少 5）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'runlog-'))
  try {
    const runs = join(dir, 'runs.jsonl')
    const rows = Array.from({ length: 20 }, (_, i) => JSON.stringify({ when: 't' + i, op: 'bili_view', ok: true }))
    writeFileSync(runs, rows.join('\n') + '\n', 'utf8')
    const rl = makeRunLog({ runsFile: runs })
    assert.equal(rl.snapshot(30).lines.length, 20)
    assert.equal(rl.snapshot(7).lines.length, 7)
    assert.equal(rl.snapshot(1).lines.length, 5)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('产品接线：index.js import makeRunLog、建 runLog 单例、/runlog 路由调 runLog.snapshot', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(src, /import\s*\{\s*makeRunLog\s*\}\s*from\s*'\.\/lib\/runlog\.mjs'/)
  assert.match(src, /const runLog = makeRunLog\(\{\s*runFile: join\(paths\.dir, 'run\.log'\),\s*runsFile: join\(paths\.dir, 'logs', 'runs\.jsonl'\)\s*\}\)/)
  assert.match(src, /'GET \/runlog': route\('GET', '\/runlog',[\s\S]{0,200}return runLog\.snapshot\(n\)/)
})
