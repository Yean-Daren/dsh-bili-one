/**
 * test/comment-debt.mjs —— 评论欠账闸（矩阵 §5.2「评论欠账闸（15 分钟没发评论就禁私信）」）
 * node --test test/comment-debt.mjs
 * 纯时钟注入；最后三条读 index.js 源码钉「产品真的调了」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { makeCommentDebt, commentOn, DEBT_WINDOW_MS } from '../lib/comment-debt.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

test('commentOn：autoComment 开着 + 有 mentionName + 投递不是 only', () => {
  assert.equal(commentOn({ autoComment: true, mentionName: '大肥鱼', dmMode: 'both' }), true)
  assert.equal(commentOn({ autoComment: true, mentionName: 'x', dmMode: 'off' }), true, 'off 也记欠（闸独立于投递闸）')
  assert.equal(commentOn({ autoComment: true, mentionName: 'x', dmMode: 'only' }), false)
  assert.equal(commentOn({ autoComment: false, mentionName: 'x', dmMode: 'both' }), false)
  assert.equal(commentOn({ autoComment: true, mentionName: '', dmMode: 'both' }), false)
  assert.equal(commentOn(null), false)
})

test('不欠账时 block 放行', () => {
  const d = makeCommentDebt({ now: () => 1000 })
  assert.equal(d.pending(), null)
  assert.equal(d.block(), null)
})

test('owe 记账 → 窗口内 block 被拦，带剩余分钟与 hint', () => {
  let t = 1000
  const d = makeCommentDebt({ now: () => t })
  d.owe()
  assert.deepEqual(d.pending(), { at: 1000 })
  t = 1000 + 60 * 1000
  const b = d.block()
  assert.equal(b.blocked, true)
  assert.equal(b.ageMs, 60 * 1000)
  assert.equal(b.remainMs, DEBT_WINDOW_MS - 60 * 1000)
  assert.match(b.hint, /bili_reply/)
  assert.match(b.hint, /force/)
})

test('owe 不续期：已欠着时第二次 owe 保留原时间戳', () => {
  let t = 1000
  const d = makeCommentDebt({ now: () => t })
  d.owe()
  t = 5000
  d.owe()
  assert.equal(d.pending().at, 1000)
})

test('settle 清账：调过 bili_reply 就放行私信（成败都算）', () => {
  const d = makeCommentDebt({ now: () => 1000 })
  d.owe()
  d.settle()
  assert.equal(d.pending(), null)
  assert.equal(d.block(), null)
})

test('15 分钟边界：到点自动作废（ageMs >= windowMs）', () => {
  let t = 0
  const d = makeCommentDebt({ now: () => t, windowMs: 900000 })
  d.owe()
  t = 899999
  assert.equal(d.block().blocked, true)
  t = 900000
  assert.equal(d.block(), null)
  assert.equal(d.pending(), null)
})

test('时钟回拨（now < at）不崩：按 0 岁算仍拦', () => {
  let t = 10000
  const d = makeCommentDebt({ now: () => t })
  d.owe()
  t = 9000
  const b = d.block()
  assert.equal(b.blocked, true)
  assert.equal(b.ageMs, 0)
})

test('block 过期后再 owe 是新的一笔', () => {
  let t = 0
  const d = makeCommentDebt({ now: () => t, windowMs: 900000 })
  d.owe()
  t = 900000
  assert.equal(d.block(), null)
  t = 950000
  d.owe()
  assert.equal(d.pending().at, 950000)
  t = 950000 + 1000
  assert.equal(d.block().blocked, true)
})

test('产品接线：import + 单例 + 三处调用点都在', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  assert.match(src, /import \{ makeCommentDebt, commentOn \} from '\.\/lib\/comment-debt\.mjs'/)
  assert.match(src, /const commentDebt = makeCommentDebt\(\{\}\)/)
  assert.match(src, /if \(commentOn\(cfg\)\) commentDebt\.owe\(\)/)
  assert.match(src, /commentDebt\.settle\(\)/)
  assert.match(src, /commentDebt\.block\(\)/)
})

test('欠账闸在 bili_send_message 里、先于实际私信调用，且不看 force', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  const iTool = src.indexOf("name: 'bili_send_message'")
  assert.ok(iTool > 0)
  const iGate = src.indexOf('commentDebt.block()', iTool)
  const iCall = src.indexOf("call('bili_send_message'", iTool)
  assert.ok(iGate > iTool && iCall > iGate, '欠账闸应在 bili_send_message 执行体里、先于 call')
  // 只看闸本体（iGate → 紧随其后的 uid 行），不含后面投资方式闸那句 force
  const gateEnd = src.indexOf('const uid = Number(args.uid)', iGate)
  const gateBlock = src.slice(iGate, gateEnd)
  assert.ok(gateEnd > iGate && !/args\.force/.test(gateBlock), '欠账闸故意不看 force（模型会习惯性带 force:true 绕过）')
})

test('欠账记账在 bili_scan 执行体里；清账在 bili_reply 的调用之前', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8').replace(/\r\n/g, '\n')
  const iScan = src.indexOf("name: 'bili_scan'")
  const iOwe = src.indexOf('commentDebt.owe()', iScan)
  const iSub = src.indexOf('return runSubagent(parent, prompt', iScan)
  assert.ok(iOwe > iScan && iSub > iOwe, 'owe 应在 bili_scan 里、runSubagent 之前')
  const iReply = src.indexOf("name: 'bili_reply'")
  const iSettle = src.indexOf('commentDebt.settle()', iReply)
  const iCall = src.indexOf("call('bili_reply'", iReply)
  assert.ok(iSettle > iReply && iCall > iSettle, 'settle 应在 bili_reply 里、真发之前')
})
