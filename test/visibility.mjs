// 发言可见性核查（矩阵 :352）：state 判定 / 轮询（0→可见、17→仅自己可见、null→查不到）/
// commentState 请求形状（主评论一页、楼中楼翻页找 rpid）/ index.js 接线断言。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { judgeState, makeVisibility, VISIBLE_STATE } from '../lib/visibility.mjs'
import { commentState } from '../lib/bili.mjs'

const sleep0 = async () => {}

test('judgeState: 0=公开 / 17=仅自己可见 / null=查不到 / 其它=受限', () => {
  const v = judgeState(0)
  assert.equal(v.visible, true); assert.equal(v.verdict, 'visible')
  const h = judgeState(17)
  assert.equal(h.visible, false); assert.equal(h.verdict, 'self-only')
  assert.match(h.why, /仅自己可见/)
  const u = judgeState(null)
  assert.equal(u.visible, false); assert.equal(u.verdict, 'unknown')
  const r = judgeState(5)
  assert.equal(r.visible, false); assert.equal(r.verdict, 'restricted')
  assert.equal(VISIBLE_STATE, 0)
})

test('check: 缺 bvid 或 rpid → bad-args，不调 commentState', async () => {
  let calls = 0
  const vis = makeVisibility({ commentState: async () => { calls += 1; return { ok: true, state: 0 } }, sleep: sleep0 })
  const a = await vis.check({ bvid: '', rpid: '1' })
  assert.equal(a.ok, false); assert.equal(a.verdict, 'bad-args')
  const b = await vis.check({ bvid: 'BV1xx', rpid: '' })
  assert.equal(b.ok, false); assert.equal(b.verdict, 'bad-args')
  assert.equal(calls, 0)
})

test('check: state 0 → visible，只查一次', async () => {
  let calls = 0
  const vis = makeVisibility({ commentState: async () => { calls += 1; return { ok: true, state: 0 } }, sleep: sleep0 })
  const r = await vis.check({ bvid: 'BV1Eqnb6AEsM', rpid: '1234567890123456789' })
  assert.equal(r.ok, true); assert.equal(r.visible, true); assert.equal(r.verdict, 'visible'); assert.equal(r.state, 0)
  assert.equal(r.rpid, '1234567890123456789')
  assert.equal(calls, 1)
})

test('check: 先 17 后 0（审核中变公开）→ 第三次前命中 0，visible', async () => {
  const states = [17, 0]
  let calls = 0
  let slept = 0
  const vis = makeVisibility({
    commentState: async () => ({ ok: true, state: states[calls++] ?? 17 }),
    sleep: async () => { slept += 1 },
  })
  const r = await vis.check({ bvid: 'BV1Eqnb6AEsM', rpid: '42' })
  assert.equal(r.visible, true); assert.equal(r.state, 0); assert.equal(calls, 2); assert.equal(slept, 1)
})

test('check: 始终 17 → self-only，按 tries 查满', async () => {
  let calls = 0
  const vis = makeVisibility({ commentState: async () => { calls += 1; return { ok: true, state: 17 } }, sleep: sleep0, tries: 3 })
  const r = await vis.check({ bvid: 'BV1Eqnb6AEsM', rpid: '7' })
  assert.equal(r.ok, true); assert.equal(r.visible, false); assert.equal(r.verdict, 'self-only'); assert.equal(r.state, 17)
  assert.equal(calls, 3)
})

test('check: state 一直 null → unknown', async () => {
  let calls = 0
  const vis = makeVisibility({ commentState: async () => { calls += 1; return { ok: true, state: null } }, sleep: sleep0, tries: 2 })
  const r = await vis.check({ bvid: 'BV1Eqnb6AEsM', rpid: '8' })
  assert.equal(r.visible, false); assert.equal(r.verdict, 'unknown'); assert.equal(r.state, null); assert.equal(calls, 2)
})

test('check: 接口 ok:false 记 note 并继续下一轮', async () => {
  let calls = 0
  const vis = makeVisibility({
    commentState: async () => {
      calls += 1
      if (calls === 1) return { ok: false, why: '风控 -352' }
      return { ok: true, state: 0 }
    },
    sleep: sleep0,
  })
  const r = await vis.check({ bvid: 'BV1Eqnb6AEsM', rpid: '9' })
  assert.equal(r.visible, true); assert.equal(calls, 2); assert.match(r.note, /-352/)
})

