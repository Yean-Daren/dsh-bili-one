/**
 * 「结果不明」锁死不可重试（矩阵 :361）
 *
 * 参考 dsh-bili-humanism/lib/writer.mjs：写请求「发出去了但没拿到回执」时不能当失败处理 ——
 * 它可能已经生效（硬币就花了）。这里把判定收成纯函数，给 runTriple 记账与拦截共用。
 */

export const WRITE_RESULT_UNKNOWN = 'WRITE_RESULT_UNKNOWN'

/** 网络抖动 / 超时类错误：结果未知 */
export const UNCERTAIN_RE =
  /timeout|timed out|ECONNRESET|ECONNREFUSED|EPIPE|EAI_AGAIN|ETIMEDOUT|socket hang up|fetch failed|超时|网络/i

export function isUncertain(why) {
  return UNCERTAIN_RE.test(String(why ?? ''))
}

/** uncertainWrites 的键：`bvid:mode` */
export function uncertainKey(bvid, mode) {
  return `${bvid}:${mode}`
}

/** 状态里每条 runnable 动作是否被「结果不明」锁住 */
export function lockedModes(state, bvid, modes) {
  const unk = state?.uncertainWrites
  if (!unk || typeof unk !== 'object') return []
  return (modes || []).filter((m) => Object.prototype.hasOwnProperty.call(unk, uncertainKey(bvid, m)))
}

/** 授权文件是否允许重发一次（allowUncertainRetry=true、未过期、额度未用完） */
export function grantLive(grant, now) {
  if (!grant || grant.allowUncertainRetry !== true) return false
  const exp = grant.expiresAt ? Date.parse(grant.expiresAt) : NaN
  if (grant.expiresAt && !(exp > now)) return false
  const max = Number(grant.max || 0)
  const used = Number(grant.used || 0)
  return used < max
}
