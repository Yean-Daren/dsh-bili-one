// lib/guard.mjs — 写操作理由护栏（吸收自 dsh-bili-pond「点赞/收藏必须带理由」纪律，来源 dsh-bili-pond/src/guard.js:1-40 同语义）
// 四个写 op（triple/favorite/reply/send_dynamic）缺 reason 直接拒；带 reason 的成功调用把理由记一条 bili_note（不新建存储）。
export const GUARD_OPS = ['bili_triple', 'bili_favorite', 'bili_reply', 'bili_send_dynamic', 'bili_send_message']

export function requireReason(op, args = {}) {
  const reason = String(args.reason ?? '').trim()
  if (!reason) return { ok: false, error: `写操作需要 reason：这次为什么值得（${op}）` }
  return null
}

export function reasonNote(op, reason) {
  // action 必须显式给 write：bili_note 的默认分支是 list，少这一格就变成「读一遍手账然后丢掉」。
  // 2026-12-08 实测：{text} 无 action → {"ok":true,...,"notes":[]}，什么都没写。
  return { action: 'write', text: `[${op}] ${String(reason).trim()}` }
}
