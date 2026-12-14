/**
 * lib/msgfeed.mjs 测试：msgfeed 直连归一 + 信箱三格兜底接线断言。
 * 背景：2026-12-14 晚加装。MCP（Python venv）挂掉时，bili_inbox / bili_replies /
 * bili_atme 仍要能带 cookie 直连 msgfeed（实测 unread/reply/at/like 全 code 0，
 * sys_msg 404 不接）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeMsgfeed, normFeed, unreadShape } from '../lib/msgfeed.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

test('unreadShape：只留 11 个数字字段，缺的补 0', () => {
  const u = unreadShape({ at: 0, chat: 0, like: 2, recv_like: 2, up: 0, extra: 'x' })
  assert.equal(u.like, 2)
  assert.equal(u.recv_like, 2)
  assert.equal(u.at, 0)
  assert.equal(u.reply, 0)
  assert.equal(Object.keys(u).length, 11)
  assert.equal('extra' in u, false)
})

test('unreadShape：字符串数字也转 number', () => {
  const u = unreadShape({ reply: '3', atme: 'x' })
  assert.equal(u.reply, 3)
  assert.equal(u.at, 0)
})

test('normFeed：回复归一成 vendor 同形（谁/哪个视频/说了什么/回哪条）', () => {
  const data = {
    items: [{
      id: 1,
      user: { mid: 42, nickname: ' 路人甲 ' },
      item: { business_id: 1, subject_id: 170001, source_id: 555, root_id: 444, title: '标题', source_content: ' 说的是啥 ' },
      reply_time: 1760000000,
    }],
  }
  const out = normFeed('reply', data)
  assert.equal(out.length, 1)
  const it = out[0]
  assert.equal(it.kind, 'reply')
  assert.equal(it.mid, 42)
  assert.equal(it.nickname, '路人甲')
  assert.equal(it.business_id, 1)
  assert.ok(it.bvid.startsWith('BV'))
  assert.equal(it.aid, 170001)
  assert.equal(it.title, '标题')
  assert.equal(it.content, '说的是啥')
  assert.equal(it.rpid, 555)
  assert.equal(it.root, 444)
  assert.equal(it.at, 1760000000)
})

test('normFeed：非视频业务（business_id!==1）不给 bvid，aid=0', () => {
  const out = normFeed('at', {
    items: [{ id: 2, user: { mid: 1, nickname: 'a' }, item: { business_id: 17, subject_id: 9, source_content: '动态里 @你' }, at_time: 123 }],
  })
  assert.equal(out[0].bvid, '')
  assert.equal(out[0].aid, 0)
  assert.equal(out[0].at, 123)
  assert.equal(out[0].kind, 'at')
})

test('normFeed：脏数据不炸（缺 user/item、空 items）', () => {
  assert.deepEqual(normFeed('reply', null), [])
  assert.deepEqual(normFeed('reply', { items: 'x' }), [])
  const out = normFeed('reply', { items: [{}, { id: 1 }] })
  assert.equal(out.length, 2)
  assert.equal(out[1].nickname, '')
})

test('makeMsgfeed.unread：走 msgfeed/unread，返回 {ok:true,...11 字段}', async () => {
  const calls = []
  const mf = makeMsgfeed({
    readCred: () => ({ sessdata: 'x' }),
    getJson: async (url, cred) => {
      calls.push([url, cred])
      return { ok: true, data: { at: 1, reply: 2, like: 3 } }
    },
  })
  const r = await mf.unread()
  assert.equal(r.ok, true)
  assert.equal(r.at, 1)
  assert.equal(r.reply, 2)
  assert.equal(r.like, 3)
  assert.equal(calls.length, 1)
  assert.ok(calls[0][0].startsWith('https://api.bilibili.com/x/msgfeed/unread?'))
  assert.ok(calls[0][0].includes('build=0'))
  assert.ok(calls[0][0].includes('mobi_app=web'))
  assert.equal(calls[0][1].sessdata, 'x')
})

test('makeMsgfeed.replies：limit 夹到 1..50，结果归一', async () => {
  const urls = []
  const mf = makeMsgfeed({
    getJson: async (url) => {
      urls.push(url)
      return { ok: true, data: { items: [{ id: 9, user: { mid: 7, nickname: 'b' }, item: { business_id: 1, subject_id: 170001, source_content: 'hi' }, reply_time: 5 }] } }
    },
  })
  const r = await mf.replies(999)
  assert.equal(r.ok, true)
  assert.equal(r.items.length, 1)
  assert.equal(r.items[0].kind, 'reply')
  assert.ok(urls[0].includes('ps=50'))
  assert.ok(urls[0].includes('type=1'))
  await mf.replies(0)
  assert.ok(urls[1].includes('ps=20'))
})

test('makeMsgfeed.replies：接口失败原样透传 {ok:false,why}', async () => {
  const mf = makeMsgfeed({ getJson: async () => ({ ok: false, why: 'B站接口出错：-509' }) })
  const r = await mf.replies(10)
  assert.equal(r.ok, false)
  assert.equal(r.why, 'B站接口出错：-509')
})

test('makeMsgfeed.atme：at 通、like 挂 → 仍返回 at 并带 likes_error', async () => {
  const mf = makeMsgfeed({
    getJson: async (url) => {
      if (url.includes('/msgfeed/at?')) {
        return { ok: true, data: { items: [{ id: 1, user: { mid: 2, nickname: 'c' }, item: { business_id: 1, subject_id: 170001, source_content: '@你' }, at_time: 9 }] } }
      }
      return { ok: false, why: 'boom' }
    },
  })
  const r = await mf.atme(10, false)
  assert.equal(r.ok, true)
  assert.equal(r.items.length, 1)
  assert.equal(r.items[0].kind, 'at')
  assert.equal(r.likes_error, 'boom')
})

test('makeMsgfeed.atme：两边都挂 → 返回 {ok:false}', async () => {
  const mf = makeMsgfeed({ getJson: async () => ({ ok: false, why: 'no net' }) })
  const r = await mf.atme(10, false)
  assert.equal(r.ok, false)
  assert.equal(r.why, 'no net')
})

test('makeMsgfeed.atme：like 是数组时按 includeLikes 截前 3', async () => {
  const mf = makeMsgfeed({
    getJson: async (url) => {
      if (url.includes('/msgfeed/at?')) return { ok: true, data: { items: [] } }
      return { ok: true, data: [1, 2, 3, 4, 5] }
    },
  })
  const slim = await mf.atme(10, false)
  assert.equal(slim.likes.length, 3)
  assert.equal(slim.likesTotal, 5)
  assert.ok(slim.likesOmitted)
  const full = await mf.atme(10, true)
  assert.equal(full.likes.length, 5)
  assert.equal('likesOmitted' in full, false)
})

test('接线：mailbox 三格在 mcpReady 失败时回落 msgfeed', () => {
  const m = read('lib/ops/mailbox.mjs')
  assert.match(m, /msgfeed\s*=\s*null/)
  assert.ok(m.includes('if (msgfeed) return msgfeed.unread()'))
  assert.ok(m.includes('msgfeed.replies(limit)'))
  assert.ok(m.includes('msgfeed.atme(limit, Boolean(args.includeLikes))'))
  assert.ok(m.includes("call('bili_unread_messages')"))
  const idx = read('index.js')
  assert.ok(idx.includes("import { makeMsgfeed } from './lib/msgfeed.mjs'"))
  assert.ok(idx.includes('msgfeed: makeMsgfeed({ getJson, readCred })'))
})
