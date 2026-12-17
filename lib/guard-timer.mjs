/**
 * lib/guard-timer.mjs —— 守护定时器（矩阵 §5.2「守护定时器（60s 跳 + pollMs 节流）」）
 * ============================================================================
 * 吸收自 dsh-bili-pond index.js:2668-2704：
 *   · 外层用 60 秒一跳去「看时间到没到」，而不是直接把间隔设成 pollMs
 *     —— 设置页改「几分钟扫一次」时不用重启宿主就生效；
 *   · 内层 guardTick 自己判：busy 就不重入；now - lastRunAt < pollMs 就跳过；
 *     到点先记 lastRunAt 再干活（失败也记，避免出错时每 60 秒狂打）；
 *   · 抢到这一跳后如果 job 返回 {skip: true} 之类由调用方自己决定。
 * 注入 now()，测试不碰真实时钟。
 * ============================================================================
 */

/**
 * @param {object} o
 * @param {number} o.pollMs    两次真正执行之间至少间隔多少毫秒
 * @param {() => any|Promise<any>} o.job  真正要干的事
 * @param {() => number} [o.now]
 * @returns {{ tick: () => Promise<{ran: boolean, why?: string, result?: any, error?: string}>, stats: () => {lastRunAt: number, runs: number, busy: boolean}, reset: () => void }}
 */
export function makeGuardTimer({ pollMs, job, now = () => Date.now() } = {}) {
  const interval = Math.max(0, Number(pollMs) || 0)
  let lastRunAt = 0 // 0 = 从未跑过：第一次 tick 就到点
  let runs = 0
  let busy = false

  async function tick() {
    if (busy) return { ran: false, why: 'busy' }
    const t = now()
    if (lastRunAt && t - lastRunAt < interval) return { ran: false, why: 'not-due' }
    busy = true
    lastRunAt = t
    runs += 1
    try {
      const result = await job()
      return { ran: true, result }
    } catch (e) {
      return { ran: true, error: String(e?.message ?? e) }
    } finally {
      busy = false
    }
  }

  return {
    tick,
    stats: () => ({ lastRunAt, runs, busy }),
    reset: () => { lastRunAt = 0; runs = 0; busy = false },
  }
}

/** 默认外层节拍：60 秒一跳（与参考实现一致；调用方自己决定传什么） */
export const GUARD_TICK_MS = 60_000

/**
 * 解析环境变量 BILI_GUARD_POLL_MIN（分钟，>0 才启用守护定时器）；
 * 返回毫秒 pollMs，未启用返回 0。
 */
export function parseGuardPollMs(raw) {
  const min = Number(raw)
  if (!Number.isFinite(min) || min <= 0) return 0
  return Math.round(min * 60_000)
}
