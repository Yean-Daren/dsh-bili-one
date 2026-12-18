/**
 * lib/comment-debt.mjs —— 评论欠账闸（矩阵 §5.2「评论欠账闸（15 分钟没发评论就禁私信）」）
 *
 * 语义照抄参考 dsh-bili-subagent/index.js：
 *   - 轮次开始（:1138）：`if (commentOn) pendingComment = { at: Date.now() }` —— 这轮欠一条评论
 *   - 评论调过（:1426）：`pendingComment = null` —— 发过（无论成败）就不再卡私信（不会锁死）
 *   - 发私信（:1489）：欠账未满 15 分钟 → 硬拦；**故意不看 force**（模型会习惯性带 force:true 绕过）
 *
 * 纯逻辑模块：时钟注入、不读配置不落盘；接线在 index.js（bili_scan 记欠、bili_reply 清、bili_send_message 拦）。
 */

export const DEBT_WINDOW_MS = 15 * 60 * 1000

/**
 * 这一轮「该发评论」吗？参考同式：autoComment 开着 + 有 @ 对象 + 投递不是 only。
 * 注意 dmMode === 'off' 时也照样记欠 —— 与参考一致：off 只挡「没 force 的私信」，
 * 欠账闸独立于投递闸，force 也绕不过它。
 * @param {object} cfg
 * @returns {boolean}
 */
export function commentOn(cfg) {
  return Boolean(cfg && cfg.autoComment && cfg.mentionName && cfg.dmMode !== 'only')
}

/**
 * @param {{ now?: () => number, windowMs?: number }} [opts]
 */
export function makeCommentDebt({ now = Date.now, windowMs = DEBT_WINDOW_MS } = {}) {
  /** @type {{ at: number } | null} */
  let pending = null
  return {
    /** 轮次开始记账：已欠着就不续期（同一轮里多次记账不把窗口往后推） */
    owe() {
      if (!pending) pending = { at: now() }
      return pending
    },
    /** 调过 bili_reply 就清账（成败都算） */
    settle() { pending = null },
    /** 当前欠着的那笔；null = 不欠 */
    pending() { return pending },
    /**
     * 私信闸：欠账未过期 → 返回 { blocked:true, ageMs, remainMs, hint }；否则 null。
     * 过期自动作废（返回 null 并清账）。
     */
    block() {
      if (!pending) return null
      const ageMs = Math.max(0, now() - pending.at)
      if (ageMs >= windowMs) { pending = null; return null }
      const remainMs = windowMs - ageMs
      return {
        blocked: true,
        ageMs,
        remainMs,
        hint: '这一轮还没发评论：先调 bili_reply 在视频下留一条简短评论 @ 一下（设置里已经开着，直接发、不用 force），发完再回来发私信。',
      }
    },
  }
}
