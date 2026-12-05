// 评论表情清理（吸收自 dsh-bili-eyes src/emote.js tidyEmotes，2026-12-05 P12 刀3，降级版）：
// B站正文里 [doge] 这类方括号是表情码，非法的表情码会导致评论发送失败或被 B站剔除。
// 底模还有 emote 面板拉取+emotes.json 缓存（聊天场景需要表情联想）；bili-one 的评论由模型生成，
// 模型编的表情码大概率非法——按降级纪律只搬「清理」不搬「面板」：调用方不传 allowed 时全剥表情码（最保守）。
// 用法：tidyEmotes(text) 全剥；tidyEmotes(text, { allowed: ['doge', '星星眼'] }) 白名单放行。

const REGEX_EMOTE = /\[([^\[\] ]{1,30})\]/g

/**
 * 清理正文里的表情码。
 * @param {string} text 待清理文本
 * @param {{allowed?: string[], max?: number}} [opts] allowed=放行的表情名集合；max=单个表情名长度上限（默认 30）
 * @returns {string} 清理后的文本
 */
export function tidyEmotes(text, { allowed, max = 30 } = {}) {
  let t = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!t) return ''
  const allow = allowed ? new Set(allowed) : null
  // 剔除非法表情码：不传 allowed → 全剥；传了 → 只留白名单里的
  t = t.replace(REGEX_EMOTE, (m, name) =>
    allow && name.length <= max && allow.has(name) ? m : '')
  // 去掉开头孤立的表情（底模同款：评论以一串表情开头很奇怪）
  t = t.replace(/^(?:\[[^\[\]]{1,30}\]\s*)+/, '')
  // 连续重复的表情压成一个（底模同款）
  t = t.replace(/(\[[^\[\]]{1,30}\])(\s*\1)+/g, '$1')
  return t.replace(/\s{2,}/g, ' ').trim()
}
