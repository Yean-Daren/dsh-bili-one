/**
 * lib/live.mjs —— 直播只读面（底模：dsh-bili-danmaku-lite 0.5.1 的只读语义）
 * ============================================================================
 * 吸收裁决（docs/absorb-ledger.md · dsh-bili-danmaku-lite 行）：
 *   danmaku-lite 的 live 面 = 常驻 worker 体系（Python live_chat_worker + webhook
 *   放行名单 + 自动陪聊 + 音频转写）。bili-one 是按需工具箱、无常驻循环，所以：
 *   ① 只读面（房间信息 / 弹幕快照）→ 本文件收下，HTTP 直连匿名可用；
 *   ② bili_live_send 发弹幕 → 下一刀单独做（要 bili_jct + 风控验证 + 60s 节流）；
 *   ③ 挂机监听/陪聊/放行名单 → 降级不搬：bili-one 无挂机循环，写组全人工触发，
 *      风险面不存在（与 interactor 互斥裁决同款逻辑）。
 * 接口（全部 GET、匿名可用，走 getJson 单点）：
 *   房间信息  api.live.bilibili.com/room/v1/Room/get_info?room_id=
 *   弹幕快照  api.live.bilibili.com/xlive/web-room/v1/dM/gethistory?roomid=
 * lib 只做行为并返回结构化结果，文案归调用方（watch 纪律）。
 * ============================================================================
 */
import { getJson, buildCookie } from './bili.mjs'
import { UA } from './wbi.mjs'
import { friendlyNetError } from './net.mjs'
// 2026-12-09 大肥鱼审出（m09774）：sendLiveDm 真发送用 UA/buildCookie/friendlyNetError 三个符号
// 但原 import 只带了 getJson——UA 先炸被 catch 吞、catch 里 friendlyNetError 再炸，
// dryRun 预览走不到这段所以自测/体检全漏，只有真发弹幕才撞上。

const LIVE_API = 'https://api.live.bilibili.com'

/**
 * 房间信息（接受长号/短号，B 站同一入口解析）。
 * @param room  房间号（长号或短号）
 * @param cred  凭据对象|null（匿名可用，有 cred 时带上更稳）
 * @returns {ok:true, data}|{ok:false, why, message}
 */
export async function liveInfo(room, cred = null) {
  const rid = String(room ?? '').trim()
  if (!/^\d+$/.test(rid)) return { ok: false, why: 'bad-room', message: `房间号要是纯数字：${rid}` }
  const r = await getJson(`${LIVE_API}/room/v1/Room/get_info?room_id=${encodeURIComponent(rid)}`, cred)
  if (!r.ok) return { ok: false, why: r.why, message: `直播间接口没取到（${rid}）：${r.message ?? ''}`.trim() }
  const d = r.data ?? {}   // getJson 成功路径给的是 j.data（不是 raw j）——业务码已在门面拦
  return {
    ok: true,
    data: {
      room: rid,
      roomId: d.room_id ?? rid,
      title: d.title ?? '',
      liveStatus: d.live_status,              // 1=开播 2=轮播中 0=未开播
      liveStatusText: { 1: '开播', 2: '轮播', 0: '未开播' }[d.live_status] ?? `未知(${d.live_status})`,
      online: d.online ?? 0,                  // 在线人数
      anchor: d.uname ?? String(d.uid ?? ''),   // get_info 只给 uid 不给主播名——所以这里的值常是 uid 数字，调用方别当昵称展示（2026-12-09 观察项 m09774）
      area: `${d.area_name ?? ''}${d.parent_area_name ? ' · ' + d.parent_area_name : ''}`.trim() || undefined,
      attention: d.attention ?? undefined,    // 关注数
      keyframe: d.keyframe ?? '',              // 直播关键帧（画面快照用，可能为空）
      user_cover: d.user_cover ?? '',          // 房间封面
      background: d.background ?? '',          // 背景图
    },
  }
}

/**
 * 弹幕快照（最近一批，无 worker，按需拉一次）。
 * @param room  房间号
 * @param limit 最多返回条数（默认 30）
 * @returns {ok:true, data:{messages:[{time,nick,text}]}} | {ok:false,...}
 */
export async function liveHistory(room, limit = 30, cred = null) {
  const rid = String(room ?? '').trim()
  if (!/^\d+$/.test(rid)) return { ok: false, why: 'bad-room', message: `房间号要是纯数字：${rid}` }
  const r = await getJson(`${LIVE_API}/xlive/web-room/v1/dM/gethistory?roomid=${encodeURIComponent(rid)}`, cred)
  if (!r.ok) return { ok: false, why: r.why, message: `弹幕快照没取到（${rid}）：${r.message ?? ''}`.trim() }
  const list = r.data?.room ?? []   // getJson 成功路径给的是 j.data——业务码已在门面拦
  const messages = list
    .slice(-Math.max(1, Math.min(100, limit)))   // 接口回的是最近一批，从尾部取
    .map((m) => ({
      time: m.timeline ?? '',                    // 服务端时间戳字符串 HH:MM:SS
      nick: m.nickname ?? '',
      text: m.text ?? '',
    }))
  return { ok: true, data: { room: rid, count: messages.length, messages } }
}

