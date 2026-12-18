/**
 * test/reply-back.mjs —— 回复监听（矩阵 §5.2 :344–:346，lib/reply-back.mjs）
 * node --test test/reply-back.mjs
 * 纯函数 + 注入扫描器；最后两条读源码钉接线（bili_guard back 分支）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  buildRoots, pickSlice, subsInfo, directedAtMe, filterReplies, scanReplyBack,
  repliedFromLedger, loadBackState, saveBackState, emptyBackState,
} from '../lib/reply-back.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const NOW = 1_800_000_000_000
const HOUR = 3600_000

test('buildRoots：只捡 ok===true 的 comment/reply，72h 窗口外丢，同楼去重', () => {
  const rows = [
    { ok: true, type: 'reply', bvid: 'BV1', rpid: '101', ts: NOW - HOUR },
    { ok: true, kind: 'comment', bvid: 'BV1', rpid: '102', ts: NOW - 2 * HOUR },
    { ok: true, type: 'reply', bvid: 'BV2', rpid: '201', root: '200', ts: NOW - HOUR },
    { ok: true, type: 'reply', bvid: 'BV2', rpid: '202', root: '200', ts: NOW - 3 * HOUR }, // 同楼
    { ok: false, type: 'reply', bvid: 'BV3', rpid: '301', ts: NOW - HOUR },
    { ok: true, type: 'reply', bvid: 'BV4', rpid: '401', ts: NOW - 100 * HOUR },
    { ok: true, type: 'del', bvid: 'BV5', rpid: '501', ts: NOW - HOUR },
  ]
  const r = buildRoots(rows, { now: NOW })
  assert.equal(r.length, 3)
  assert.equal(r[0].bvid, 'BV1') // 最近的在前
  assert.equal(r[1].root, '200')
  assert.equal(r[1].myRpid, '201') // 同楼留先见的那条
  assert.deepEqual(r.map((x) => x.root).sort(), ['101', '102', '200'])
})

test('buildRoots：at 是 ISO 也认；空/非数组 = 空', () => {
  const rows = [{ ok: true, kind: 'reply', bvid: 'BV1', rpid: '1', at: new Date(NOW - HOUR).toISOString() }]
  assert.equal(buildRoots(rows, { now: NOW }).length, 1)
  assert.deepEqual(buildRoots(null), [])
  assert.deepEqual(buildRoots([], { now: NOW }), [])
})

test('pickSlice：环形轮转，尾到头；不足 perTick 全拿；空 = 空且 cursor 0', () => {
  const roots = Array.from({ length: 5 }, (_, i) => ({ bvid: 'BV' + i }))
  const a = pickSlice(roots, 0, 2)
  assert.deepEqual(a.slice.map((x) => x.bvid), ['BV0', 'BV1'])
  assert.equal(a.cursor, 2)
  const b = pickSlice(roots, 4, 2)
  assert.deepEqual(b.slice.map((x) => x.bvid), ['BV4', 'BV0'])
  assert.equal(b.cursor, 1)
  assert.equal(pickSlice(roots, 0, 10).slice.length, 5)
  assert.equal(pickSlice([], 3, 2).total, 0)
})

test('subsInfo：myRpids 含根；myLastAt 取我发言最大 ctime；mineCount 只数我', () => {
  const items = [
    { rpid: '1', mid: 7, content: 'mine 1', ctime: 10 },
    { rpid: '2', mid: 99, parent: '1', content: '回我', ctime: 20 },
    { rpid: '3', mid: 7, content: 'mine 2', ctime: 30 },
  ]
  const info = subsInfo(items, '7', '1')
  assert.ok(info.myRpids.has('1') && info.myRpids.has('3'))
  assert.equal(info.myLastAt, 30)
  assert.equal(info.mineCount, 2)
})

test('directedAtMe：parent 指向我 = true；@昵称 = true；别人互聊 = false', () => {
  const myRpids = new Set(['1', '9'])
  assert.equal(directedAtMe({ parent: '9', content: '嗯' }, { myRpids, myName: '大肥鱼' }), true)
  assert.equal(directedAtMe({ parent: '0', content: '@大肥鱼 你说呢' }, { myRpids, myName: '大肥鱼' }), true)
  assert.equal(directedAtMe({ parent: '55', content: '你们聊' }, { myRpids, myName: '大肥鱼' }), false)
})

test('filterReplies：只剩直接回我、够长、没回过、在我最后发言之后的', () => {
  const items = [
    { rpid: '1', mid: '7', content: '我的评论', ctime: 100 },
    { rpid: '2', mid: '9', parent: '1', content: '问一下这个怎么弄的', ctime: 120 }, // 留
    { rpid: '3', mid: '8', parent: '2', content: '别人互相聊', ctime: 130 }, // 非回我，丢
    { rpid: '4', mid: '9', parent: '1', content: '已回过的那条', ctime: 121 }, // replied 丢
    { rpid: '5', mid: '9', parent: '1', content: '好', ctime: 122 }, // 太短丢
    { rpid: '6', mid: '9', parent: '1', content: '旧账在我发言之前', ctime: 90 }, // 旧账丢
  ]
  const { cands, already } = filterReplies(items, { myMid: '7', myName: '', myRpid: '1', replied: new Set(['4']), minLen: 2, myLastAt: 100 })
  assert.deepEqual(cands.map((c) => c.rpid), ['2'])
  assert.equal(already, 1)
})

test('filterReplies：@昵称也认；myLastAt 缺省用楼里我最后发言时间', () => {
  const items = [
    { rpid: '1', mid: '7', content: '先说一句', ctime: 100 },
    { rpid: '2', mid: '9', parent: '0', content: '@大肥鱼 你好', ctime: 120 },
    { rpid: '3', mid: '9', parent: '0', content: '@大肥鱼 旧账', ctime: 50 },
  ]
  const { cands } = filterReplies(items, { myMid: '7', myName: '大肥鱼', myRpid: '1', replied: new Set(), minLen: 2 })
  assert.deepEqual(cands.map((c) => c.rpid), ['2'])
})

test('scanReplyBack：轮转查楼、只出候选、错误不拖垮、游标推进', async () => {
  const ledger = Array.from({ length: 4 }, (_, i) => ({ ok: true, type: 'reply', bvid: 'BV' + i, rpid: String(100 + i), ts: NOW - (i + 1) * HOUR }))
  const seen = []
  const thread = async (bvid, root) => {
    seen.push(bvid + '#' + root)
    if (bvid === 'BV1') return { ok: false, why: '楼没了' }
    const rootR = String(root)
    return {
      ok: true,
      replies: [
        { rpid: 'r-' + bvid, mid: '7', content: '我说的', ctime: 100 },
        { rpid: 'new-' + bvid, mid: '9', parent: rootR, content: '问个问题呀', ctime: 200 },
      ],
    }
  }
  const state = { cursor: 0, lastAt: 0 }
  const r = await scanReplyBack({ readLedger: () => ledger, thread, myMid: '7', myName: '', replied: new Set(), state, now: NOW, perTick: 3 })
  assert.equal(r.ok, true)
  assert.equal(r.checked, 3)
  assert.equal(r.total, 4)
  assert.equal(state.cursor, 3)
  assert.equal(r.picked.length, 2) // BV1 错、其余 2 个各 1 条
  assert.deepEqual(r.picked.map((c) => c.bvid).sort(), ['BV0', 'BV2'])
  assert.equal(r.errors.length, 1)
  assert.equal(r.errors[0].bvid, 'BV1')
  // 下一轮从 cursor 3 接着查剩下 1 楼 + 绕回 2 楼
  const r2 = await scanReplyBack({ readLedger: () => ledger, thread, myMid: '7', replied: new Set(), state, now: NOW, perTick: 3 })
  assert.equal(r2.checked, 3)
  assert.equal(state.cursor, 2)
  assert.ok(seen.includes('BV3#103') && seen.includes('BV0#100') && seen.includes('BV1#101'))
})

test('scanReplyBack：perThreadMax 到了就跳过；replied 里的不再出', async () => {
  const ledger = [{ ok: true, type: 'reply', bvid: 'BV1', rpid: '100', ts: NOW }]
  const thread = async () => ({
    ok: true,
    replies: [
      { rpid: 'a1', mid: '7', content: '我的', ctime: 1 },
      { rpid: 'a2', mid: '7', content: '我的2', ctime: 2 },
      { rpid: 'b1', mid: '9', parent: 'a1', content: '问一个事', ctime: 3 },
    ],
  })
  const r = await scanReplyBack({ readLedger: () => ledger, thread, myMid: '7', replied: new Set(), state: {}, now: NOW, perThreadMax: 2 })
  assert.equal(r.picked.length, 0)
  assert.equal(r.skipped, 1)
  const r2 = await scanReplyBack({ readLedger: () => ledger, thread, myMid: '7', replied: new Set(['b1']), state: {}, now: NOW, perThreadMax: 0 })
  assert.equal(r2.picked.length, 0)
})

test('repliedFromLedger：只收 ok===true 的 reply/replyback/comment rpid', () => {
  const s = repliedFromLedger([
    { ok: true, type: 'reply', rpid: '1' },
    { ok: false, type: 'reply', rpid: '2' },
    { ok: true, kind: 'comment', rpid: '3' },
    { ok: true, kind: 'del', rpid: '4' },
    { ok: true, type: 'reply', rpid: '0' },
  ])
  assert.deepEqual([...s].sort(), ['1', '3'])
})

test('state 读写：原子落盘、坏文件=空、roundtrip', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rback-'))
  try {
    const f = join(dir, 'back-state.json')
    assert.deepEqual(loadBackState(f), emptyBackState())
    assert.equal(saveBackState(f, { cursor: 7, lastAt: 123 }), true)
    assert.deepEqual(loadBackState(f), { cursor: 7, lastAt: 123 })
    assert.equal(saveBackState('', {}), false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('接线：bili_guard 有 back 参数并走 scanReplyBack + debrief.thread + 游标落盘', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.ok(src.includes("back: { type: 'boolean'"))
  assert.ok(src.includes("if (args.back === true) {"))
  assert.ok(src.includes('scanReplyBack('))
  assert.ok(src.includes("join(paths.dir, 'back-state.json')"))
  assert.ok(src.includes('loadBackState(stFile)') && src.includes('saveBackState(stFile, st)'))
  assert.ok(src.includes('debrief.thread(bvid, cred, { rpid: root, ps: 20 })'))
  assert.ok(src.includes("replied: repliedFromLedger(rows)"))
  assert.ok(src.includes("import { scanReplyBack, loadBackState, saveBackState, repliedFromLedger } from './lib/reply-back.mjs'"))
})

test('lib 不发送、不写评论：无 bili_reply/mcp.call 等写调用', () => {
  const src = readFileSync(join(ROOT, 'lib', 'reply-back.mjs'), 'utf8')
  assert.ok(!/call\(\s*['"]bili_reply/.test(src))
  assert.ok(!src.includes('mcp.call'))
  assert.ok(!src.includes('appendFileSync'))
})
