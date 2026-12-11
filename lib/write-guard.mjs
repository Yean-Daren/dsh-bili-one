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
])

/** @returns {{ write: boolean, kind: string }} */
export function normWrite(name, wantWrite, kind) {
  if (WRITE_TOOLS.has(name)) return { write: true, kind: kind || 'write' }
  if (wantWrite) throw new Error(`内部错误：${name} 不在写工具名单里，不许走写闸门`)
  return { write: false, kind: kind || 'write' }
}

export function isWriteTool(name) {
  return WRITE_TOOLS.has(name)
}
