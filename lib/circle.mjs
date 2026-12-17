/**
 * lib/circle.mjs —— 圈地自萌（只回 UP 主主动邀请的楼中楼）
 * ============================================================================
 * 参考：dsh-bili-pond/vendor/bilibili-mcp/mcp_server.py:490-695（2026-10-23 定）。
 * 规则：
 *   · 开启后绝不发新楼；
 *   · 只认视频 UP 主本人发的一级评论（owner.mid 逐条比）；
 *   · 多条鱼可以回同一个邀请，不做跨用户唯一性协调；
 *   · 同一个账号对同一个 (BV, 邀请 rpid) 只回一次（落盘 circle-log.jsonl）。
 *
 * 本模块只做判定与账本（纯函数 + 文件读写），网络与写操作留给 index.js。
 * ============================================================================
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'

export const CIRCLE_NEG = /别来|不要来|不用来|别刷|不要刷|别评论|不要评论|别回|不要回|不欢迎|禁止|滚/

export const CIRCLE_POS = [
  /(?:大肥鱼|鱼塘(?:的鱼)?)[^。！？!?\n]{0,16}(?:快来|来评论|来玩|过来|来)(?!了|过|着|没|吗)/,
  /(?:^|[\s@])(?:快来|来)[^。！？!?\n]{0,12}(?:大肥鱼|鱼塘)/,
  /(?:^|[\s@])鱼(?:快来|来)(?:评论区|楼中楼|玩)?(?!了|过|着|没|吗)(?:[\s，,。.!！?？]|$)/,
]

/**
 * 判断评论是否是对大肥鱼的邀请。否定语义优先级最高。
 * @returns {{ok: boolean, why: 'empty'|'negative'|'invite'|'not-invite'}}
 */
export function circleInviteMatch(text) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!value) return { ok: false, why: 'empty' }
  if (CIRCLE_NEG.test(value)) return { ok: false, why: 'negative' }
  if (CIRCLE_POS.some((p) => p.test(value))) return { ok: true, why: 'invite' }
  return { ok: false, why: 'not-invite' }
}

/** 把 B 站 /x/v2/reply 的原始条目（或简化条目）压成圈地用的形状 */
export function normCircleComment(raw) {
  const r = raw || {}
  const member = r.member || {}
  const content = r.content || {}
  const mid = r.mid ?? member.mid ?? 0
  const text = typeof r.content === 'string' ? r.content : (content.message ?? r.message ?? '')
  return {
    rpid: r.rpid ?? 0,
    mid: Number(mid) || 0,
    user: r.user ?? member.uname ?? '',
    content: text,
    time: Number(r.time ?? r.ctime ?? 0) || 0,
    reply_count: Number(r.reply_count ?? r.rcount ?? 0) || 0,
  }
}

/**
 * 从一级评论里挑出 UP 主本人的邀请。
 * @param {Array} comments 原始或已归一的评论
 * @param {number|string} ownerMid 视频 UP 主 mid
 * @param {{hasReplied?: (rpid: string) => boolean}} [opts]
 */
export function circlePickInvites(comments, ownerMid, { hasReplied = () => false } = {}) {
  const om = Number(ownerMid) || 0
  const out = []
  for (const raw of Array.isArray(comments) ? comments : []) {
    const c = normCircleComment(raw)
    if (!om || c.mid !== om) continue
    const m = circleInviteMatch(c.content)
    if (!m.ok) continue
    out.push({ ...c, match: m.why, already_replied: Boolean(hasReplied(c.rpid)) })
  }
  return out
}

/**
 * 回复六道拒（纯判定，不发送）。
 * 顺序对齐参考实现：新楼(rpid<=0) → 空正文 → 已回过 → 非 UP 本人 → 非邀请 → 超 7 天。
 * @returns {{ok: boolean, why?: string}}
 */
export function circleGateReply({ body, rpid, comment, ownerMid, nowSec, replied = false }) {
  const target = Number(rpid) || 0
  if (!target) return { ok: false, why: '圈地自萌拒绝新楼：rpid 必须指向 UP 邀请评论' }
  if (!String(body ?? '').trim()) return { ok: false, why: '回复正文不能为空' }
  if (replied) return { ok: false, why: '这个邀请已经回复过，跳过' }
  const om = Number(ownerMid) || 0
  if (!comment) return { ok: false, why: '目标评论不在窗口里' }
  const c = normCircleComment(comment)
  if (!om || c.mid !== om) return { ok: false, why: '目标评论不是视频 UP 主本人发的，拒绝' }
  const m = circleInviteMatch(c.content)
  if (!m.ok) return { ok: false, why: `目标评论不是邀请（${m.why}），拒绝` }
  const now = Number(nowSec) || Math.floor(Date.now() / 1000)
  if (c.time && now - c.time > 7 * 86400) return { ok: false, why: '邀请超过 7 天，按安全闸拒绝' }
  return { ok: true }
}

/** 账本：circle-log.jsonl 里是否已有成功回过的 (bvid, rpid) */
export function circleHasReplied(logFile, bvid, rpid) {
  try {
    if (!logFile || !existsSync(logFile)) return false
    const lines = readFileSync(logFile, 'utf8').split(/\r?\n/)
    for (const line of lines) {
      if (!line.trim()) continue
      try {
        const e = JSON.parse(line)
        if (e?.ok === true && String(e.bvid) === String(bvid) && String(e.rpid) === String(rpid)) return true
      } catch { /* 坏行跳过 */ }
    }
  } catch { /* 读不了当没回过：写闸另有幂等兜底 */ }
  return false
}

/** 追加一条账本（失败不抛） */
export function circleLogAppend(logFile, entry) {
  try {
    mkdirSync(dirname(logFile), { recursive: true })
    appendFileSync(logFile, JSON.stringify({ ...entry, ts: Date.now() }) + '\n', 'utf8')
  } catch { /* 账本失败不阻塞主流程 */ }
}
