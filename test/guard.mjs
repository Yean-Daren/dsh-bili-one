// test/guard.mjs —— 写工具门卫的回归测试（node test/guard.mjs）
//
// 要守的三件事：
//   1. 名单内的 17 个写工具，**不传 write 也必须被判成写**（漏传不再等于免检）；
//   2. 名单外的工具想要 write，**必须抛错**，不许静默放行；
//   3. 只读工具不受影响（write=false，且不改 kind）。

import { readFileSync } from 'node:fs'
import {
  WRITE_TOOLS, normWrite, isWriteTool,
  PROTOCOL_VERSION, assertProtocol, CHANNELS, CHANNEL_KINDS, channelOf, auditChannels,
} from '../lib/write-guard.mjs'

let pass = 0
let fail = 0
const bad = []
const ok = (name, cond) => {
  if (cond) pass += 1
  else { fail += 1; bad.push(name) }
}

// 两份名单必须一致：写的是代码里实际调用过的写工具
const expected = [
  'bili_reply', 'bili_del_reply', 'bili_triple', 'bili_fav_create', 'bili_fav_deal',
  'bili_send_message', 'bili_send_dynamic',
  'bili_live_send', 'bili_live_allow', 'bili_live_request',
  'bili_live_watch_start', 'bili_live_watch_stop', 'bili_live_audio_start', 'bili_live_audio_stop',
  'bili_like_comment', 'bili_user_follow',
  'bili_cookie_refresh',
]
ok(`名单条数 = ${expected.length}`, WRITE_TOOLS.size === expected.length)
for (const n of expected) ok(`名单含 ${n}`, isWriteTool(n))

// ── 1. 名单内：传没传 write 都算写 ─────────────────────────
for (const n of expected) {
  ok(`${n}: 漏传 write 仍判写`, normWrite(n, undefined, undefined).write === true)
  ok(`${n}: 显式 write 判写`, normWrite(n, true, undefined).write === true)
  ok(`${n}: 显式 write=false 也判写`, normWrite(n, false, undefined).write === true)
}
// kind 透传、缺省兜底
ok('kind 透传', normWrite('bili_del_reply', true, 'del').kind === 'del')
ok('kind 缺省 write', normWrite('bili_reply', true, undefined).kind === 'write')

// ── 2. 名单外要求 write：必须抛 ────────────────────────────
const throws = (fn) => {
  try { fn(); return false } catch { return true }
}
ok('bili_note 要 write 会抛', throws(() => normWrite('bili_note', true, undefined)))
ok('bili_comments 要 write 会抛', throws(() => normWrite('bili_comments', true, undefined)))
ok('未登记假名要 write 会抛', throws(() => normWrite('bili_fake_write', true, undefined)))
// 抛错信息能定位
try {
  normWrite('bili_note', true, undefined)
  ok('抛错信息可读', false)
} catch (e) {
  ok('抛错信息可读', /不在写工具名单/.test(String(e.message)))
}

// ── 3. 只读工具不受影响 ────────────────────────────────────
const reads = ['bili_search', 'bili_subtitle', 'bili_comments', 'bili_danmaku', 'bili_live_feed', 'bili_note']
for (const n of reads) {
  const g = normWrite(n, undefined, undefined)
  ok(`${n}: 只读 write=false`, g.write === false)
  ok(`${n}: 只读不报错`, g.kind === 'write')
}
// 只读也能带自定义 kind（不因名单外被拒）
ok('只读 kind 透传', normWrite('bili_search', false, 'fav').kind === 'fav')

// ── 3b. 名册类工具按 action 认读（READ_ACTIONS）──────────────
// 坑：bili_live_allow 因 add/remove 被整格判写，action=list 也跟着过写闸+幂等指纹，
// 同一个 list 第二次直接被「相同操作已经发过一遍了」拒掉（2026-12-12 探活实测）。
ok('live_allow list：判读', normWrite('bili_live_allow', undefined, undefined, { action: 'list' }).write === false)
ok('live_allow list：大小写空格不误判', normWrite('bili_live_allow', undefined, undefined, { action: ' list ' }).write === false)
ok('live_allow add：仍判写', normWrite('bili_live_allow', undefined, undefined, { action: 'add' }).write === true)
ok('live_allow remove：仍判写', normWrite('bili_live_allow', undefined, undefined, { action: 'remove' }).write === true)
ok('live_allow 无 action：仍判写（保守）', normWrite('bili_live_allow', undefined, undefined, {}).write === true)
ok('live_allow 不传 args：仍判写（保守）', normWrite('bili_live_allow', undefined, undefined).write === true)
ok('没有读豁免的写工具：action=list 也判写', normWrite('bili_live_send', undefined, undefined, { action: 'list' }).write === true)

// ── 跨进程协议版本：同进程不管，跨进程必须报且必须相等 ──────────────
ok('同进程（无 from）不校验协议版本', (() => { assertProtocol({}); return true })())
ok('跨进程报了当前版本：放行', (() => { assertProtocol({ from: 'live_mcp', protocol: PROTOCOL_VERSION }); return true })())
ok('跨进程没报版本：拒', (() => {
  try { assertProtocol({ from: 'live_mcp' }); return false } catch { return true }
})())
ok('跨进程版本不符：拒', (() => {
  try { assertProtocol({ from: 'tool-probe', protocol: PROTOCOL_VERSION + 1 }); return false } catch { return true }
})())
ok('版本字符串 "1" 也认', (() => { assertProtocol({ from: 'smoke', protocol: String(PROTOCOL_VERSION) }); return true })())

// ── 通道白名单：每个写工具都必须有归口 ──────────────────────────
ok('名单与通道表一一对应（加了写工具忘认领通道会在这里炸）', auditChannels().ok === true)
ok('通道表没有名单外的孤儿', auditChannels().orphan.length === 0)
for (const t of WRITE_TOOLS) {
  ok(`${t} 有通道且在白名单内`, CHANNEL_KINDS.has(channelOf(t)))
}
ok('未知写工具认领通道：拒', (() => {
  try { channelOf('bili_not_a_write_tool'); return false } catch { return true }
})())
ok('bili_reply 归 comment 通道', channelOf('bili_reply') === 'comment')
ok('bili_send_message 归 dm 通道', channelOf('bili_send_message') === 'dm')
ok('bili_live_send 归 live 通道', channelOf('bili_live_send') === 'live')

// ── 接线断言：三个门必须真的挂在写闸路径上（不是只有库和测试） ──────
// 判据：读 index.js 源码。这一项专门防「库写好了、单测全过、产品零调用」的假接线。
const idxSrc = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
ok('index.js 真的调 assertProtocol（跨进程协议版本不是摆设）', /assertProtocol\(\{/.test(idxSrc))
ok('index.js 真的调 channelOf（写工具必须认领通道）', /channelOf\(name\)/.test(idxSrc))
ok('index.js 真的调 auditChannels（启动自检名单与通道表对齐）', /auditChannels\(\)/.test(idxSrc))
ok('顺序对：写闸块内先协议版本、再通道归属、且都在限流之前',
  /if \(write\) \{[\s\S]{0,600}?assertProtocol\(\{[\s\S]{0,400}?channelOf\(name\)[\s\S]{0,400}?rlOf\(name/.test(idxSrc))

// ── 汇总 ──────────────────────────────────────────────────
console.log(`guard: ${pass} passed, ${fail} failed`)
if (fail) {
  console.log('FAILED:\n  ' + bad.join('\n  '))
  process.exit(1)
}
