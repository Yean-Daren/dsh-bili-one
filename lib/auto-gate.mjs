/**
 * lib/auto-gate.mjs —— 五级闸门自动调度（矩阵 :211）
 *
 * 参考 dsh-bili-pond index.js:2087-2196 的 tick：自动跑一轮之前要依次过五道闸，
 * 任何一道不过就停在那道闸上（不记错误、不重试，下一跳再看）。
 *
 * 闸序（有先后，前面的闸有决定权）：
 *   1. 总开关     cfg.enabled !== true             → gate1 disabled
 *   2. 模式/窗口  autoMode manual / valley 不在窗口  → gate2 manual | outside-window
 *   3. 日配额     state 今日 count >= perDay       → gate3 daily-quota
 *   4. 最小间隔   now - lastRunAt < gapMin 分钟     → gate4 gap
 *   5. 退避重试   now < state.retryAfter           → gate5 retry-after
 *
 * 纯函数、无 IO：cfg/state/now 都由调用方传入，测试可直接钉死边界。
 */

/** 五道闸的名字（给诊断/日志用，下标即闸序 1..5） */
export const GATE_NAMES = ['gate1', 'gate2', 'gate3', 'gate4', 'gate5'];

const deny = (stopAt, reason, extra = {}) => ({ go: false, stopAt, gate: GATE_NAMES[stopAt - 1], reason, ...extra })
const pass = () => ({ go: true, stopAt: 0, gate: null, reason: 'ok' })

/**
 * 依次过五道闸，返回第一道拦住的闸。
 * @param {{
 *   cfg: { enabled?: boolean, autoMode?: string, perDay?: number, gapMin?: number },
 *   state: { day?: string, count?: number, lastRunAt?: number, retryAfter?: number },
 *   now: number,            // 毫秒时间戳
 *   today: string,          // 今天日期键（dayKey()）
 *   inValleyNow: boolean,   // 当前是否在谷时窗口内
 * }} p
 * @returns {{ go: true, stopAt: 0, gate: null, reason: 'ok' }
 *   | { go: false, stopAt: 1|2|3|4|5, gate: string, reason: string, until?: number }}
 */
export function judgeAutoGate({ cfg, state, now, today, inValleyNow }) {
  const c = cfg || {}
  const s = state || {}

  // 1. 总开关
  if (c.enabled !== true) return deny(1, 'disabled')

  // 2. 模式 / 谷时窗口：manual 永不自动跑；valley 只在窗口内；always 全天
  if (c.autoMode === 'manual') return deny(2, 'manual')
  if (c.autoMode === 'valley' && !inValleyNow) return deny(2, 'outside-window')

  // 3. 日配额（跨天自动归零：state.day 不是今天 → count 当 0）
  const count = s.day === today ? s.count | 0 : 0
  const perDay = c.perDay | 0
  if (perDay <= 0 || count >= perDay) return deny(3, 'daily-quota', { count, perDay })

  // 4. 最小间隔
  const gapMin = c.gapMin | 0
  if (s.lastRunAt && now - s.lastRunAt < gapMin * 60_000) {
    return deny(4, 'gap', { until: s.lastRunAt + gapMin * 60_000 })
  }

  // 5. 退避重试（风控/失败后的 retryAfter）
  if (s.retryAfter && now < s.retryAfter) return deny(5, 'retry-after', { until: s.retryAfter })

  return pass()
}

/**
 * 给诊断用的一句话（不参与判定）。
 * @param {ReturnType<typeof judgeAutoGate>} gate
 */
export function gateSummary(gate) {
  if (!gate) return '未判定'
  if (gate.go) return '五级闸门全过，可自动跑'
  const label = {
    disabled: '总开关关着',
    manual: '手动模式（不自动跑）',
    'outside-window': '不在谷时窗口内',
    'daily-quota': `今日配额已用完（${gate.count ?? '?'}/${gate.perDay ?? '?'}）`,
    gap: '距上一轮不足最小间隔',
    'retry-after': '退避中，等 retryAfter 到点',
  }[gate.reason] || gate.reason
  return `停在 ${gate.gate}：${label}`
}
