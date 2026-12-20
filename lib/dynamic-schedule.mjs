// lib/dynamic-schedule.mjs —— 中途发动态调度（矩阵 :129）
// 吸收自 dsh-bili-subagent/index.js triggerDynamicPost：
//   · 到了 dynamicTime 之后 3 小时窗内，一天只派一次（state.dynTickDay === today 就跳）
//   · 派之前看日额度（dynamicPerDay）和最小间隔（dynamicGapMin）——跟 bili_send_dynamic 的安全闸对齐，force 也绕不过
//   · 先落 dynTickDay 再派；派失败回滚，下一个 tick 重试
// 纯函数 + 注入，边界用测试钉死。

export const DYN_GATE_NAMES = ['gate1', 'gate2', 'gate3', 'gate4', 'gate5', 'gate6']
export const DYN_WINDOW_MIN = 180

const deny = (stopAt, reason, extra = {}) => ({ go: false, stopAt, gate: DYN_GATE_NAMES[stopAt - 1], reason, ...extra })

/** 本地日期键 YYYY-MM-DD */
export function dayKeyOf(d) {
  const x = d instanceof Date ? d : new Date(d)
  const y = x.getFullYear()
  const m = String(x.getMonth() + 1).padStart(2, '0')
  const day = String(x.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** "HH:MM" → 当天分钟数；不合法返回 null */
export function parseHHMM(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s ?? '').trim())
  if (!m) return null
  const h = Number(m[1])
  const mi = Number(m[2])
  if (h > 23 || mi > 59) return null
  return h * 60 + mi
}

/** 是否落在 [start, start+windowMin) 窗口内（跨零点也算） */
export function inDynamicWindow(nowMin, startMin, windowMin = DYN_WINDOW_MIN) {
  const w = Math.max(1, Number(windowMin) || DYN_WINDOW_MIN)
  const delta = (Number(nowMin) - Number(startMin) + 1440 * 100) % 1440
  return delta < w
}

/**
 * judgeDynamicAuto({ cfg, state, now })
 *  cfg: { dynamicAutoOn, dynamicOn, dynamicTime, dynamicPerDay, dynamicGapMin }
 *  state: { dynTickDay, dynDay, dynCount, dynAt }  —— 前一个在 dynamic-state.json，后三个在主 state
 * @returns {{go:true, stopAt:0, gate:null, reason:'ok', today:string}
 *          |{go:false, stopAt:number, gate:string, reason:string}}
 */
export function judgeDynamicAuto({ cfg = {}, state = {}, now = new Date() } = {}) {
  const c = cfg || {}
  const s = state || {}
  const d = now instanceof Date ? now : new Date(now)
  const today = dayKeyOf(d)

  // 1. 调度总开关
  if (c.dynamicAutoOn !== true) return deny(1, 'disabled')
  // 2. 公开动态开关（跟 bili_send_dynamic 的闸对齐）
  if (c.dynamicOn !== true) return deny(2, 'dynamic-off')
  // 3. 时间配置
  const start = parseHHMM(c.dynamicTime)
  if (start === null) return deny(3, 'bad-time')
  // 4. 3 小时窗
  const nowMin = d.getHours() * 60 + d.getMinutes()
  if (!inDynamicWindow(nowMin, start)) {
    return deny(4, 'outside-window', { windowStart: String(c.dynamicTime), windowMin: DYN_WINDOW_MIN })
  }
  // 5. 今天已派过
  if (s.dynTickDay === today) return deny(5, 'already-fired', { today })
  // 6. 日额度 + 最小间隔
  const count = s.dynDay === today ? (s.dynCount | 0) : 0
  const perDay = Math.max(1, Number(c.dynamicPerDay) || 3)
  if (count >= perDay) return deny(6, 'quota-full', { count, perDay })
  const gapMin = Math.max(1, Number(c.dynamicGapMin) || 10)
  const lastAt = Number(s.dynAt) || 0
  if (lastAt && d.getTime() - lastAt < gapMin * 60_000) {
    return deny(6, 'gap', { until: lastAt + gapMin * 60_000 })
  }

  return { go: true, stopAt: 0, gate: null, reason: 'ok', today }
}

/** 记「今天已派过」：返回新 state（不改入参） */
export function bumpDynamicTick(state = {}, now = new Date()) {
  const s = state || {}
  return { ...s, dynTickDay: dayKeyOf(now) }
}

/** 派失败回滚：只撤今天这一笔 */
export function rollbackDynamicTick(state = {}, now = new Date()) {
  const s = state || {}
  if (s.dynTickDay !== dayKeyOf(now)) return { ...s }
  const out = { ...s }
  delete out.dynTickDay
  return out
}

/** 派给子会话的提示词 */
export function buildDynamicPrompt(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now)
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return [
    `现在是 ${hhmm}，到点发动态了。`,
    '从你最近真刷到的 B站内容里（推荐池 / 稍后再看 / 今天看过的），挑一两件真的想说的，写一条 40–80 字、像人说话的动态，带上 BV 号或出处。',
    '要发就调 bili_send_dynamic（reason 写为什么值得发，text 写正文）。',
    '被开关、写闸或额度拦住了别硬来：把拟好的草稿原样回给主人，等主人点头。',
    '今天没什么想说的就直接说「今天没发」，不编。',
  ].join('\n')
}
