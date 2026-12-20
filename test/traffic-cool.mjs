// 风控熔断（-412/-352 等 BAN_CODES → 指数退避冷却落盘）与人工停手（12015/-105）。
//
// 为什么单独立这一组：矩阵 §5 曾把「点赞额度 + 风控熔断」记成 ⚠️「无冷却落盘」。
// 代码里 penalize() 写 coolUntil + save()、beforeWrite() 先 assertNotBlocked()、status() 报
// coolingFor —— 机制齐全但没有一条测试钉住。这里逐条钉死：冷却、恢复、指数封顶、落盘跨实例、
// 人工停手与 resume、成功 markSent 清零。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const { createTrafficGuard, BAN_CODES, MANUAL_CODES } = await import('../lib/traffic.mjs')

function freshGuard(start = 1_000_000) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-traffic-cool-'))
  const file = path.join(dir, 'traffic.json')
  const clock = { t: start }
  const g = createTrafficGuard({
    file,
    now: () => clock.t,
    settings: { writeGapSec: 0, dmGapSec: 0, writeDaily: 100, writeHourly: 100 },
  })
  return { g, clock, file }
}

const W = () => ({ url: 'mcp://bili_like_comment', body: { bvid: 'BV1test', rpid: 1 } })

test('penalize(-412)：写前被 cooling 拦，文案带剩余分钟', () => {
  const { g, clock } = freshGuard()
  g.penalize(-412, '风控')
  const s = g.status()
  assert.equal(s.coolingFor, 300)
  try {
    g.beforeWrite(W())
    assert.fail('应当抛 cooling')
  } catch (e) {
    assert.equal(e.code, 'cooling')
    assert.match(e.message, /正在退避（还剩约 5 分钟）/)
  }
  clock.t += 60_000
  assert.equal(g.status().coolingFor, 240)
})

test('冷却过期后自动放行', () => {
  const { g, clock } = freshGuard()
  g.penalize(-412)
  clock.t += 5 * 60_000
  const id = g.beforeWrite(W())
  assert.equal(typeof id, 'string')
  assert.equal(g.status().coolingFor, 0)
})

test('连续撞风控：5/10/20/30 分钟指数退避，封顶 30', () => {
  const { g, clock } = freshGuard()
  const mins = [5, 10, 20, 30, 30]
  for (const m of mins) {
    g.penalize(-412)
    assert.equal(g.status().coolingFor, m * 60)
    clock.t += m * 60_000 // 冷却结束后再撞下一次
  }
})

test('BAN_CODES 全部码都触发冷却，非风控码不触发', () => {
  for (const code of BAN_CODES) {
    const { g } = freshGuard()
    g.penalize(code)
    assert.ok(g.status().coolingFor > 0, `code ${code} 应触发冷却`)
  }
  const { g } = freshGuard()
  g.penalize(10031, '操作太快')
  assert.equal(g.status().coolingFor, 0)
  assert.equal(g.status().manual, '')
})

test('冷却落盘：新实例读同一个文件仍被拦', () => {
  const { g, clock, file } = freshGuard()
  g.penalize(-412)
  const g2 = createTrafficGuard({ file, now: () => clock.t })
  assert.equal(g2.status().coolingFor, 300)
  assert.throws(() => g2.beforeWrite(W()), (e) => e.code === 'cooling')
})

test('MANUAL_CODES（12015/-105）：停手等人，code=manual，文案含处理提示', () => {
  for (const code of MANUAL_CODES) {
    const { g } = freshGuard()
    g.penalize(code, 'raw')
    const s = g.status()
    assert.ok(s.manual.length > 0, `code ${code} 应设置 manual`)
    assert.match(s.manual, /B站原文：raw/)
    assert.match(s.manual, /需要验证码|账号有风险|未登录|code=-105/)
    try {
      g.beforeWrite(W())
      assert.fail('应当抛 manual')
    } catch (e) {
      assert.equal(e.code, 'manual')
      assert.match(e.message, /已停手，等人处理/)
    }
  }
})

test('补全风控码：-351 退避；-101/12014 人工处理；各带人话文案', () => {
  assert.ok(BAN_CODES.has(-351), 'BAN_CODES 应含 -351')
  assert.ok(MANUAL_CODES.has(-101) && MANUAL_CODES.has(12014), 'MANUAL_CODES 应含 -101/12014')
  const a = freshGuard().g
  a.penalize(-351)
  assert.ok(a.status().coolingFor > 0)
  const b = freshGuard().g
  b.penalize(12014, '风险')
  assert.match(b.status().manual, /账号有风险/)
  const c = freshGuard().g
  c.penalize(-101)
  assert.match(c.status().manual, /未登录/)
})

test('人工停手落盘跨实例；resume() 清掉 manual 与 coolUntil 才放行', () => {
  const { g, clock, file } = freshGuard()
  g.penalize(-412)
  g.penalize(12015)
  const g2 = createTrafficGuard({ file, now: () => clock.t })
  assert.throws(() => g2.beforeWrite(W()), (e) => e.code === 'manual')
  g2.resume()
  assert.equal(g2.status().manual, '')
  assert.equal(g2.status().coolingFor, 0)
  assert.equal(g2.status().streak, 0)
  assert.equal(typeof g2.beforeWrite(W()), 'string')
})

test('成功 markSent 清 streak 与 coolUntil（冷却解除）', () => {
  const { g, clock } = freshGuard()
  const id = g.beforeWrite(W())
  g.penalize(-412)
  assert.ok(g.status().coolingFor > 0)
  g.markSent(id)
  assert.equal(g.status().coolingFor, 0)
  assert.equal(g.status().streak, 0)
  // 再撞一次从 5 分钟重新计
  clock.t += 1
  g.penalize(-412)
  assert.equal(g.status().coolingFor, 300)
})

test('接线断言：index.js 写分支调 guardBizCode/traffic.penalize，ratelimit like 桶在', () => {
  const src = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(src, /guardBizCode\(r\)/, 'call() 写分支应过 guardBizCode')
  assert.match(src, /traffic\.penalize\(/, 'guardBizCode 应调 traffic.penalize')
  assert.match(src, /bili_like_comment: 'like'/, 'RL_BY_OP 应把点赞评论映射到 like 桶')
  const rl = fs.readFileSync(new URL('../lib/ratelimit.mjs', import.meta.url), 'utf8')
  assert.match(rl, /like: \[3, 120\]/, 'like 桶应为 3 秒/每小时 120')
})
