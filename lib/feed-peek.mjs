/**
 * lib/feed-peek.mjs —— 片单缓存 SWR（stale-while-revalidate）peek（矩阵 :274 / 吸收自 jar /feed?peek=1）
 * ============================================================================
 * 语义：
 *   - peek=false：直接走 rebuild()（阻塞，拿到新结果）。
 *   - peek=true 且有缓存：立刻回缓存（cached:true, stale），后台按三档判定触发重建
 *     （同一时刻只跑一个 inflight 重建，不重复打 B 站）；没缓存就阻塞 rebuild()。
 *   - 重建失败只回调 onError，不抛、不影响已回出的缓存。
 *
 * 纯逻辑 + 注入 I/O：readCache/loadState/explain/rebuild/now 都可注入，测试不碰真实文件与网络。
 */
export function makeFeedPeek({ readCache, loadState, explain, rebuild, now = () => Date.now(), onError } = {}) {
  let inflight = null

  const getInflight = () => inflight

  async function get(args = {}) {
    const peek = args.peek === true || args.peek === '1' || args.peek === 'true'
    const cached = typeof readCache === 'function' ? readCache() : null
    if (!peek || !cached) {
      return rebuild(args)
    }
    const state = typeof loadState === 'function' ? (loadState() || {}) : {}
    const plan = typeof explain === 'function'
      ? explain({ ...state, now: now(), opened: true })
      : { action: 'none', reason: 'none' }
    const stale = plan.action !== 'none'
    let revalidating = Boolean(inflight)
    if (stale && !inflight) {
      revalidating = true
      inflight = Promise.resolve()
        .then(() => rebuild({ ...args, refresh: true }))
        .catch((e) => { if (typeof onError === 'function') onError(e) })
        .finally(() => { inflight = null })
    }
    const ageMs = cached.ts ? Math.max(0, now() - cached.ts) : null
    return {
      ...(cached.result && typeof cached.result === 'object' ? cached.result : {}),
      cached: true,
      stale,
      cacheAgeMs: ageMs,
      revalidating,
      refresh: { action: plan.action, reason: plan.reason },
    }
  }

  return { get, getInflight }
}
