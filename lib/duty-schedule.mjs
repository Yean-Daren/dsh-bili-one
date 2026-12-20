// lib/duty-schedule.mjs —— 值班自动调度 + 统一安全入口（矩阵 :210）
// 吸收自 dsh-bili-pond index.js:2065-2196：
//   · runDutySafe(why)：先预检能不能跑，不过就不跑；预检自己出错 -> 不拦，照常跑；
//     任何异常都兜住，只返回 {started:false}，绝不外抛（timer 回调里抛错会杀宿主，2026-10-14 事故）。
//   · 三个入口（手动 POST /duty/run、60s 自动 tick、守护守卫）全走同一个 safe 入口。
//   · 自动 tick 的闸序：dutyAuto 总开关 -> 今日配额(dutyPerDayMax) -> 今日轮数(dutyRunsPerDay)
//     -> 最小间隔(dutyGapMin) -> 谷时窗口(dutyValleyOnly: noon 只排一轮 / night 照间隔)。
// 纯函数 + 注入，方便测试钉死边界。

export const DUTY_GATE_NAMES = ['gate1', 'gate2', 'gate3', 'gate4', 'gate5']

const deny = (stopAt, reason, extra = {}) => ({ go: false, stopAt, gate: DUTY_GATE_NAMES[stopAt - 1], reason, ...extra })

/** 分钟数 → 是否落在 [start,end)（end<=start 视为跨零点） */
export function inDutyWindow(min, start, end) {
  if (end <= start) return min >= start || min < end
  return min >= start && min < end
}

export const DUTY_WINDOWS = {
  noon: { start: 12 * 60, end: 14 * 60 },
  night: { start: 18 * 60, end: 9 * 60 }, // 跨零点
}

/** 本地日期键 YYYY-MM-DD */
export function dayKeyOf(d) {
  const x = d instanceof Date ? d : new Date(d)
  const y = x.getFullYear()
  const m = String(x.getMonth() + 1).padStart(2, '0')
  const day = String(x.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/**
 * judgeDutyAuto({ cfg, state, now, today, pickedToday })
 *  cfg: { dutyAuto, dutyPerDayMax, dutyRunsPerDay, dutyGapMin, dutyValleyOnly, dutyNoon, dutyNight }
 *  state: { day, count, lastRunAt, windows: { 'YYYY-MM-DD:noon': true } }
 *  now: Date | number(ms)
 *  today: dayKey
 *  pickedToday: 今日已挑条数（0=没这数据 -> 不拦）
 * @returns {{go:true, stopAt:0, gate:null, reason:'ok', why:string, windowKey?:string}
 *          |{go:false, stopAt:number, gate:string, reason:string}}
 */
export function judgeDutyAuto({ cfg = {}, state = {}, now = new Date(), today = '', pickedToday = 0 } = {}) {
  const c = cfg || {}
  const s = state || {}
  const d = now instanceof Date ? now : new Date(now)
  const ms = d.getTime()

  // 1. 总开关
  if (c.dutyAuto !== true) return deny(1, 'disabled')

  // 2. 今日配额（挑满就不再派值班）
  const dayMax = Number(c.dutyPerDayMax) || 0
  if (dayMax > 0 && Number(pickedToday) >= dayMax) {
    return deny(2, 'picked-full', { pickedToday: Number(pickedToday), dayMax })
  }

  // 3. 今日轮数
  const count = s.day === today ? (s.count | 0) : 0
  const runsMax = Number(c.dutyRunsPerDay) || 0
  if (runsMax > 0 && count >= runsMax) return deny(3, 'runs-full', { count, runsMax })

  // 4. 最小间隔
  const gapMin = Math.max(15, Number(c.dutyGapMin) || 60)
  const lastAt = Number(s.lastRunAt) || 0
  if (lastAt && ms - lastAt < gapMin * 60_000) {
    return deny(4, 'gap', { until: lastAt + gapMin * 60_000 })
  }

  // 5. 谷时窗口（可选）
  if (c.dutyValleyOnly === true) {
    const min = d.getHours() * 60 + d.getMinutes()
    const noonOn = c.dutyNoon !== false
    const nightOn = c.dutyNight !== false
    const inNoon = noonOn && inDutyWindow(min, DUTY_WINDOWS.noon.start, DUTY_WINDOWS.noon.end)
    const inNight = nightOn && inDutyWindow(min, DUTY_WINDOWS.night.start, DUTY_WINDOWS.night.end)
    if (inNoon) {
      const noonKey = `${today}:noon`
      if (s.windows && s.windows[noonKey]) return deny(5, 'noon-done')
      return { go: true, stopAt: 0, gate: null, reason: 'ok', why: 'window:noon', windowKey: noonKey }
    }
    if (inNight) return { go: true, stopAt: 0, gate: null, reason: 'ok', why: 'auto:night' }
    return deny(5, 'outside-window')
  }

  return { go: true, stopAt: 0, gate: null, reason: 'ok', why: 'auto' }
}

/** 记一轮：返回新 state（不改入参） */
export function bumpDutyState(state = {}, now = new Date(), why = 'auto', extra = {}) {
  const d = now instanceof Date ? now : new Date(now)
  const s = state || {}
  const today = dayKeyOf(d)
  const count = (s.day === today ? (s.count | 0) : 0) + 1
  return {
    ...s,
    day: today,
    count,
    lastRunAt: d.getTime(),
    lastWhy: why,
    windows: extra.windowKey ? { ...(s.windows || {}), [extra.windowKey]: true } : (s.windows || {}),
  }
}

/** 回滚一轮计数（没跑成时把 count 退回，下次重试） */
export function rollbackDutyState(state = {}, now = new Date(), extra = {}) {
  const d = now instanceof Date ? now : new Date(now)
  const s = state || {}
  const today = dayKeyOf(d)
  const out = { ...s, count: Math.max(0, (s.day === today ? (s.count | 0) : 0) - 1) }
  if (extra.windowKey && out.windows) {
    const w = { ...out.windows }
    delete w[extra.windowKey]
    out.windows = w
  }
  return out
}

/**
 * makeDutySafe({ runner, precheck, log }) → { run(why) }
 *   runner.run(why) 可同步/异步；成功返回其原值；失败统一归一化为 {started:false, ok:false, why, error}。
 */
export function makeDutySafe({ runner, precheck = null, log = () => {} } = {}) {
  return {
    async run(why = 'manual') {
      const w = String(why || 'manual')
      try {
        if (typeof precheck === 'function') {
          let chk
          try { chk = await precheck(w) } catch (e) {
            log(`值班预检出错（不拦，照常跑）：${e?.message ?? e}`)
            chk = { ok: true, unchecked: true }
          }
          if (chk && chk.ok === false) {
            const error = String(chk.error || '值班预检没过')
            log(`这一轮没跑：${error}`)
            return { started: false, ok: false, why: w, error }
          }
          if (chk && chk.warn) log(chk.warn)
        }
        const r = await runner.run(w)
        if (r && r.ok !== false) return r
        const error = String(r?.error || r?.hint || (r?.busy ? '上一轮值班还没跑完' : '值班没起来'))
        return { ...(r || {}), started: false, ok: false, why: w, error }
      } catch (e) {
        const error = String(e?.message ?? e)
        log(`值班出错（已兜住）：${error}`)
        return { started: false, ok: false, why: w, error }
      }
    },
  }
}
