/**
 * 投稿轮询守卫（矩阵 :195，lib/poll-guard.mjs + reply-guard watermark）测试
 * 覆盖：水位（首次 baseline / 只吐新 / max 推进）、pending（去重 / 上限 60 / answered 清掉）、
 *       状态持久化、安静 hold、扫描器接线、index.js 接线断言。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import {
  PENDING_MAX, emptyPollState, loadPollState, savePollState,
  advanceCursor, pendingKey, addPending, prunePending,
} from '../lib/poll-guard.mjs'
import { makeReplyGuard } from '../lib/reply-guard.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

test('emptyPollState：cursors/pending/lastPoll 形状', () => {
  assert.deepEqual(emptyPollState(), { cursors: {}, pending: [], lastPoll: 0 })
})

test('loadPollState：文件不在 / 坏 JSON → 空状态，不抛', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pg-'))
  try {
    assert.deepEqual(loadPollState(join(dir, 'nope.json')), emptyPollState())
    const bad = join(dir, 'bad.json')
    savePollState(bad, { cursors: {}, pending: [], lastPoll: 0 })
    assert.deepEqual(loadPollState(bad).cursors, {})
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('savePollState / loadPollState 往返 + 非法水位被过滤', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pg-'))
  try {
    const f = join(dir, 'sub', 'guard-poll.json')
    const st = { cursors: { '101': 1700000100, '102': 1700000200 }, pending: [{ rpid: 1, at: 1700000200 }], lastPoll: 12345 }
    assert.equal(savePollState(f, st), true)
    const back = loadPollState(f)
    assert.deepEqual(back.cursors, st.cursors)
    assert.equal(back.pending.length, 1)
    assert.equal(back.lastPoll, 12345)
    // 非法水位（0 / 负数 / 非数字）读时被滤掉
    savePollState(f, { cursors: { a: 0, b: -1, c: 'x', d: 5 }, pending: [], lastPoll: 0 })
    assert.deepEqual(loadPollState(f).cursors, { d: 5 })
    assert.equal(savePollState('', st), false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('advanceCursor：第一次只记位置（baseline）不吐旧评论', () => {
  const cursors = {}
  const items = [{ rpid: 1, at: 100 }, { rpid: 2, at: 105 }, { rpid: 3, at: 103 }]
  const r = advanceCursor(cursors, 9001, items, 5000)
  assert.equal(r.baseline, true)
  assert.equal(r.fresh.length, 0)
  assert.equal(cursors['9001'], 105)
})

test('advanceCursor：第一次空页 → 水位落 nowSec（不卡 0）', () => {
  const cursors = {}
  const r = advanceCursor(cursors, 9002, [], 1700000500)
  assert.equal(r.baseline, true)
  assert.equal(cursors['9002'], 1700000500)
})

test('advanceCursor：之后只吐 at > 水位的新评论，水位推进到 max', () => {
  const cursors = { '9001': 105 }
  const items = [
    { rpid: 1, at: 100 }, // 旧
    { rpid: 2, at: 105 }, // 等于水位：不算新（at <= cursor 跳过）
    { rpid: 4, at: 106 }, // 新
    { rpid: 5, at: 120 }, // 新
  ]
  const r = advanceCursor(cursors, 9001, items, 5000)
  assert.equal(r.baseline, false)
  assert.deepEqual(r.fresh.map((x) => x.rpid), [4, 5])
  assert.equal(cursors['9001'], 120)
  // 再来一页全是旧的 → fresh 空，水位不动
  const r2 = advanceCursor(cursors, 9001, [{ rpid: 6, at: 118 }], 6000)
  assert.equal(r2.fresh.length, 0)
  assert.equal(cursors['9001'], 120)
})

test('pendingKey：rpid 优先，其次 id；空/0 → 空串', () => {
  assert.equal(pendingKey({ rpid: 42 }), 'c:42')
  assert.equal(pendingKey({ id: 7 }), 'c:7')
  assert.equal(pendingKey({ rpid: 0, id: 7 }), 'c:7')
  assert.equal(pendingKey({}), '')
  assert.equal(pendingKey(null), '')
})

test('addPending：按 rpid 去重，不改入参', () => {
  const pend = [{ rpid: 1, at: 1 }]
  const r = addPending(pend, [{ rpid: 1, at: 1 }, { rpid: 2, at: 2 }, { rpid: 3, at: 3 }])
  assert.equal(r.added, 2)
  assert.deepEqual(r.pending.map((x) => x.rpid), [1, 2, 3])
  assert.equal(pend.length, 1)
})

test('addPending：上限 60，挤掉最老的', () => {
  assert.equal(PENDING_MAX, 60)
  const many = Array.from({ length: 70 }, (_, i) => ({ rpid: 1000 + i, at: 1000 + i }))
  const r = addPending([], many)
  assert.equal(r.pending.length, 60)
  assert.equal(r.pending[0].rpid, 1010)
  assert.equal(r.pending[59].rpid, 1069)
  assert.equal(r.dropped, 10)
})

test('prunePending：真回过的（answered）清掉，其它留着', () => {
  const pend = [{ rpid: 1 }, { rpid: 2 }, { rpid: 3 }]
  const r = prunePending(pend, new Set(['2']))
  assert.deepEqual(r.pending.map((x) => x.rpid), [1, 3])
  assert.equal(r.removed, 1)
  assert.equal(prunePending(pend, new Set()).pending.length, 3)
})

// ── 扫描器接线 ──────────────────────────────────────────────────────────────

function mkGuard({ stateFile, comments, getAnswered = null, now = () => 1700000000000 }) {
  const cred = { dedeuserid: '1' }
  const reader = { userVideos: async () => ({ ok: true, data: { vlist: [{ bvid: 'BV1aa', title: 'T' }] } }) }
  return makeReplyGuard({
    msgfeed: { atme: async () => ({ ok: true, items: [] }) },
    reader,
    getCred: () => cred,
    comments,
    getAnswered,
    stateFile,
    now,
  })
}

test('scan(watermark)：第一次 baseline 不吐旧评论；新评论第二次才吐', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pg-'))
  try {
    const stateFile = join(dir, 'guard-poll.json')
    let page = [{ rpid: 1, root: 0, member: { mid: 9, uname: 'a' }, content: { message: '这个原理能再讲讲吗？' }, ctime: 1700000100 }]
    const g = mkGuard({ stateFile, comments: async () => ({ ok: true, data: { aid: 500, comments: page } }) })

    const r1 = await g.scan({ scope: 3, limit: 10, watermark: true })
    assert.equal(r1.ok, true)
    assert.equal(r1.picked.length, 0)
    assert.equal(r1.watermark.baselines, 1)
    assert.equal(r1.watermark.fresh, 0)
    assert.equal(loadPollState(stateFile).cursors['500'], 1700000100)

    // 同一页再来一次：水位之后没有新评论 → 不重报
    const r2 = await g.scan({ scope: 3, limit: 10, watermark: true })
    assert.equal(r2.picked.length, 0)

    // 来了一条新的 → 只吐新的那条
    page = [...page, { rpid: 2, root: 0, member: { mid: 8, uname: 'b' }, content: { message: '请问这个字幕是用什么做的？' }, ctime: 1700000300 }]
    const r3 = await g.scan({ scope: 3, limit: 10, watermark: true })
    assert.equal(r3.picked.length, 1)
    assert.equal(r3.picked[0].rpid, 2)
    assert.equal(loadPollState(stateFile).cursors['500'], 1700000300)
    assert.equal(r3.watermark.pending, 1)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('scan(watermark)：answered 的从 pending 清掉；quiet hold 不吐候选但保留 pending', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pg-'))
  try {
    const stateFile = join(dir, 'guard-poll.json')
    savePollState(stateFile, { cursors: { '500': 1700000000 }, pending: [], lastPoll: 0 })
    const page = [{ rpid: 77, root: 0, member: { mid: 9, uname: 'a' }, content: { message: '这个原理能再讲讲吗？' }, ctime: 1700000500 }]
    let ans = new Set()
    const g = mkGuard({ stateFile, comments: async () => ({ ok: true, data: { aid: 500, comments: page } }), getAnswered: () => ({ all: ans, today: new Set() }) })

    // 安静时段：新评论进 pending，但不吐 picked
    const h = await g.scan({ scope: 3, limit: 10, watermark: true, quiet: true })
    assert.equal(h.hold, true)
    assert.equal(h.picked.length, 0)
    assert.equal(h.watermark.pending, 1)

    // 非安静：从 pending 吐出来
    const n = await g.scan({ scope: 3, limit: 10, watermark: true })
    assert.equal(n.picked.length, 1)
    assert.equal(n.picked[0].rpid, 77)

    // 真回过了（answered 有 77）→ pending 清掉，不再吐
    ans = new Set(['77'])
    const a = await g.scan({ scope: 3, limit: 10, watermark: true })
    assert.equal(a.picked.length, 0)
    assert.equal(a.watermark.pending, 0)
    assert.equal(a.watermark.pruned, 1)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('scan 不带 watermark：行为不变（老测试语义，全量过滤直接吐）', async () => {
  const page = [{ rpid: 1, root: 0, member: { mid: 9, uname: 'a' }, content: { message: '这个原理能再讲讲吗？' }, ctime: 1700000100 }]
  const g = mkGuard({ stateFile: '', comments: async () => ({ ok: true, data: { aid: 500, comments: page } }) })
  const r = await g.scan({ scope: 3, limit: 10 })
  assert.equal(r.picked.length, 1)
  assert.equal(r.watermark, undefined)
})

// ── 接线断言（产品真的用了，不是只写了个 lib）────────────────────────────────

test('接线：index.js 建 replyGuard 带 stateFile guard-poll.json；定时器走 watermark+quiet；bili_guard 有 newOnly', () => {
  const src = read('index.js')
  assert.match(src, /guardPollFile\s*=\s*join\(paths\.dir,\s*'guard-poll\.json'\)/)
    assert.match(src, /const replyGuard = makeReplyGuard\(\{.*stateFile: guardPollFile/)
  assert.match(src, /watermark:\s*true,\s*quiet:\s*!!quietHours\.active\(\)/)
  assert.match(src, /newOnly:\s*\{[^}]*type:\s*'boolean'/)
  assert.match(src, /watermark:\s*args\.newOnly\s*===\s*true/)
})

test('接线：commentsDirect 在 sort=1/new 时走 reply/main mode=2（按时间取最新）', () => {
  const src = read('lib/bili.mjs')
  assert.match(src, /const mainMode = \(sort === 1 \|\| sort === 'new'\) \? '2' : '3'/)
  const guard = read('lib/reply-guard.mjs')
  assert.match(guard, /sort:\s*watermark\s*\?\s*1\s*:\s*2/)
})
