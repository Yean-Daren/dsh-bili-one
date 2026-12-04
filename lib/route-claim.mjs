// 进程级路由守卫（照搬 dsh-bili-watch lib/route-claim.mjs，2026-12-04 v0.4.3 审计#3）：
// fiber 重放 / 多实例下，同一路径只许注册一个 handler；claim 成功才 register，
// effect dispose 时 release，否则重放后新回调跳过注册、路由永久 404。
const CLAIMED = new Set()

/** 登记一条路由：首次返回 true，重复返回 false（调用方应跳过注册）。 */
export function claimRoute(path) {
  if (CLAIMED.has(path)) return false
  CLAIMED.add(path)
  return true
}

/** 释放登记（effect dispose 时调），释放后才能重新 claim。 */
export function releaseRoute(path) {
  CLAIMED.delete(path)
}
