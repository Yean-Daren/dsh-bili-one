/**
 * 写工具门卫（P0 安全治理）
 *
 * 以前是 fail-open：每个 op 各自记得在调用时传 `{ write: true }`，
 * 漏一个就整条绕开幂等、日/时预算、最小间隔三道闸（实测 bili_live_request 就漏了）。
 *
 * 现在反过来 fail-closed：
 *  1. 名单内的工具，不论调用方传没传 write，一律强制走写闸门；
 *  2. 名单外的工具若要求 write，直接抛错——不静默放行，逼调用方回来登记。
 *
 * bili_note 是本地手账（写自己的 jsonl），不碰 B 站，故不在名单里。
 */

export const WRITE_TOOLS = new Set([
  'bili_reply',
  'bili_del_reply',
  'bili_like_comment',
  'bili_user_follow',
  'bili_triple',
  'bili_fav_create',
  'bili_fav_deal',
  'bili_send_message',
  'bili_send_dynamic',
  'bili_live_send',
  'bili_live_allow',
  'bili_live_request',
  'bili_live_watch_start',
  'bili_live_watch_stop',
  'bili_live_audio_start',
  'bili_live_audio_stop',
  'bili_cookie_refresh',
])

/**
 * 名单内工具里，有些格是「同一格既有写也有读」——按 action 分开备案。
 * 不登记就会踩这个坑：bili_live_allow 因 add/remove 被整格判写，于是 action=list
 * 这种纯读也过写闸 + 幂等指纹，同一个 list 调第二次直接被「相同操作已经发过一遍了」拒掉
 * （2026-12-12 探活实测，bili_live_allow list 第二次必失败）。
 */
export const READ_ACTIONS = {
  bili_live_allow: ['list'],
}

/** @returns {{ write: boolean, kind: string }} */
export function normWrite(name, wantWrite, kind, args) {
  if (WRITE_TOOLS.has(name)) {
    const readOnly = READ_ACTIONS[name]
    const act = args && typeof args === 'object' ? String(args.action ?? '').trim() : ''
    if (readOnly && act && readOnly.includes(act)) return { write: false, kind: kind || 'write' }
    return { write: true, kind: kind || 'write' }
  }
  if (wantWrite) throw new Error(`内部错误：${name} 不在写工具名单里，不许走写闸门`)
  return { write: false, kind: kind || 'write' }
}

export function isWriteTool(name) {
  return WRITE_TOOLS.has(name)
}

// ── 跨进程协议版本 ────────────────────────────────────────────────────────
// 写闸的判据全在本进程里算，但调用方可能是子进程（live_mcp、tool-probe、smoke）。
// 版本不一致时「谁该过闸」两边理解不同，后果是漏拦——宁可拒，也不猜。
export const PROTOCOL_VERSION = 1

/**
 * @param {{ protocol?: number, from?: string }} env
 *   同进程调用（from 缺省）不校验；跨进程必须显式报版本，且必须相等。
 */
export function assertProtocol(env = {}) {
  const from = String(env?.from ?? 'inproc')
  if (from === 'inproc') return
  const got = env?.protocol
  if (got === undefined || got === null) {
    throw new Error(`跨进程写闸没报协议版本（from=${from}）：按当前版本 v${PROTOCOL_VERSION} 传 { protocol }`)
  }
  if (Number(got) !== PROTOCOL_VERSION) {
    throw new Error(`写闸协议版本不符：调用方 v${got}，本进程 v${PROTOCOL_VERSION}（升级后要两边一起改）`)
  }
}

// ── 通道白名单 ────────────────────────────────────────────────────────────
// 「写」不是一个泛概念：评论、动态、私信、直播、收藏各有各的风控与额度。
// 新写工具必须先在下面认领一个通道，认领不到就不许出生——
// 否则它只是「名单里的一个名字」，出事时没人说得清它归哪个闸管。
export const CHANNELS = {
  bili_reply: 'comment',
  bili_del_reply: 'comment',
  bili_like_comment: 'comment',
  bili_user_follow: 'relation',
  bili_triple: 'comment',
  bili_fav_create: 'fav',
  bili_fav_deal: 'fav',
  bili_send_message: 'dm',
  bili_send_dynamic: 'dynamic',
  bili_live_send: 'live',
  bili_live_allow: 'live',
  bili_live_request: 'live',
  bili_live_watch_start: 'live',
  bili_live_watch_stop: 'live',
  bili_live_audio_start: 'live',
  bili_live_audio_stop: 'live',
  bili_cookie_refresh: 'account',
}

export const CHANNEL_KINDS = new Set(['comment', 'fav', 'dm', 'dynamic', 'live', 'relation', 'account'])

/** @returns {string} 该写工具所属通道；认领不到就抛（fail-closed） */
export function channelOf(name) {
  const ch = CHANNELS[name]
  if (!ch) throw new Error(`内部错误：写工具 ${name} 没在 write-guard 里认领通道，不许走写闸门`)
  if (!CHANNEL_KINDS.has(ch)) throw new Error(`内部错误：${name} 认领的通道 ${ch} 不在白名单里`)
  return ch
}

/** 名单与通道表必须一一对应——加了写工具忘了认领通道，这里就炸。 */
export function auditChannels() {
  const noChannel = [...WRITE_TOOLS].filter((t) => !CHANNELS[t])
  const orphan = Object.keys(CHANNELS).filter((t) => !WRITE_TOOLS.has(t))
  return { ok: noChannel.length === 0 && orphan.length === 0, noChannel, orphan }
}
