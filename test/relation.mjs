/**
 * bili_followings（关注/粉丝列表）测试：slimRelationUser / slimRelationList / makeRelation + 接线断言。
 * 背景：2026-12-14 加装（市面横向对照「关注链」候选）。
 * 接口：GET /x/relation/followings|fans?vmid=&pn=&ps=&order=desc&order_type=attention（wbi 签名 + cookie）。
 * 实测本机带 cookie code 0，list 首条 {mid:28880583, uname:'娟juanの奇妙妙屋', ...}。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { slimRelationUser, slimRelationList, makeRelation } from '../lib/relation.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

test('slimRelationUser：压出 8 个字段并补协议', () => {
  const u = slimRelationUser({
    mid: 28880583, uname: '娟juanの奇妙妙屋', sign: 's'.repeat(200),
    face: '//i0.hdslb.com/bfs/face/x.jpg', attribute: 2, mtime: 1680176790,
    official_verify: { type: 0, desc: 'bilibili 知名游戏UP主' }, vip: { vipType: 2 },
  })
  assert.deepEqual(Object.keys(u).sort(), ['attribute', 'face', 'mid', 'mtime', 'official', 'sign', 'uname', 'vip'])
  assert.equal(u.mid, '28880583')
  assert.equal(u.uname, '娟juanの奇妙妙屋')
  assert.equal(u.face, 'https://i0.hdslb.com/bfs/face/x.jpg')
  assert.equal(u.official, 'bilibili 知名游戏UP主')
  assert.equal(u.vip, 2)
  assert.equal(u.sign.length, 80)
})

test('slimRelationUser：空数据不炸', () => {
  const u = slimRelationUser(null)
  assert.equal(u.mid, '')
  assert.equal(u.uname, '')
  assert.equal(u.face, '')
  assert.equal(u.vip, 0)
})

test('slimRelationList：total/pn/ps/items 与缺 list 兜底', () => {
  const l = slimRelationList({ list: [{ mid: 1, uname: 'a' }, {}], total: 309 }, { pn: 2, ps: 20 })
  assert.equal(l.total, 309)
  assert.equal(l.pn, 2)
  assert.equal(l.ps, 20)
  assert.equal(l.items.length, 2)
  assert.equal(l.items[0].mid, '1')
  const e = slimRelationList(null)
  assert.equal(e.total, 0)
  assert.deepEqual(e.items, [])
})

test('makeRelation：没注入 api / 没 cred / 缺 vmid 都返回 ok:false', async () => {
  const r0 = makeRelation({})
  assert.equal((await r0.list({}, { vmid: 1 })).ok, false)
  const r1 = makeRelation({ api: { get: async () => ({}) } })
  assert.equal((await r1.list(null, { vmid: 1 })).ok, false)
  assert.equal((await r1.list({}, {})).ok, false)
})

test('makeRelation：following 走 /x/relation/followings 带签名，fans 走 /x/relation/fans', async () => {
  const calls = []
  const api = { get: async (path, params, cred, opts) => { calls.push({ path, params, opts }); return { list: [{ mid: 1, uname: 'u' }], total: 5 } } }
  const r = makeRelation({ api })
  const a = await r.list({ dedeuserid: '42' }, { kind: 'following', ps: 999 })
  assert.equal(a.ok, true)
  assert.equal(a.kind, 'following')
  assert.equal(a.vmid, '42')
  assert.equal(a.ps, 50)
  assert.equal(calls[0].path, '/x/relation/followings')
  assert.equal(calls[0].params.order, 'desc')
  assert.equal(calls[0].params.order_type, 'attention')
  assert.deepEqual(calls[0].opts, { signed: true })
  const b = await r.list({ dedeuserid: '42' }, { vmid: 7, kind: 'fans', pn: 3, ps: 10 })
  assert.equal(b.kind, 'fans')
  assert.equal(calls[1].path, '/x/relation/fans')
  assert.equal(calls[1].params.gaia_source, 'main_web')
  assert.equal(calls[1].params.pn, 3)
  assert.equal(calls[1].params.vmid, '7')
})

test('makeRelation：api 抛错转 ok:false 带原因', async () => {
  const r = makeRelation({ api: { get: async () => { throw new Error('B站 限流（HTTP 412），已退避') } } })
  const x = await r.list({ dedeuserid: '1' }, {})
  assert.equal(x.ok, false)
  assert.match(x.why, /关注\/粉丝列表直连失败：B站 限流/)
})

test('接线断言：index.js 注册 bili_followings、OP_HTTP、OP 列表、groups、probe、smoke', () => {
  const idx = read('index.js')
  assert.match(idx, /name: 'bili_followings'/)
  assert.match(idx, /const relation = makeRelation\(\{ api \}\)/)
  assert.match(idx, /'bili_followings',\s*\/\/ 2026-12-14/)
  assert.match(idx, /'bili_article',\s*\n\s*'bili_followings',/)
  assert.match(read('box/groups.mjs'), /followings:\s+\['read'/)
  assert.match(read('scripts/tool-probe.mjs'), /op: 'followings'/)
  assert.match(read('test/smoke.mjs'), /ops\.length !== \d+/)
})
