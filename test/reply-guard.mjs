/**
 * bili_guard（守护守卫）测试：过滤纯函数 + 扫描器注入桩 + 接线断言。
 * 规则对齐参考实现 dsh-bili-pond：水评/广告丢掉，问句/够长/带提问词留下。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalize } from '../lib/config.mjs'
import {
  GUARD_JUNK, GUARD_AD, parseWhitelist, worthReplying,
  normComment, guardPass, filterGuard, seenKey, makeReplyGuard, guardPromptPart,
  guardAnswered, readGuardAnswered, appendGuardLog,
} from '../lib/reply-guard.mjs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

test('parseWhitelist：空白/逗号/顿号/分号都拆，只留正整数', () => {
  const s = parseWhitelist('123, 456，789、101112; abc 0 -5 1.5 999')
  assert.deepEqual([...s].sort((a, b) => a - b), [123, 456, 789, 999, 101112])
  assert.equal(parseWhitelist('').size, 0)
  assert.equal(parseWhitelist(null).size, 0)
})

test('worthReplying：水评/广告/太短 → false；问句/够长 → true', () => {
  for (const t of ['哈哈哈哈', '666', '顶', '第一', '打卡', '好耶', '支持支持', '沙发', '马克', 'mark', '路过', '水']) {
    assert.equal(worthReplying(t), false, `水评应丢: ${t}`)
  }
  assert.equal(worthReplying('加群领福利'), false)
  assert.equal(worthReplying('私信我拿资源'), false)
  assert.equal(worthReplying('看链接 https://x.y/z'), false)
  assert.equal(worthReplying('真的吗？'), true)
  assert.equal(worthReplying('这期讲得真不错，学到了'), true)
  assert.equal(worthReplying('怎么弄'), true) // 带提问词
  assert.equal(worthReplying(''), false)
  assert.equal(worthReplying('😀😀😀'), false)
  assert.equal(worthReplying(null), false)
  assert.equal(worthReplying(123), false)
})

test('normComment：从 reply/main 的原始对象归一', () => {
  const c = normComment({ rpid: 99, root: 0, member: { mid: 7, uname: '阿七' }, content: { message: '这个怎么做？' }, ctime: 1700000000, oid: 123 })
  assert.deepEqual(c, { kind: 'comment', id: 99, rpid: 99, root: 0, mid: 7, nickname: '阿七', content: '这个怎么做？', bvid: '', aid: 123, title: '', at: 1700000000 })
  const c2 = normComment(c, { bvid: 'BV1xx', aid: 5, title: 't' })
  assert.equal(c2.bvid, 'BV1xx'); assert.equal(c2.aid, 5); assert.equal(c2.title, 't')
})

test('guardPass：自己/主人/看过/不在白名单 各有 why', () => {
  const good = { kind: 'comment', mid: 7, content: '这个原理能再讲讲吗？' }
  assert.equal(guardPass(good, {}).pass, true)
  assert.equal(guardPass({ ...good, mid: 1 }, { selfUid: 1 }).why, 'self')
  assert.equal(guardPass({ ...good, mid: 2 }, { ownerUid: 2 }).why, 'owner')
  const seen = new Set([seenKey(good)])
  assert.equal(guardPass(good, { seen }).why, 'seen')
  assert.equal(guardPass(good, { whitelist: new Set([5]) }).why, 'not-wl')
  assert.equal(guardPass(good, { whitelist: new Set([7]) }).pass, true)
  assert.equal(guardPass({ kind: 'comment', mid: 7, content: '哈哈哈哈' }, {}).why, 'junk')
  assert.equal(guardPass({ kind: 'comment', mid: 7, content: '加群领福利' }, {}).why, 'ad')
})

test('filterGuard：按 limit 截断 + 逐条记原因', () => {
  const items = [
    { kind: 'comment', rpid: 1, mid: 7, content: '这个原理能再讲讲吗？' },
    { kind: 'comment', rpid: 2, mid: 8, content: '哈哈哈哈' },
    { kind: 'comment', rpid: 3, mid: 9, content: '请问字幕是用什么做的？' },
    { kind: 'comment', rpid: 4, mid: 1, content: '这个原理能再讲讲吗？' },
  ]
  const { picked, byReason } = filterGuard(items, { selfUid: 1, limit: 1 })
  assert.equal(picked.length, 1)
  assert.equal(picked[0].rpid, 1)
  assert.equal(byReason.junk, 1)
})

test('makeReplyGuard：无凭证直接拒绝', async () => {
  const g = makeReplyGuard({ msgfeed: { atme: async () => ({ ok: true, items: [] }) }, reader: null, getCred: () => null })
  const r = await g.scan({})
  assert.equal(r.ok, false)
  assert.match(r.why, /登录/)
})

test('makeReplyGuard：扫 @ + 评论 两路，过滤后只留值得回的', async () => {
  const cred = { dedeuserid: '1' }
  const atme = async () => ({ ok: true, items: [
    { kind: 'at', id: 11, rpid: 5, root: 5, mid: 7, nickname: '阿七', content: '这个原理能再讲讲吗？', bvid: 'BV1aa', aid: 1, title: 't', at: 170 },
    { kind: 'at', id: 12, rpid: 6, root: 6, mid: 8, nickname: '阿八', content: '哈哈哈哈', bvid: 'BV1aa', aid: 1, title: 't', at: 171 },
  ] })
  const reader = { userVideos: async () => ({ ok: true, data: { vlist: [{ bvid: 'BV1aa', title: '标题A' }] } }) }
  const comments = async () => ({ ok: true, data: { aid: 1, comments: [
    { rpid: 21, root: 0, member: { mid: 9, uname: '小九' }, content: { message: '请问字幕是用什么做的？' }, ctime: 172 },
    { rpid: 22, root: 0, member: { mid: 1, uname: '我' }, content: { message: '这个原理能再讲讲吗？' }, ctime: 173 },
  ] } })
  const g = makeReplyGuard({ msgfeed: { atme }, reader, getCred: () => cred, comments })
  const r = await g.scan({ scope: 3, limit: 10 })
  assert.equal(r.ok, true)
  assert.equal(r.scanned.ats, 2)
  assert.equal(r.scanned.comments, 2)
  assert.equal(r.scanned.videos, 1)
  assert.deepEqual(r.picked.map((p) => p.kind), ['at', 'comment'])
  assert.equal(r.picked[0].mid, 7)
  assert.equal(r.picked[1].mid, 9)
  assert.equal(r.skipped.byReason.junk, 1)
  assert.equal(r.skipped.byReason.self, 1)
})

test('makeReplyGuard：给 bvid 就只扫那一条，不取投稿列表', async () => {
  let called = 0
  const g = makeReplyGuard({
    msgfeed: { atme: async () => ({ ok: true, items: [] }) },
    reader: { userVideos: async () => { called++; return { ok: true, data: { vlist: [] } } } },
    getCred: () => ({ dedeuserid: '1' }),
    comments: async (bv) => ({ ok: true, data: { aid: 9, comments: [{ rpid: 1, root: 0, member: { mid: 3, uname: 'a' }, content: { message: '这个怎么做？' }, ctime: 1 }] } }),
  })
  const r = await g.scan({ bvid: 'BV1zz', limit: 5 })
  assert.equal(r.ok, true)
  assert.equal(called, 0)
  assert.equal(r.scanned.videos, 1)
  assert.equal(r.scanned.comments, 1)
  assert.equal(r.picked.length, 1)
})

test('makeReplyGuard：whitelist 只留白名单里的 mid', async () => {
  const g = makeReplyGuard({
    msgfeed: { atme: async () => ({ ok: true, items: [
      { kind: 'at', id: 1, mid: 7, content: '这个原理能再讲讲吗？', at: 1 },
      { kind: 'at', id: 2, mid: 8, content: '这个原理能再讲讲吗？', at: 2 },
    ] }) },
    reader: null,
    getCred: () => ({ dedeuserid: '1' }),
    comments: async () => ({ ok: true, data: { aid: 0, comments: [] } }),
  })
  const r = await g.scan({ whitelist: '7', limit: 5 })
  assert.equal(r.picked.length, 1)
  assert.equal(r.picked[0].mid, 7)
  assert.equal(r.skipped.byReason['not-wl'], 1)
})

test('makeReplyGuard：同一条回复同时出现在 @ 与评论区，按 rpid 只留一条', async () => {
  const msg = '这个原理能再讲讲吗？'
  const g = makeReplyGuard({
    msgfeed: { atme: async () => ({ ok: true, items: [{ kind: 'at', id: 100, rpid: 55, mid: 7, content: msg, at: 1 }] }) },
    reader: null,
    getCred: () => ({ dedeuserid: '1' }),
    comments: async () => ({ ok: true, data: { aid: 9, comments: [{ rpid: 55, root: 0, member: { mid: 7, uname: 'a' }, content: { message: msg }, ctime: 1 }] } }),
  })
  const r = await g.scan({ bvid: 'BV1zz', limit: 5 })
  assert.equal(r.ok, true)
  assert.equal(r.picked.length, 1)
  assert.equal(r.skipped.byReason.seen, 1)
})

test('接线：index.js 注册 bili_guard / OP_HTTP / groups / probe / smoke', () => {
  const idx = read('index.js')
  assert.ok(/name:\s*'bili_guard'/.test(idx), 'bili_guard 工具没注册')
  const wl = idx.slice(idx.indexOf('const OP_HTTP'), idx.indexOf('const OP_HTTP') + 4000)
  assert.ok(wl.includes("'bili_guard'"), 'OP_HTTP 白名单漏了 bili_guard')
  assert.ok(idx.includes("from './lib/reply-guard.mjs'"), 'index.js 没 import reply-guard')
  assert.ok(read('box/groups.mjs').includes('guard:'), 'box/groups.mjs OP_INFO 缺 guard')
  const probe = read('scripts/tool-probe.mjs')
  assert.ok(/\{\s*op:\s*'guard'/.test(probe), 'tool-probe SPEC 缺 guard')
  assert.ok(probe.includes('87 格'), 'tool-probe 头部计数没改 87')
  assert.ok(/ops\.length !== 87/.test(read('test/smoke.mjs')), 'smoke 计数没改 87')
})

test('guardPromptPart：空/非数组回空串；有候选时带 rpid 与回复规矩', () => {
  assert.equal(guardPromptPart([]), '')
  assert.equal(guardPromptPart(null), '')
  const p = guardPromptPart([{ kind: 'comment', rpid: 42, root: 7, mid: 9, nickname: '小鱼', content: '这个怎么做的？', bvid: 'BV1ab' }])
  assert.ok(p.includes('rpid=42'))
  assert.ok(p.includes('root=7'))
  assert.ok(p.includes('bvid=BV1ab'))
  assert.ok(p.includes('1-3 句'))
  assert.ok(p.includes('≤120 字'))
  const long = guardPromptPart([{ kind: 'comment', rpid: 1, content: '字'.repeat(200) }])
  assert.ok(!long.includes('字'.repeat(81)), '正文没截断到 80')
  assert.equal(guardPromptPart([{ rpid: 1, content: 'x' }, { rpid: 2, content: 'y' }], { max: 1 }).split('rpid=').length - 1, 1)
})

test('接线：bili_guard 返回里带 promptPart', () => {
  const idx = read('index.js')
  assert.ok(idx.includes('guardPromptPart(r.picked)'), 'bili_guard 没把 promptPart 拼进返回')
  assert.ok(/import\s*\{[^}]*guardPromptPart[^}]*\}\s*from\s*'\.\/lib\/reply-guard\.mjs'/.test(idx), 'index.js 没导入 guardPromptPart')
})

test('guardWhitelist 配置：落盘 + normalize 修剪 + 产品接线（工具参数缺省走配置）', () => {
  const cfgSrc = read('lib/config.mjs')
  assert.ok(cfgSrc.includes('guardWhitelist'), 'config 缺 guardWhitelist')
  const cfg = normalize({ guardWhitelist: '  123, 456  ' })
  assert.equal(cfg.guardWhitelist, '123, 456')
  assert.equal(normalize({}).guardWhitelist, '')
  const idx = read('index.js')
  assert.ok(idx.includes("String(cfg.guardWhitelist || '')"), 'bili_guard 没接 cfg.guardWhitelist')
  const cli = read('client.js')
  assert.ok(cli.includes('path: ["guardWhitelist"]'), '设置页缺 guardWhitelist 字段')
})

test('guardAnswered：只认 reply 且 ok===true 的 rpid（失败/草稿/其它类型不算），today 按本地日归属', () => {
  const now = new Date(2026, 11, 17, 12, 0, 0).getTime()
  const yesterday = new Date(2026, 11, 16, 12, 0, 0).getTime()
  const r = guardAnswered([
    { type: 'reply', ok: true, rpid: '11', ts: now },
    { type: 'reply', ok: true, rpid: '22', ts: yesterday },
    { type: 'reply', ok: false, rpid: '33', ts: now },
    { type: 'draft', ok: true, rpid: '44', ts: now },
    { type: 'reply', ok: true, rpid: '', ts: now },
    { type: 'reply', ok: true, rpid: '55', ts: now },
  ], now)
  assert.deepEqual([...r.all].sort(), ['11', '22', '55'])
  assert.deepEqual([...r.today].sort(), ['11', '55'])
  assert.equal(guardAnswered(null, now).all.size, 0)
})

test('guardAnswered：落盘读写往返（坏行跳过），scan 会滤掉已真回过的 rpid', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bili-guard-'))
  try {
    const file = join(dir, 'guard-log.jsonl')
    assert.deepEqual([...readGuardAnswered(file).all], [])
    assert.equal(appendGuardLog(file, { type: 'reply', ok: true, rpid: 55 }), true)
    appendGuardLog(file, { type: 'reply', ok: false, rpid: 66 })
    const got = readGuardAnswered(file, { now: Date.now() })
    assert.deepEqual([...got.all], ['55'])
    assert.deepEqual([...got.today], ['55'])

    const msg = '这个原理能再讲讲吗？'
    const g = makeReplyGuard({
      msgfeed: { atme: async () => ({ ok: true, items: [] }) },
      reader: null,
      getCred: () => ({ dedeuserid: '1' }),
      comments: async () => ({ ok: true, data: { aid: 9, comments: [
        { rpid: 55, root: 0, member: { mid: 7, uname: 'a' }, content: { message: msg }, ctime: 1 },
        { rpid: 77, root: 0, member: { mid: 8, uname: 'b' }, content: { message: msg }, ctime: 2 },
      ] } }),
      getAnswered: () => ({ all: new Set(['55']), today: new Set(['55']) }),
    })
    const r = await g.scan({ bvid: 'BV1zz', limit: 5 })
    assert.equal(r.ok, true)
    assert.deepEqual(r.picked.map((x) => String(x.rpid)), ['77'])
    assert.equal(r.skipped.byReason.answered, 1)
    assert.equal(r.answered.total, 1)
    assert.equal(r.answered.today, 1)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('接线：bili_guard 走 guard-log.jsonl，bili_reply 成功只记 reply/ok:true', () => {
  const idx = read('index.js')
  assert.ok(idx.includes("readGuardAnswered(join(paths.dir, 'guard-log.jsonl'))"), 'replyGuard 没接 guard-log 读取')
  assert.ok(idx.includes("appendGuardLog(join(paths.dir, 'guard-log.jsonl'), { type: 'reply', ok: true, rpid: asId(args.rpid)"), 'bili_reply 成功没落守护账本')
  assert.ok(idx.includes('getAnswered:'), 'makeReplyGuard 调用没传 getAnswered')
})
