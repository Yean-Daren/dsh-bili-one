/**
 * op-smoke.mjs —— R-03 全量 op 端到端实测（2026-12-06，大肥鱼施工单 R-03）
 * 覆盖盘上全部 51 个 bili_* op（R-03 补测：discover 5 + mailbox 5）（A 组 28 真调 / B 组 live+upload 走 dryRun、
 * scan 由 stub 的 parent 校验自动拦截、login_poll 假 key 只读轮询、
 * setup+login_start+reply/del/favorite/triple/send_message/send_dynamic 共 8 个
 * 按「无 dryRun 会产生真实副作用」纪律 SKIP）。
 * 判定：OK / ENV（无凭证类）/ BUG（未知·undefined·Cannot read·抛异常）/ SUSPECT（空对象·关键字段缺）/ NOTE（中性拒绝）/ TIMEOUT
 */
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname ?? '.', '..', '..')
const mod = await import(pathToFileURL(resolve(ROOT, 'index.js')).href)

let boxDef = null
const routes = []
const ctx = {
  settings: { get: () => undefined },
  get: () => undefined,
  agents: { currentInitiator: () => undefined },
  webServer: { register: (spec) => routes.push(spec) },
  tools: { register: (def) => { boxDef = def } },
  effect: () => () => {},
  subagents: undefined,
  log: () => {},
}
await mod.apply(ctx, {})
if (!boxDef?.execute) { console.error('SMOKE_FAIL: boxDef 未捕获'); process.exit(2) }

const call = async (op, args = {}, timeoutMs = 90_000) => {
  console.error('[smoke] -> ' + op + ' (timeout ' + timeoutMs + 'ms)')
  const t0 = Date.now()
  let out, timedOut = false
  try {
    out = await Promise.race([
      boxDef.execute({ op, ...args }),
      new Promise((_, rej) => setTimeout(() => { timedOut = true; rej(new Error('SMOKE_TIMEOUT ' + timeoutMs + 'ms')) }, timeoutMs)),
    ])
  } catch (e) {
    const ms = Date.now() - t0
    if (timedOut) return { op, ms, verdict: 'TIMEOUT', raw: String(e.message) }
    return { op, ms, verdict: 'BUG', raw: 'THROW: ' + (e.stack || String(e)) }
  }
  const ms = Date.now() - t0
  return { op, ms, out, raw: JSON.stringify(out) }
}

const rows = []
const push = (r, kind, note) => rows.push({ op: r.op, ms: r.ms, kind, note, raw: (r.raw || '').slice(0, 300) })

// 0) mcpReady 记录
const mcp0 = await call('bili_status', {}, 15_000)
console.log('MCP_READY_PROBE:', mcp0.raw)
const mcpReadyFlag = (() => { try { const o = JSON.parse(mcp0.raw); return o.mcp || o.out?.mcp || 'unknown' } catch { return 'unknown' } })()

// A 组 28 个真调
const BV = 'BV1PUWX69EDC'
const A = [
  ['whoami', {}],
  ['search', { keyword: 'DeepSeek Harness', num: 3 }],
  ['subtitle', { bvid: BV }],
  ['watch', { bvid: BV, frames: 2 }, 150_000],
  ['comments', { bvid: BV, num: 3 }],
  ['debrief', { bvid: BV }, 150_000],
  ['thread', { bvid: BV }],
  ['cover', { bvid: BV }],
  ['live_history', { room: '6' }],
  ['live_status', { room: '6' }],
  ['danmaku', { bvid: BV, num: 5 }],
  ['crawl', { keyword: 'DeepSeek', maxVideos: 1, commentsPer: 2 }, 150_000],
  ['zones', {}],
  ['uservideos', { uid: 1082891594 }],
  ['favlists', {}],
  ['source', { bvid: BV }],
  ['history', {}],
  ['candidates', {}],
  ['check', { text: 'R-03 acceptance test text' }],
  ['quota', {}],
  ['status', {}],
  ['config', {}],
  ['note', {}],
  ['memory', {}],
  ['persona', {}],
  ['journal', {}],
  ['import', { bvid: BV, why: 'R-03 smoke' }],
  ['notify', { text: 'R-03 smoke', channel: 'stdout', level: 'info' }],
  ['hot', { page: 1, size: 5 }],
  ['recommend', { size: 5 }],
  ['buzzwords', { page: 1, size: 5 }],
  ['weekly', { size: 5 }],
  ['rank', { day: 3, size: 5 }],
  ['inbox', { limit: 5 }],
  ['dms', { size: 5 }],
  ['replies', { limit: 5 }],
  ['atme', { limit: 5 }],
]
let favId = null
let dmTalker = 0