test('check: 抛错不崩，下一轮继续；全抛 → unknown', async () => {
  let n = 0
  const vis = makeVisibility({
    commentState: async () => { n += 1; if (n === 1) throw new Error('boom'); return { ok: true, state: 0 } },
    sleep: sleep0,
  })
  const a = await vis.check({ bvid: 'BV1Eqnb6AEsM', rpid: '10' })
  assert.equal(a.visible, true)
  const vis2 = makeVisibility({ commentState: async () => { throw new Error('always') }, sleep: sleep0, tries: 2 })
  const b = await vis2.check({ bvid: 'BV1Eqnb6AEsM', rpid: '10' })
  assert.equal(b.ok, true); assert.equal(b.visible, false); assert.equal(b.verdict, 'unknown'); assert.match(b.note, /always/)
})

test('commentState: 数字 aid 直接查 detail，主评论 root=rpid 只查一页', async () => {
  const urls = []
  const get = async (url) => { urls.push(url); return { ok: true, data: { root: { rpid: '12345', state: 0 } } } }
  const r = await commentState('999', '12345', { get, cred: { SESSDATA: 'x' } })
  assert.equal(r.ok, true); assert.equal(r.state, 0); assert.equal(r.aid, 999)
  assert.equal(urls.length, 1)
  assert.match(urls[0], /x\/v2\/reply\/detail/)
  assert.match(urls[0], /root=12345/); assert.match(urls[0], /oid=999/); assert.match(urls[0], /type=1/)
  assert.match(urls[0], /pn=1/)
})

test('commentState: 楼中楼带 root，翻页找到 rpid 的 state', async () => {
  const urls = []
  const get = async (url) => {
    urls.push(url)
    const pn = /pn=(\d+)/.exec(url)[1]
    if (pn === '1') return { ok: true, data: { root: { rpid: '100', state: 0 }, replies: [{ rpid: '101', state: 0 }] } }
    return { ok: true, data: { root: { rpid: '100', state: 0 }, replies: [{ rpid: '222', state: 17 }] } }
  }
  const r = await commentState('999', '222', { root: '100', get })
  assert.equal(r.ok, true); assert.equal(r.state, 17); assert.equal(urls.length, 2)
  assert.match(urls[0], /root=100/); assert.match(urls[1], /pn=2/)
})

test('commentState: 楼中楼找不到 → state null；get 失败 → ok:false 透传 why', async () => {
  const get = async () => ({ ok: true, data: { root: { rpid: '100' }, replies: [] } })
  const a = await commentState('999', '333', { root: '100', get })
  assert.equal(a.ok, true); assert.equal(a.state, null)
  const get2 = async () => ({ ok: false, why: '风控 -352' })
  const b = await commentState('999', '444', { get: get2 })
  assert.equal(b.ok, false); assert.equal(b.why, '风控 -352')
})

test('commentState: 缺参数 → ok:false', async () => {
  const r = await commentState('', '1', { get: async () => { throw new Error('不该调') } })
  assert.equal(r.ok, false)
})

test('接线断言：index.js 真调 makeVisibility + commentState，并把结果挂到 r.visibility', () => {
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(src, /import \{ makeVisibility \} from '\.\/lib\/visibility\.mjs'/)
  assert.match(src, /import \{[^}]*\bcommentState\b[^}]*\} from '\.\/lib\/bili\.mjs'/)
  const at = src.indexOf('r.visibility = _vis')
  assert.ok(at > 0, '缺 r.visibility = _vis 赋值')
  const near = src.slice(Math.max(0, at - 900), at + 200)
  assert.match(near, /makeVisibility\(/)
  assert.match(near, /commentState:/)
  assert.match(near, /readCred\(\)/)
  assert.match(near, /if \(_v\?\.found\)/)
})

test('接线断言：lib/bili.mjs 里 commentState 走 /x/v2/reply/detail 并带 root 参数', () => {
  const src = readFileSync(new URL('../lib/bili.mjs', import.meta.url), 'utf8')
  const i = src.indexOf('export async function commentState(')
  assert.ok(i > 0)
  const seg = src.slice(i, i + 1600)
  assert.match(seg, /x\/v2\/reply\/detail/)
  assert.match(seg, /root: isRoot \? want : String\(root\)/)
  assert.match(seg, /isRoot/)
})
