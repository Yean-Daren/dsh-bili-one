// runVerify 回读核验：命中（rpid/text）/重试后命中/全未命中/lookup 抛错/MCP 挂走直连/缺参。
import test from 'node:test'
import assert from 'node:assert/strict'
import { makeVerify } from '../lib/verify.mjs'

const SLEEP = 1 // 测试里把间隔压到 1ms

test('verify: rpid 命中 → ok+found+via=rpid', async () => {
  const list = [{ rpid: 111, content: { message: '第一条' } }, { rpid: 222, content: { message: '第二条' } }]
  const v = makeVerify({ call: async () => ({ data: { replies: list } }), sleepMs: SLEEP })
  const r = await v.runVerify({ bvid: 'BV1x', text: '第二条', rpid: 222 })
  assert.equal(r.ok, true); assert.equal(r.found, true); assert.equal(r.via, 'rpid'); assert.equal(r.rpid, '222'); assert.equal(r.tries, 1)
})

test('verify: 无 rpid 按 text 前 20 字命中', async () => {
  const list = [{ rpid: 5, content: { message: '这是一条很长很长的测试评论正文，用来验证前二十个字符的匹配逻辑是否正确工作' } }]
  const v = makeVerify({ call: async () => ({ data: { replies: list } }), sleepMs: SLEEP })
  const r = await v.runVerify({ bvid: 'BV1x', text: '这是一条很长很长的测试评论正文' })
  assert.equal(r.ok, true); assert.equal(r.found, true); assert.equal(r.matched.includes('很长很长的测试'), true)
})

test('verify: 首轮未命中重试后命中 → tries=2', async () => {
  let n = 0
  const list = [{ rpid: 9, content: { message: '晚到的评论' } }]
  const v = makeVerify({
    call: async () => { n++; return n >= 2 ? { data: { replies: list } } : { data: { replies: [] } } },
    sleepMs: SLEEP,
  })
  const r = await v.runVerify({ bvid: 'BV1x', text: '晚到的评论', rpid: 9 })
  assert.equal(r.ok, true); assert.equal(r.tries, 2); assert.equal(n, 2)
})

test('verify: 全程未命中 → ok:false + why 带轮次', async () => {
  const v = makeVerify({ call: async () => ({ data: { replies: [{ rpid: 1, content: { message: '别人的' } }] } }), sleepMs: SLEEP, tries: 2 })
  const r = await v.runVerify({ bvid: 'BV1x', text: '我发的但没落库' })
  assert.equal(r.ok, false); assert.equal(r.found, false); assert.equal(r.tries, 2); assert.equal(r.why.includes('未见命中'), true)
})

test('verify: MCP 挂 → 走直连 commentsDirect 兜底', async () => {
  const v = makeVerify({
    call: async () => { throw new Error('mcp down') },
    reader: { video: async () => ({ ok: true, data: { aid: 42 } }) },
    sleepMs: SLEEP,
    // commentsDirect 是模块内 import，这里靠 mock 不进来 —— 直连路在集成层验；单测里验证「MCP 抛错后仍能继续尝试」即可。
  })
  const r = await v.runVerify({ bvid: 'BV1x', text: 'x' })
  // 两条路都拿不到 → found:false，但不抛错
  assert.equal(r.ok, false); assert.equal(typeof r.why, 'string')
})

test('verify: lookup 抛错不炸 → ok:false', async () => {
  const v = makeVerify({ call: async () => { throw new Error('boom') }, reader: { video: async () => { throw new Error('net') } }, sleepMs: SLEEP, tries: 1 })
  const r = await v.runVerify({ bvid: 'BV1x', text: 'abc' })
  assert.equal(r.ok, false); assert.equal(r.found, false)
})

test('verify: 缺参直接拒', async () => {
  const v = makeVerify({ call: async () => ({}), sleepMs: SLEEP })
  const r1 = await v.runVerify({ bvid: '', text: 'x' })
  const r2 = await v.runVerify({ bvid: 'BV1x', text: '' })
  assert.equal(r1.ok, false); assert.equal(r1.why.includes('缺'), true)
  assert.equal(r2.ok, false)
})