for (const [op, args, t] of A) {
  const r = await call('bili_' + op, args, t || 90_000)
  if (r.out && typeof r.out === 'object') {
    // 串 favcontent：从 favlists 抓第一个 mediaId
    if (op === 'favlists') {
      const o = r.out
      const arr = o.data?.list || o.list || o.data?.medialist || o.folders || o.data?.folders
      if (Array.isArray(arr) && arr.length) favId = arr[0]?.id ?? arr[0]?.mediaId ?? arr[0]?.media_id ?? null
    }
    if (op === 'dms') {
      const o = r.out
      const arr = o.sessions || o.data?.sessions || o.dm_list || o.data?.dm_list || o.data?.data?.sessions
      if (Array.isArray(arr) && arr.length) dmTalker = arr[0]?.talker_uid ?? arr[0]?.talker_id ?? arr[0]?.talkerId ?? 0
    }
    if (op === 'whoami' && !(r.out.loggedIn === true && r.out.mid)) push(r, 'SUSPECT', 'whoami 缺 loggedIn/mid')
    else if (JSON.stringify(r.out) === '{}' || JSON.stringify(r.out).length < 3) push(r, 'SUSPECT', '空对象')
    else push(r, 'OK')
  } else if (r.out && r.out.ok === false) {
    const w = String(r.out.why || r.out.error || r.out.message || '')
    if (/凭证|登录|credMissing|还没登录|SESSDATA/.test(w)) push(r, 'ENV', w)
    else if (/未知|不支持|undefined|is not a function|Cannot read/.test(w)) push(r, 'BUG', w)
    else push(r, 'NOTE', w)
  } else push(r, 'SUSPECT', '非对象返回')
}
// favcontent（依赖 favId）
{
  const r = await call('bili_favcontent', favId ? { mediaId: favId } : {}, 60_000)
  if (r.out?.ok === false) {
    const w = String(r.out.why || r.out.error || '')
    push(r, favId ? (w ? 'NOTE' : 'NOTE') : 'ENV', (favId ? 'mediaId=' + favId + ' ' : 'favlists 未给出 mediaId ') + w)
  } else if (!r.out || JSON.stringify(r.out).length < 3) push(r, 'SUSPECT', '空对象')
  else push(r, 'OK', favId ? 'mediaId=' + favId : '无 mediaId 兜底跑通')
}

// dmlog（依赖 dms 的 talker_id，R-03 补测）
{
  const r = await call('bili_dmlog', dmTalker ? { uid: dmTalker } : {}, 60_000)
  if (r.out?.ok === false) {
    const w = String(r.out.why || r.out.error || '')
    push(r, dmTalker ? 'NOTE' : 'ENV', (dmTalker ? 'uid=' + dmTalker + ' ' : 'dms 未给出 talker_id，验证新守卫报错 ') + w)
  } else if (!r.out || JSON.stringify(r.out).length < 3) push(r, 'SUSPECT', '空对象')
  else push(r, 'OK', dmTalker ? 'uid=' + dmTalker : '无 uid 兜底')
}

// B 组特殊处理 4 个
{
  const r = await call('bili_live', { room: '6', msg: 'R-03 smoke', dryRun: true }, 30_000)
  push(r, r.out?.dry === true ? 'OK' : 'BUG', 'dry preview ok (not sent)')
}
{
  const r = await call('bili_upload', { biliupPath: 'E:/tmp/fake-biliup.exe', videoPath: 'E:/tmp/r03-fake.mp4', title: 'R-03', dryRun: true }, 30_000)
  const precheck = r.out?.ok === false && /biliup: MISSING|cookies/.test((r.out.lines || []).join('|'))
  push(r, precheck ? 'OK' : 'BUG', precheck ? 'dry precheck blocked (biliup/cookies missing, expected)' : 'must dry:true')
}
{
  const r = await call('bili_scan', { direction: 'R-03 smoke' }, 30_000)
  const blocked = r.out?.ok === false && /会话|发起/.test(String(r.out.error || ''))
  push(r, blocked ? 'OK' : 'BUG', blocked ? 'stub parent 拦截生效（未真刷）' : '预期被 parent 校验拦住')
}
{
  const r = await call('bili_login_poll', { key: 'r03-fake-key' }, 30_000)
  push(r, r.out && r.out.ok !== undefined ? 'OK' : 'SUSPECT', '假 key 只读轮询')
}

// SKIP 8 个（真实副作用，无 dryRun）
const SKIPS = [
  ['setup', '无 dryRun，空参即真跑几分钟安装（execute 首行 setupPython）'],
  ['login_start', '真起登录会话：写 pendingLogin + 画 PNG 落盘'],
  ['reply', '真发评论，不可撤'],
  ['del', '真撤回已发评论'],
  ['favorite', '真写收藏'],
  ['triple', '真点赞/投币/收藏'],
  ['send_message', '真发私信'],
  ['send_dynamic', '真发动态'],
]
for (const [op, why] of SKIPS) rows.push({ op: 'bili_' + op, ms: 0, kind: 'SKIP', note: why, raw: '' })

console.log('\n=== R-03 RESULT (' + rows.length + ' rows) ===')
for (const r of rows) console.log(JSON.stringify(r))
const by = {}
for (const r of rows) by[r.kind] = (by[r.kind] || 0) + 1
console.log('SUMMARY:', JSON.stringify(by), 'mcpReady:', mcpReadyFlag)
const bugs = rows.filter(r => r.kind === 'BUG' || r.kind === 'TIMEOUT')
const suspects = rows.filter(r => r.kind === 'SUSPECT')
console.log('BUG_LIST:', JSON.stringify(bugs))
console.log('SUSPECT_LIST:', JSON.stringify(suspects))
console.log('DONE rows=' + rows.length)
process.exit(0)
