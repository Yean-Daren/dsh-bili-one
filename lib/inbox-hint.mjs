// lib/inbox-hint.mjs —— 矩阵 §4.3「收件箱提示后缀 inboxHint()」(:199)
//
// 参考实现 dsh-bili-eyes/src/index.js:269-276：
//   const inboxHint = () => {
//     if (!cfg.inboxOn || gateKind(cfg) !== 'builtin') return ''
//     const n = loadInbox().items.filter(x => x.status === 'new').length
//     return n ? `\n\n（B站收件箱有 ${n} 条新消息，有空用 bili_inbox 看看）` : ''
//   }
// 尾巴补在工具回话后面，让模型顺手看见「还有 N 条没看」。
//
// bili-one 这边没有 loadInbox 的本地消息队列，未读数落在 paths.state 的
// `inboxLastUnread`（inboxTick 每次检查后写入，与 inboxWatchOn 同源）。
// 这里只做纯函数拼后缀，不读文件不发请求——接线在 index.js 的输出 render 处。

/**
 * @param {object} state   读自 paths.state 的状态对象（用 inboxLastUnread）
 * @param {object} [opts]  { inboxOn?: boolean } 开关，false 时返回空串
 * @returns {string} 空串表示不加提示（开关关 / 没有未读 / 数字不合法）
 */
export function inboxHint(state, opts = {}) {
  if (opts.inboxOn === false) return ''
  const n = Number(state?.inboxLastUnread ?? 0)
  if (!Number.isFinite(n) || n <= 0) return ''
  const shown = Math.floor(n)
  return `\n\n（B站收件箱有 ${shown} 条新消息，有空用 bili_inbox 看看）`
}

/** 从一次 tool 输出里摘出要拼后缀的文本：字符串原样，对象走 JSON 美化（与 index.js render 一致） */
export function renderWithHint(value, hint) {
  const body = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  return hint ? body + hint : body
}
