/**
 * scheduler-health.mjs · 调度健康记账（换血批次4）
 * 底模：dsh-bili-whale/lib/scheduler-health.js（note 节流 + recent 环形 + tick 记账三件搬语义）。
 * 降级裁决（主人纪律：降级为准）：whale 落盘 dshHome JSON 是给多实例调度器跨进程读的；
 * bili-one 只有一个 60s tick，消费方只有本插件 /status 端点——落盘无消费方，砍掉，纯内存。
 */
export function createSchedulerHealth({ now = Date.now, log = () => {} } = {}) {
  const state = {
    startedAt: now(),
    lastTickAt: 0, // 最近一次 tick 收尾（成功或失败都算——活着最重要）
    lastOkTickAt: 0, // 最近一次成功收尾
    consecFail: 0, // 连续失败计数（≥3 时 /status 给警示语）
    lastReason: null,
    recent: [], // 环形最近 3 条事件 {at, kind, reason, error?}
  }
  const throttle = new Map()
  function note(kind, reason, error, { throttleMs = 0 } = {}) {
    state.lastReason = reason
    const key = `${kind}:${reason}`
    const last = throttle.get(key)
    if (throttleMs && last !== undefined && now() - last < throttleMs) return false
    throttle.set(key, now())
    state.recent.push({ at: now(), kind, reason, error: error ? String(error?.message ?? error).slice(0, 300) : undefined })
    state.recent = state.recent.slice(-3)
    if (error) log(`[bili-one] ${kind} · ${reason}：${error?.message ?? error}`)
    return true
  }
  return {
    state,
    started() {
      state.timersRegisteredAt = now()
    },
    /** tick 正常收尾 */
    tick() {
      state.lastTickAt = now()
      state.lastOkTickAt = now()
      if (state.consecFail) state.consecFail = 0
    },
    /** tick 抛错收尾：也算活着 */
    tickError(reason, error) {
      state.lastTickAt = now()
      state.consecFail += 1
      note('tick-error', reason, error, { throttleMs: 300_000 })
    },
    /** 非 tick 的杂项事件（登录失效等） */
    note,
    /** 给 /status 用的一句话健康度 */
    summary() {
      const ageMs = state.lastTickAt ? now() - state.lastTickAt : null
      if (!state.lastTickAt) return { status: 'starting', text: '调度器已注册，等待首次 tick' }
      if (state.consecFail >= 3) {
        return { status: 'degraded', text: `调度器连续失败 ${state.consecFail} 次（最近原因：${state.lastReason ?? '未知'}），心跳仍在`, lastTickAgeMs: ageMs }
      }
      return { status: 'ok', text: `调度器正常（最近 tick ${Math.round(ageMs / 1000)}s 前）`, lastTickAgeMs: ageMs }
    },
  }
}
