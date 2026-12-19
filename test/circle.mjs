/**
 * bili_circle_scan（圈地自萌只读扫描）测试：lib 判定 + 接线断言。
 * 语义：只认视频 UP 主本人一级评论里主动邀请大肥鱼/鱼塘来玩的那几条；否定句优先排除。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { circleInviteMatch, normCircleComment, circlePickInvites, circleGateReply, circleHasReplied, circleLogAppend } from '../lib/circle.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')
const INDEX = read('index.js')
const GROUPS = read('box/groups.mjs')
const PROBE = read('scripts/tool-probe.mjs')
const SMOKE = read('test/smoke.mjs')

test('邀请判定：正向三式都算邀请', () => {
  assert.equal(circleInviteMatch('大肥鱼快来评论区').ok, true)
  assert.equal(circleInviteMatch('鱼快来').ok, true)
  assert.equal(circleInviteMatch('鱼来评论区').ok, true)
  assert.equal(circleInviteMatch('大肥鱼来玩').ok, true)
})

test('邀请判定：否定句优先排除', () => {
  assert.equal(circleInviteMatch('大肥鱼别来了').ok, false)
  assert.equal(circleInviteMatch('大肥鱼别来了').why, 'negative')
  assert.equal(circleInviteMatch('鱼塘的鱼不要来评论').ok, false)
  assert.equal(circleInviteMatch('鱼快来别来').ok, false)
})

test('邀请判定：普通评论/空串不算', () => {
  assert.equal(circleInviteMatch('').why, 'empty')
  assert.equal(circleInviteMatch('   ').why, 'empty')
  assert.equal(circleInviteMatch('这个视频真不错').ok, false)
  assert.equal(circleInviteMatch('大肥鱼来了').ok, false)
  assert.equal(circleInviteMatch('鱼过来').ok, false) // 过来 不被 来 匹配？看正则：鱼(快来|来) 需要 鱼快来/鱼来
})

test('normCircleComment：原始 B 站 reply 与简化条目都归一', () => {
  const raw = { rpid: 123, member: { mid: 7, uname: 'UP' }, content: { message: '大肥鱼快来' }, ctime: 1000, rcount: 2 }
  assert.deepEqual(normCircleComment(raw), { rpid: 123, mid: 7, user: 'UP', content: '大肥鱼快来', time: 1000, reply_count: 2 })
  const simple = { rpid: '9', mid: '5', user: 'u', content: '鱼快来', time: '20', reply_count: '1' }
  assert.deepEqual(normCircleComment(simple), { rpid: '9', mid: 5, user: 'u', content: '鱼快来', time: 20, reply_count: 1 })
})

test('circlePickInvites：只挑 UP 本人邀请，非 UP/非邀请/否定都不进', () => {
  const comments = [
    { rpid: 1, member: { mid: 9, uname: 'UP' }, content: { message: '大肥鱼快来评论区' } },
    { rpid: 2, member: { mid: 8, uname: '路人' }, content: { message: '大肥鱼快来评论区' } },
    { rpid: 3, member: { mid: 9, uname: 'UP' }, content: { message: '大肥鱼别来了' } },
    { rpid: 4, member: { mid: 9, uname: 'UP' }, content: { message: '今天更新了' } },
    { rpid: 5, member: { mid: 9, uname: 'UP' }, content: { message: '鱼快来' } },
  ]
  const got = circlePickInvites(comments, 9, { hasReplied: (r) => String(r) === '5' })
  assert.deepEqual(got.map((x) => String(x.rpid)), ['1', '5'])
  assert.equal(got[0].already_replied, false)
  assert.equal(got[1].already_replied, true)
  assert.deepEqual(circlePickInvites(comments, 0), [])
  assert.deepEqual(circlePickInvites(null, 9), [])
})

test('circleGateReply：新楼拒（rpid<=0）', () => {
  assert.equal(circleGateReply({ body: '好', rpid: 0, comment: null, ownerMid: 9 }).ok, false)
  assert.equal(circleGateReply({ body: '好', rpid: -1, comment: null, ownerMid: 9 }).ok, false)
})

test('circleGateReply：空正文拒', () => {
  assert.equal(circleGateReply({ body: '  ', rpid: 1, comment: null, ownerMid: 9 }).ok, false)
})

test('circleGateReply：已回过拒', () => {
  const r = circleGateReply({ body: '好', rpid: 1, comment: { mid: 9, content: '鱼快来' }, ownerMid: 9, replied: true })
  assert.equal(r.ok, false)
  assert.match(r.why, /已经回复过/)
})

test('circleGateReply：非 UP 本人 / 非邀请 / 超 7 天都拒', () => {
  const invite = { rpid: 1, mid: 9, content: '大肥鱼快来', time: 1000 }
  assert.equal(circleGateReply({ body: '好', rpid: 1, comment: invite, ownerMid: 9, nowSec: 2000 }).ok, true)
  assert.equal(circleGateReply({ body: '好', rpid: 1, comment: { ...invite, mid: 8 }, ownerMid: 9, nowSec: 2000 }).ok, false)
  assert.equal(circleGateReply({ body: '好', rpid: 1, comment: { ...invite, content: '普通评论' }, ownerMid: 9, nowSec: 2000 }).ok, false)
  assert.equal(circleGateReply({ body: '好', rpid: 1, comment: invite, ownerMid: 9, nowSec: 1000 + 7 * 86400 + 1 }).ok, false)
})

test('账本：circleLogAppend + circleHasReplied 只认 ok===true 的 (bvid,rpid)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'circle-test-'))
  try {
    const f = join(dir, 'circle-log.jsonl')
    assert.equal(circleHasReplied(f, 'BV1', '111'), false)
    circleLogAppend(f, { bvid: 'BV1', rpid: '111', ok: false })
    assert.equal(circleHasReplied(f, 'BV1', '111'), false)
    circleLogAppend(f, { bvid: 'BV1', rpid: '111', ok: true })
    assert.equal(circleHasReplied(f, 'BV1', '111'), true)
    assert.equal(circleHasReplied(f, 'BV1', '222'), false)
    assert.equal(circleHasReplied(f, 'BV2', '111'), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('接线：index.js 有 bili_circle_scan 工具与 import，OP_HTTP 白名单有它', () => {
  assert.ok(INDEX.includes("from './lib/circle.mjs'"))
  assert.ok(INDEX.includes("name: 'bili_circle_scan'"))
  assert.ok(/bili_circle_scan[\s\S]{0,900}execute/.test(INDEX))
  // OP_HTTP 白名单里紧挨 bili_guard 出现（工具定义那处 name: 'bili_guard', 后面是 description，不会误中）
  assert.match(INDEX, /'bili_guard',\s+'bili_circle_scan',/)
})

test('接线：box/groups.mjs 与 tool-probe SPEC 都有 circle_scan', () => {
  assert.match(GROUPS, /circle_scan:\s+\['feed'/)
  assert.match(PROBE, /op: 'circle_scan'/)
})

test('接线：smoke 计数 88 且点到了 bili_circle_scan', () => {
  assert.match(SMOKE, /op 数量应该是 88/)
  assert.match(SMOKE, /bili_circle_scan/)
})
