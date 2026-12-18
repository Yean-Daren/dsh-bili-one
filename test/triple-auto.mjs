/**
 * test/triple-auto.mjs —— 自动三连闭环（矩阵 §5.2「自动三连闭环」）
 * node --test test/triple-auto.mjs
 * 纯逻辑测挑选规则，源码断言钉「产品真的接了」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { pickTripleTargets, looksLikeReport, parseReportBvs, parseLikeIntents } from '../lib/triple-auto.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const BV = (c) => 'BV1' + String(c).padEnd(9, 'a').slice(0, 9)

test('报告里标了「值得看」的段只挑那些；其他档位不点', () => {
  const t = [
    '### BV1aaaaaaaaa 标题A', '档位：可以看',
    '### BV1bbbbbbbbb 标题B', '档位：值得看',
    '### BV1ccccccccc 标题C', '档位：值得看',
    '### BV1ddddddddd 标题D', '档位：不值当',
  ].join('\n')
  const { targets, source } = pickTripleTargets(t, ['BV1eeeeeeeeee', 'BV1fffffffff'])
  assert.deepEqual(targets, ['BV1bbbbbbbbb', 'BV1ccccccccc'])
  assert.equal(source, 'report')
})

test('一段都没标值得看 → 退 lastBvs 前 5', () => {
  const list = Array.from({ length: 8 }, (_, i) => BV(i))
  const t = list.map((b, i) => `### ${b} 标题${i}\n档位：可以看`).join('\n')
  const { targets, source } = pickTripleTargets(t, list)
  assert.deepEqual(targets, list.slice(0, 5))
  assert.equal(source, 'lastBvs')
})

test('没有段标题（纯 BV 行）→ 无「值得看」→ 退 lastBvs；没有 lastBvs → none', () => {
  assert.deepEqual(pickTripleTargets('随便看看 BV1aaaaaaaaa', []), { targets: [], source: 'none' })
  assert.deepEqual(pickTripleTargets('随便看看 BV1aaaaaaaaa', ['BV1bbbbbbbbb']) , { targets: ['BV1bbbbbbbbb'], source: 'lastBvs' })
})

test('去重 + 最多 5 条', () => {
  const secs = []
  for (let i = 0; i < 4; i++) secs.push(`### ${BV(1)} 重复\n档位：值得看`)
  for (let i = 2; i <= 7; i++) secs.push(`### ${BV(i)} 标题\n档位：值得看`)
  const { targets, source } = pickTripleTargets(secs.join('\n'), [])
  assert.equal(source, 'report')
  assert.equal(targets.length, 5)
  assert.equal(new Set(targets).size, 5)
})

test('档位行在标题前、或全角冒号，也算（空白容忍）', () => {
  const t = '档位 : 值得看\n### BV1aaaaaaaaa 标题'
  assert.deepEqual(pickTripleTargets(t, []).targets, [])
  const t2 = '### BV1aaaaaaaaa 标题\n档位:值得看'
  assert.deepEqual(pickTripleTargets(t2, []).targets, ['BV1aaaaaaaaa'])
})

test('looksLikeReport：要有档位行 + BV', () => {
  assert.equal(looksLikeReport('### BV1aaaaaaaaa 标题\n档位：值得看'), true)
  assert.equal(looksLikeReport('只有 BV1aaaaaaaaa 没档位'), false)
  assert.equal(looksLikeReport('只有 档位：值得看 没 BV'), false)
  assert.equal(looksLikeReport(null), false)
})

test('parseReportBvs 去重保序', () => {
  assert.deepEqual(parseReportBvs('BV1aaaaaaaaa x BV1bbbbbbbbb y BV1aaaaaaaaa'), ['BV1aaaaaaaaa', 'BV1bbbbbbbbb'])
})


test('产品接线：index.js 真的 import 并调用', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.match(src, /import \{ looksLikeReport, pickTripleTargets, parseLikeIntents \} from '\.\/lib\/triple-auto\.mjs'/)
  const iAfter = src.indexOf('async function afterScan')
  const iPick = src.indexOf('pickTripleTargets(text, bvs, 5)', iAfter)
  const iTriple = src.indexOf('await runTriple(', iPick)
  assert.ok(iPick > iAfter && iTriple > iPick, 'afterScan 应 pick 并 await runTriple')
  assert.match(src, /async function runTriple\(args\)/)
  assert.match(src, /async execute\(args\) \{\n      return runTriple\(args\)\n    \},/)
  assert.match(src, /ctx\.on\('agent\/inbox\/inserted'/)
  const iHook = src.indexOf("ctx.on('agent/inbox/inserted'")
  assert.ok(src.indexOf('void afterScan(text, {})', iHook) > iHook, '钩子里应调用 afterScan')
})

test('parseLikeIntents：解析 ✅ 赞/投币/收藏/三连 · BV · 理由', () => {
  const t = [
    '✅ 赞 · BV1aaaaaaaaa · 真好看',
    '- ✅ 点赞 BV1bbbbbbbbb 标题不错',
    '✅ 投币: BV1aaaaaaaaa · 支持',
    '✅ 收藏 — BV1ccccccccc',
    '✅ 三连 · BV1ddddddddd · 全要',
  ].join('\n')
  assert.deepEqual(parseLikeIntents(t), [
    { action: 'like', bvid: 'BV1aaaaaaaaa', reason: '真好看' },
    { action: 'like', bvid: 'BV1bbbbbbbbb', reason: '标题不错' },
    { action: 'coin', bvid: 'BV1aaaaaaaaa', reason: '支持' },
    { action: 'fav', bvid: 'BV1ccccccccc', reason: '' },
    { action: 'triple', bvid: 'BV1ddddddddd', reason: '全要' },
  ])
})

test('parseLikeIntents：非 ✅ 行 / 坏 BV / 重复行 不认', () => {
  const t = [
    '❌ 不赞 · BV1aaaaaaaaa',
    '还没看 · BV1bbbbbbbbb · 晚点补',
    '✅ 赞 · BV1short · 坏号',
    '✅ 赞 · BV1aaaaaaaaa · 第一次',
    '✅ 赞 · BV1aaaaaaaaa · 重复',
  ].join('\n')
  assert.deepEqual(parseLikeIntents(t), [{ action: 'like', bvid: 'BV1aaaaaaaaa', reason: '第一次' }])
  assert.deepEqual(parseLikeIntents(null), [])
})

test('产品接线：意图行走 runTriple 同一套闸 + 钩子放行纯意图消息', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.match(src, /const intents = parseLikeIntents\(text\)/)
  assert.match(src, /runTriple\(\{ bvid: it\.bvid, mode: it\.action, reason: it\.reason \|\| '报告行 · 宿主代点' \}\)/)
  assert.match(src, /if \(!looksLikeReport\(text\) && parseLikeIntents\(text\)\.length === 0\) return/)
  assert.match(src, /st\.intentTriple = \{ at: Date\.now\(\), results: ires \}/)
  const iAfter = src.indexOf('async function afterScan')
  assert.ok(src.indexOf('const intents = parseLikeIntents(text)', iAfter) > iAfter, 'afterScan 里应解析意图行')
})