/**
 * 发一条直播弹幕（底模：HaireXe-dsh-bili-whale tools/commands/danmaku.mjs send 模式 :86-138）。
 * 吸收裁决：whale 的表单十二键/reply 三键/错误码表原样收下；whale 的 gate 闸与
 * isDry/isGo 互斥校验由调用方（index.js bili_live_send 双闸 dryRun+force）承担；
 * 60s 节流不自建（写组全人工触发，B 站 10031 报错+人话翻译兜底，与 interactor
 * 降级裁决一致：无自动循环，风险面不存在）。
 * 发送前先 liveInfo 解析真实 room_id（短号→长号）并带出直播状态。
 * @param room  房间号（长号或短号）
 * @param msg   弹幕正文（B 站限长 30 字左右，超长会被 1003212 拒）
 * @param cred  凭据对象（必须有 bili_jct 作 csrf；无凭据直接拒）
 * @param opts  {dryRun?:boolean, replyDmid?:string, replyMid?:string, replyUname?:string}
 * @returns dryRun → {ok:true, dry:true, preview:{...}}（不发）
 *          发送 → {ok:true, data:{code, message, msgLen, roomId}}（code!==0 时 ok:false）
 */
export async function sendLiveDm(room, msg, cred, opts = {}) {
  const rid = String(room ?? '').trim()
  if (!/^\d+$/.test(rid)) return { ok: false, why: 'bad-room', message: `房间号要是纯数字：${rid}` }
  const text = String(msg ?? '').trim()
  if (!text) return { ok: false, why: 'bad-msg', message: '弹幕正文不能为空' }
  if (!cred?.bili_jct) return { ok: false, why: 'no-cred', message: '发弹幕要登录（bili_jct 缺失）：先跑 bili_login 扫码' }
  if (!opts.dryRun && opts.force !== true) {
    return { ok: false, why: 'need-force', message: '发送弹幕要显式 force:true（dryRun 默认 true，先看预览再发）' }
  }
  // 真实房间号 + 直播状态（whale resolveRoom :97-99 语义）
  const info = await liveInfo(rid, cred)
  if (!info.ok) return { ok: false, why: info.why, message: info.message }
  const realId = String(info.data.roomId ?? rid)
  const rnd = Math.round(Date.now() / 1000)
  const form = {   // whale :102-114 十二键原样
    csrf: String(cred.bili_jct),
    csrf_token: String(cred.bili_jct),
    roomid: realId,
    msg: text,
    rnd: String(rnd),
    fontsize: '25',
    color: '16777215',          // 白
    mode: '1',                  // 滚动
    bubble: '0',
    room_type: '0',
    jumpfrom: '0',
    statistics: JSON.stringify({ appId: 100, platform: 5 }),
  }
  if (opts.replyDmid) form.replay_dmid = String(opts.replyDmid)   // whale 拼写原样（B 站接口就是 replay）
  if (opts.replyMid) {
    form.reply_mid = String(opts.replyMid)
    if (opts.replyUname) form.reply_uname = String(opts.replyUname)
  }
  const preview = {
    endpoint: 'POST https://api.live.bilibili.com/msg/send',
    msg: text,
    msgLen: text.length,
    roomId: realId,
    liveStatus: info.data.liveStatusText,
    rnd,
    replyMid: form.reply_mid, replyDmid: form.replay_dmid, replyUname: form.reply_uname,
  }
  if (opts.dryRun) return { ok: true, dry: true, preview }

  try {
    const res = await fetch(`${LIVE_API}/msg/send`, {
      method: 'POST',
      headers: {
        'user-agent': UA,
        cookie: buildCookie(cred),
        'content-type': 'application/x-www-form-urlencoded',
        referer: `https://live.bilibili.com/${realId}`,
      },
      body: new URLSearchParams(form).toString(),
    })
    if (!res.ok) return { ok: false, why: 'http-' + res.status, message: `弹幕接口 HTTP ${res.status}` }
    const j = await res.json().catch(() => null)
    if (!j || typeof j.code !== 'number') return { ok: false, why: 'bad-body', message: '弹幕接口返回的不是业务 JSON' }
    if (j.code !== 0) {
      const hints = { '-101': '账号未登录', '-111': 'csrf 校验失败（凭证过期，重跑 bili_login）', '-400': '请求错误/缺参数', 1003212: '超出长度限制（B 站弹幕限 30 字左右）', 10031: '发送频率过快（等一会再发）' }
      const human = hints[j.code] ?? ''
      return { ok: false, why: 'bili-' + j.code, message: `B站拒绝（${j.code}${j.message ? ' ' + j.message : ''}）${human ? '：' + human : ''}` }
    }
    return { ok: true, data: { code: j.code, message: j.message ?? '', msgLen: text.length, roomId: realId } }
  } catch (e) {
    return { ok: false, why: 'net', message: `网络错误：${friendlyNetError(e)}` }
  }
}
