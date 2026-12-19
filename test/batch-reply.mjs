/**
 * test/batch-reply.mjs —— 模型驱动批处理回复引擎（矩阵 :193，lib/batch-reply.mjs）
 * node --test test/batch-reply.mjs
 * 纯逻辑 + 临时目录真读写 + 假 ask/send；最后几条读源码钉接线。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  CATS, ACTIONS, KEEP_DECISIONS, MAX_BATCH, DEFAULT_MAX_LEN,
  emptyEngine, loadEngine, saveEngine, buildPrompt, parseVerdicts, fitLength,
  plan, repliesLastHour, processBatch, reportLines,
} from '../lib/batch-reply.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')
const tmpDir = () => mkdtempSync(join(tmpdir(), 'batch-reply-'))
const now = 2_000_000_000_000

const item = (over = {}) => ({
  key: 'k1', source: 'guard', oid: '123', rpid: '555', root: '555', bvid: 'BV1test',
  title: '测试视频', at: now - 3600_000, user: { mid: 99, name: '小明' }, text: '这期讲得真好', url: 'https://b23.tv/x', ...over,
})
const verdict = (arr) => JSON.stringify(arr)

test('常量与账本：默认值；坏文件/缺文件当空；save 截到 KEEP_DECISIONS', () => {
  assert.equal(CATS.question, '问题')
  assert.equal(ACTIONS.replied, '回了')
  assert.equal(DEFAULT_MAX_LEN, 60)
  assert.ok(KEEP_DECISIONS >= 100)
  assert.ok(MAX_BATCH >= 6)
  const dir = tmpDir()
  try {
    assert.deepEqual(loadEngine(join(dir, 'none.json')).decisions, [])
    const bad = join(dir, 'bad.json'); writeFileSync(bad, '{oops')
    assert.deepEqual(loadEngine(bad).decisions, [])
    const f = join(dir, 'engine.json')
    const st = { decisions: Array.from({ length: KEEP_DECISIONS + 5 }, (_, i) => ({ id: 'd' + i, at: i })) }
    saveEngine(st, f)
    const back = loadEngine(f)
    assert.equal(back.decisions.length, KEEP_DECISIONS)
    assert.equal(back.decisions[0].id, 'd5')
    assert.equal(back.v, 1)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('emptyEngine：v=1，decisions 是空数组', () => {
  const e = emptyEngine()
  assert.equal(e.v, 1)
  assert.ok(Array.isArray(e.decisions) && e.decisions.length === 0)
})

test('buildPrompt：按视频分组、带备忘与简介、身份/主人/语音/字数替换', () => {
  const items = [
    item({ key: 'a', bvid: 'BV1aa', title: '甲视频', text: '问一句' }),
    item({ key: 'b', bvid: 'BV1bb', title: '乙视频', text: '另一条', user: { mid: 7, name: '阿乙' } }),
    item({ key: 'c', bvid: 'BV1aa', title: '甲视频', text: '同视频第二条', mine: '我之前说的' }),
  ]
  const p = buildPrompt(items, {
    cfg: { engIdentity: '小鲸', ownerName: '叶谙', engVoice: '软软的', engMaxLen: 40 },
    notes: { BV1aa: '备忘：答疑在此' },
    videos: { BV1aa: { desc: '简介文字' }, BV1bb: { title: '乙' } },
  })
  assert.ok(p.system.includes('小鲸'))
  assert.ok(p.system.includes('叶谙'))
  assert.ok(p.system.includes('软软的'))
  assert.ok(p.system.includes('40 字以内'))
  assert.equal((p.user.match(/【视频】/g) || []).length, 2)
  assert.ok(p.user.includes('甲视频'))
  assert.ok(p.user.includes('备忘：答疑在此'))
  assert.ok(p.user.includes('简介文字'))
  assert.ok(p.user.includes('阿乙'))
  assert.ok(p.user.includes('我之前说的'))
  assert.ok(p.user.includes('[1]') && p.user.includes('[3]'))
})

test('parseVerdicts：从嘈杂文本里抠 JSON；非法项丢弃/去重/超界丢弃；未知 cat → skip', () => {
  const raw = '好的：\n' + verdict([
    { k: 1, cat: 'chat', reply: '谢谢喜欢', why: '夸夸', note: '' },
    { k: 1, cat: 'question', reply: '重复', why: '重复项', note: '' },
    { k: 2, cat: 'owner', reply: '', why: '要主人看', note: '这是 bug 反馈' },
    { k: 3, cat: 'weird', reply: '瞎写', why: '分类不认识', note: '' },
    { k: 9, cat: 'chat', reply: '超界', why: '', note: '' },
    { k: 0, cat: 'chat', reply: '零', why: '', note: '' },
  ]) + '\n完。'
  const v = parseVerdicts(raw, 3)
  assert.equal(v.length, 3)
  assert.deepEqual(v.map((x) => x.k), [1, 2, 3])
  assert.equal(v[0].cat, 'chat')
  assert.equal(v[0].reply, '谢谢喜欢')
  assert.equal(v[2].cat, 'skip')
  assert.equal(v[1].note, '这是 bug 反馈')
  assert.deepEqual(parseVerdicts('没有数组', 3), [])
  assert.deepEqual(parseVerdicts('[不是json]', 3), [])
})

test('fitLength：短的原样；超长在标点处截；截不出像样一句返回空串', () => {
  assert.equal(fitLength('  hello   world ', 60), 'hello world')
  const long = '这是一句很长的话。后面还有很多很多很多很多很多很多内容内容内容内容'
  assert.equal(fitLength(long, 10), '这是一句很长的话。')
  assert.equal(fitLength('没有标点的超长句子没有标点的超长句子', 8), '')
  assert.equal(fitLength('你好！后面很长很长很长很长很长很长', 4), '你好！')
})

test('plan：question 三档；chat 概率门槛；owner 转告/跳过；未知类跳过', () => {
  assert.deepEqual(plan({}, { cat: 'question', reply: '答' }), { act: 'write' })
  assert.equal(plan({ engAnswer: 'notify' }, { cat: 'question', reply: '答' }).act, 'notify')
  assert.equal(plan({ engAnswer: 'skip' }, { cat: 'question', reply: '答' }).act, 'skip')
  assert.equal(plan({}, { cat: 'question', reply: '' }).act, 'notify')
  assert.equal(plan({}, { cat: 'chat', reply: '嗨' }, { chance: 100, rand: () => 0.5 }).act, 'write')
  assert.equal(plan({}, { cat: 'chat', reply: '嗨' }, { chance: 50, rand: () => 0.7 }).act, 'skip')
  assert.equal(plan({ engChat: 'skip' }, { cat: 'chat', reply: '嗨' }, { chance: 100 }).act, 'skip')
  assert.equal(plan({}, { cat: 'chat', reply: '' }, { chance: 100 }).act, 'skip')
  assert.equal(plan({}, { cat: 'owner', note: '看' }).act, 'notify')
  assert.equal(plan({ engOwner: 'skip' }, { cat: 'owner' }).act, 'skip')
  assert.equal(plan({}, { cat: 'skip' }).act, 'skip')
})

test('repliesLastHour：只数 replied/draft、同 oid、窗口内', () => {
  const ds = [
    { action: 'replied', oid: '1', at: now - 1000 },
    { action: 'draft', oid: '1', at: now - 10_000 },
    { action: 'skipped', oid: '1', at: now - 1000 },
    { action: 'replied', oid: '1', at: now - 3600_001 },
    { action: 'replied', oid: '2', at: now - 1000 },
  ]
  assert.equal(repliesLastHour(ds, '1', now), 2)
})

test('processBatch：不用问模型就能筛掉的（主人/自己/超龄/空）→ skipped', async () => {
  const st = emptyEngine()
  let asked = 0
  const r = await processBatch([
    item({ key: 'a', user: { mid: 1, name: '主人' } }),
    item({ key: 'b', user: { mid: 2, name: '自己' } }),
    item({ key: 'c', at: now - 49 * 3600_000 }),
    item({ key: 'd', text: '   ' }),
  ], { cfg: { ownerMid: 1, selfMid: 2 }, ask: async () => { asked++; return '[]' }, now })
  assert.equal(asked, 0)
  assert.deepEqual(r.results.map((x) => x.action), ['skipped', 'skipped', 'skipped', 'skipped'])
  assert.ok(r.results[0].why.includes('主人'))
  assert.ok(r.results[1].why.includes('自己'))
  assert.ok(r.results[2].why.includes('48'))
  assert.ok(r.results[3].why.includes('没有文字'))
})

test('processBatch：没有 ask → 全 held + error；ask 抛错 → 全 held + error', async () => {
  const r1 = await processBatch([item({ key: 'a' })], { now })
  assert.equal(r1.error, '没有可用的模型')
  assert.equal(r1.results[0].action, 'held')
  const r2 = await processBatch([item({ key: 'a' }), item({ key: 'b' })], { ask: async () => { throw new Error('网络炸了') }, now })
  assert.ok(r2.error.includes('网络炸了'))
  assert.ok(r2.results.every((x) => x.action === 'held'))
  assert.ok(r2.results[0].why.includes('模型出错'))
})

test('processBatch：一批一次模型调用；question→replied、owner→notified、闲聊概率、skip', async () => {
  const st = emptyEngine()
  let calls = 0
  const sent = []
  const items = [
    item({ key: 'q1', text: '什么时候更新？' }),
    item({ key: 'c1', text: '拍得真好' }),
    item({ key: 'o1', text: '建议加个功能' }),
    item({ key: 's1', text: '加群领福利' }),
  ]
  const ask = async (p) => {
    calls++
    assert.ok(p.user.includes('[1]'))
    return verdict([
      { k: 1, cat: 'question', reply: '下周更', why: '能答' },
      { k: 2, cat: 'chat', reply: '谢谢喜欢', why: '夸' },
      { k: 3, cat: 'owner', reply: '', why: '要主人定', note: '建议加功能' },
      { k: 4, cat: 'skip', reply: '', why: '广告' },
    ])
  }
  const r = await processBatch(items, {
    cfg: { guardChatChance: 100 },
    ask, now,
    send: async (x, text) => { sent.push([x.key, text]); return { status: 'sent', rpid: '888' } },
    st, onSave: () => {},
  })
  assert.equal(calls, 1)
  assert.deepEqual(r.results.map((x) => x.action), ['replied', 'replied', 'notified', 'skipped'])
  assert.equal(sent.length, 2)
  assert.equal(r.results[0].reply, '下周更')
  assert.equal(r.results[0].rpid, '888')
  assert.equal(sent[0][1], '下周更')
  assert.equal(sent[1][0], 'c1')
  assert.equal(sent[1][1], '谢谢喜欢')
  assert.equal(r.results[2].action, 'notified')
  assert.equal(r.results[2].note, '建议加功能')
  assert.equal(r.results[3].why, '广告')
  assert.equal(st.decisions.length, 4)
})

test('processBatch：dryRun → draft 不发送，可给草稿号；notify 档位只转告', async () => {
  const st = emptyEngine()
  const sent = []
  const drafts = []
  const mk = (o = {}) => ({ ...item(o), key: o.key || 'x', user: { mid: o.mid ?? 5, name: '网友' } })
  const r = await processBatch([mk({ key: 'a' }), mk({ key: 'b', text: '问个问题' })], {
    cfg: { guardChatChance: 100, guardMode: 'notify' },
    ask: async () => verdict([
      { k: 1, cat: 'chat', reply: '谢谢', why: '' },
      { k: 2, cat: 'question', reply: '可以的', why: '能答' },
    ]),
    dryRun: true, now, st,
    onDraft: async (x, text) => { drafts.push([x.key, text]); return 'draft-1' },
    send: async () => { sent.push(1); return { status: 'sent' } },
  })
  assert.equal(sent.length, 0)
  assert.equal(r.results[0].action, 'notified')
  assert.equal(r.results[1].action, 'notified')
  const r2 = await processBatch([mk({ key: 'z' })], {
    cfg: { guardChatChance: 100 },
    ask: async () => verdict([{ k: 1, cat: 'chat', reply: '来了', why: '' }]),
    dryRun: true, now, st,
    onDraft: async (x, text) => { drafts.push([x.key, text]); return 'draft-1' },
  })
  assert.equal(r2.results[0].action, 'draft')
  assert.equal(r2.results[0].draft, 'draft-1')
  assert.equal(drafts[0][1], '来了')
})

test('processBatch：硬规则——轮次到顶跳过；一小时回复上限 held；截不出句子跳过', async () => {
  const st = emptyEngine()
  const base = { guardChatChance: 100 }
  const r1 = await processBatch([item({ key: 'a' })], {
    cfg: base, now, st,
    ask: async () => verdict([{ k: 1, cat: 'chat', reply: '嗨', why: '' }]),
    send: async () => ({ status: 'sent' }),
    roundsIn: () => 5,
  })
  assert.equal(r1.results[0].action, 'skipped')
  assert.ok(r1.results[0].why.includes('回过'))

  st.decisions = [
    { action: 'replied', oid: '123', at: now - 1000, id: 'old1' },
    { action: 'replied', oid: '123', at: now - 2000, id: 'old2' },
    { action: 'replied', oid: '123', at: now - 3000, id: 'old3' },
  ]
  const r2 = await processBatch([item({ key: 'b' })], {
    cfg: base, now, st,
    ask: async () => verdict([{ k: 1, cat: 'chat', reply: '嗨', why: '' }]),
    send: async () => ({ status: 'sent' }),
  })
  assert.equal(r2.results[0].action, 'held')
  assert.equal(st.decisions.length, 3)

  const r3 = await processBatch([item({ key: 'c', text: '问' })], {
    cfg: { guardChatChance: 100, engMaxLen: 4 }, now, st: emptyEngine(),
    ask: async () => verdict([{ k: 1, cat: 'chat', reply: '没有标点而且很长很长很长', why: '' }]),
    send: async () => ({ status: 'sent' }),
  })
  assert.equal(r3.results[0].action, 'skipped')
  assert.ok(r3.results[0].why.includes('截不出'))
})

test('processBatch：没接 send → held；send 抛错 → held 且停；failed/hidden 之后停；draft/wait/skipped 分支', async () => {
  const ask = async () => verdict([
    { k: 1, cat: 'chat', reply: '嗨', why: '' },
    { k: 2, cat: 'chat', reply: '嗨2', why: '' },
    { k: 3, cat: 'chat', reply: '嗨3', why: '' },
  ])
  const cfg = { guardChatChance: 100 }
  const r1 = await processBatch([item({ key: 'a' })], { cfg, ask, now })
  assert.equal(r1.results[0].action, 'held')
  assert.ok(r1.results[0].why.includes('发送通道'))

  const three = [item({ key: 'a' }), item({ key: 'b' }), item({ key: 'c' })]
  const r2 = await processBatch(three, { cfg, ask, now, send: async () => { throw new Error('闸门拒了') } })
  assert.equal(r2.results.length, 1)
  assert.equal(r2.results[0].action, 'held')
  assert.ok(r2.results[0].why.includes('发送出错'))

  let n = 0
  const r3 = await processBatch(three, { cfg, ask, now, send: async () => { n++; return { status: 'failed', why: '风控' } } })
  assert.equal(n, 1)
  assert.equal(r3.results.length, 1)
  assert.equal(r3.results[0].action, 'failed')

  let m = 0
  const r4 = await processBatch(three, { cfg, ask, now, send: async () => { m++; return { status: 'hidden' } } })
  assert.equal(m, 1)
  assert.equal(r4.results[0].action, 'replied')
  assert.equal(r4.results[0].hidden, true)

  const r5 = await processBatch(three, { cfg, ask, now, send: async () => ({ status: 'draft', draft: 'D1' }) })
  assert.equal(r5.results[0].action, 'draft')
  assert.equal(r5.results[0].draft, 'D1')

  const r6 = await processBatch([item({ key: 'a' })], { cfg, ask, now, send: async () => ({ status: 'wait', why: '新鲜期' }) })
  assert.equal(r6.results[0].action, 'held')
  assert.equal(r6.results[0].why, '新鲜期')

  const r7 = await processBatch([item({ key: 'a' })], { cfg, ask, now, send: async () => ({ status: 'skipped', why: '自己人' }) })
  assert.equal(r7.results[0].action, 'skipped')
})

test('processBatch：模型没给某条判断 → skipped（模型没给判断）；ask 返回 {ok:false} → held', async () => {
  const r1 = await processBatch([item({ key: 'a' }), item({ key: 'b' })], {
    cfg: { guardChatChance: 100 }, now,
    ask: async () => verdict([{ k: 1, cat: 'chat', reply: '只在一条', why: '' }]),
    send: async () => ({ status: 'sent' }),
  })
  assert.equal(r1.results[0].action, 'replied')
  assert.equal(r1.results[1].action, 'skipped')
  assert.ok(r1.results[1].why.includes('没给判断'))

  const r2 = await processBatch([item({ key: 'a' })], {
    now,
    ask: async () => ({ ok: false, error: '余额不够' }),
  })
  assert.ok(r2.error.includes('余额不够'))
  assert.equal(r2.results[0].action, 'held')
})

test('processBatch：空列表直接返回；inbox 来源的档位/概率走 inbox 配置', async () => {
  const r0 = await processBatch([], { now })
  assert.deepEqual(r0.results, [])
  const r = await processBatch([item({ key: 'a', source: 'inbox' })], {
    cfg: { guardChatChance: 100, inboxChatChance: 0 }, now,
    ask: async () => verdict([{ k: 1, cat: 'chat', reply: '嗨', why: '' }]),
    send: async () => ({ status: 'sent' }),
  })
  assert.equal(r.results[0].action, 'skipped')
  assert.ok(r.results[0].why.includes('概率'))
})

test('reportLines：notified/draft/replied/failed/skipped 各自成行；report=none/all 过滤', () => {
  const results = [
    { action: 'notified', title: '视频甲', user: { name: '甲' }, text: '要主人看这条', note: '这事得你定', url: 'u1' },
    { action: 'draft', title: '视频乙', user: { name: '乙' }, text: '我能回', reply: '回你了', draft: 'D9' },
    { action: 'replied', title: '视频丙', user: { name: '丙' }, text: '说得好', reply: '谢谢', url: 'u2' },
    { action: 'failed', title: '视频丁', user: { name: '丁' }, text: '回不上', why: '风控' },
    { action: 'skipped', title: '视频戊', user: { name: '戊' }, text: '广告', why: '广告' },
    { action: 'held', title: '视频己', user: { name: '己' }, text: '等等', why: '太密' },
  ]
  const lines = reportLines(results, 'auto')
  assert.equal(lines.length, 4)
  assert.ok(lines[0].includes('要主人看这条') && lines[0].includes('这事得你定') && lines[0].includes('u1'))
  assert.ok(lines[1].includes('D9') && lines[1].includes('回你了'))
  assert.ok(lines[2].includes('谢谢'))
  assert.ok(lines[3].includes('风控'))
  const none = reportLines(results, 'none')
  assert.equal(none.length, 2)
  assert.ok(none[0].includes('要主人看这条'))
  const all = reportLines(results, 'all')
  assert.equal(all.length, 5)
  assert.ok(all[4].includes('没回'))
})

test('接线：index.js 导入 batch-reply.mjs、挂 GET/POST /batch-reply、默认 dryRun、走 reasons.ask 与 bili_reply', () => {
  const src = read('index.js')
  assert.ok(src.includes("from './lib/batch-reply.mjs'"))
  assert.ok(src.includes("'GET /batch-reply': route('GET', '/batch-reply'"))
  assert.ok(src.includes("'POST /batch-reply': route('POST', '/batch-reply'"))
  assert.ok(src.includes('processBatch(items, {'))
  assert.ok(src.includes('ask: (q) => reasons.ask(q)'))
  assert.ok(src.includes('const dryRun = body?.dryRun !== false'))
  assert.ok(src.includes("call('bili_reply', { bvid: x.bvid, text"))
  assert.ok(src.includes('saveDraft(DRAFT_FILE()'))
  assert.ok(src.includes('saveEngine(st2, join(paths.dir'))
  assert.ok(src.includes('reportLines(r.results'))
})
