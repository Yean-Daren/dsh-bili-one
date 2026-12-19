// lib/usage-cost.mjs —— 记账（矩阵 :281）峰谷单价 + 节假日日历
// 吸收自 dsh-bili-jar lib/usage.mjs:15-100（isPeak / priceNow / costOf + HOLIDAYS）。
// 规则（官方，2026-10-10 核对）：北京时间周一至周五 09:00–12:00、14:00–18:00 为峰；
// 其余（周末、法定节假日、晚间）为谷，全部半价。本机时间不参与判断——一律换算成 UTC+8。
// 单价（元 / 百万 token，峰时）：缓存命中 0.04、未命中 2、输出 8；谷时 ×0.5。
// 只做估算，不是账单。

/** 北京时间固定 UTC+8，没有夏令时 */
export const BJ_OFFSET_MS = 8 * 3600 * 1000

/** 峰时价格（元 / 百万 token） */
export const PEAK_PRICE = { cacheHit: 0.04, cacheMiss: 2, output: 8 }

/** 2026 年落在周一到周五的法定节假日（周末本来就整天算谷时） */
export const HOLIDAYS = new Set([
  '2026-01-01', '2026-01-02',
  '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20', '2026-02-23',
  '2026-04-06',
  '2026-05-01', '2026-05-04', '2026-05-05',
  '2026-06-19',
  '2026-09-25',
  '2026-10-01', '2026-10-02', '2026-10-05', '2026-10-06', '2026-10-07',
])

/** 节假日日历覆盖到哪年（没覆盖的按「工作日即峰时」估算） */
export const CALENDAR_YEARS = new Set([2026])

const pad2 = (n) => String(n).padStart(2, '0')

/** 拆北京时间日历字段（ts 毫秒） */
export function beijingParts(ts = Date.now()) {
  const d = new Date(Number(ts) + BJ_OFFSET_MS)
  if (Number.isNaN(d.getTime())) return null
  const y = d.getUTCFullYear()
  const m = d.getUTCMonth() + 1
  const day = d.getUTCDate()
  return {
    year: y,
    weekday: d.getUTCDay(),
    minuteOfDay: d.getUTCHours() * 60 + d.getUTCMinutes(),
    dateKey: `${y}-${pad2(m)}-${pad2(day)}`,
  }
}

/** 这一天是不是覆盖内的法定节假日 */
export function isHoliday(ts = Date.now()) {
  const b = beijingParts(ts)
  return Boolean(b && HOLIDAYS.has(b.dateKey))
}

/** 这一刻是不是峰时（北京时间周一至周五 09:00–12:00、14:00–18:00，非节假日） */
export function isPeak(ts = Date.now()) {
  const b = beijingParts(ts)
  if (!b) return false
  if (b.weekday === 0 || b.weekday === 6) return false
  if (HOLIDAYS.has(b.dateKey)) return false
  return (b.minuteOfDay >= 9 * 60 && b.minuteOfDay < 12 * 60)
    || (b.minuteOfDay >= 14 * 60 && b.minuteOfDay < 18 * 60)
}

/** 当前时段：'peak' | 'off-peak'，以及对应的单价（元 / 百万 token） */
export function priceAt(ts = Date.now()) {
  const peak = isPeak(ts)
  const f = peak ? 1 : 0.5
  return {
    period: peak ? 'peak' : 'off-peak',
    discount: peak ? 1 : 0.5,
    unit: {
      cacheHit: PEAK_PRICE.cacheHit * f,
      cacheMiss: PEAK_PRICE.cacheMiss * f,
      output: PEAK_PRICE.output * f,
    },
    calendarYear: beijingParts(ts)?.year ?? null,
    calendarCovered: CALENDAR_YEARS.has(beijingParts(ts)?.year),
  }
}

const tok = (v) => {
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0) return 0
  return n
}

/**
 * 一次用量的估算成本（元）。账本字段口径：in=未命中缓存的输入、cache=缓存命中、out=输出。
 * @param {{in?:number, cache?:number, out?:number}} u
 * @param {number} ts 该笔用量发生的时刻（毫秒）
 */
export function costOf(u = {}, ts = Date.now()) {
  const tin = tok(u.in)
  const cache = tok(u.cache)
  const out = tok(u.out)
  const f = isPeak(ts) ? 1 : 0.5
  const yuan = ((tin * PEAK_PRICE.cacheMiss + cache * PEAK_PRICE.cacheHit + out * PEAK_PRICE.output) / 1e6) * f
  return Math.round(yuan * 1e6) / 1e6
}

/** 单行账目的成本（读 row.at；没有 at 的旧行按 row.day 当天正午估，坏日期记 0） */
export function costOfRow(row = {}) {
  const ts = Date.parse(row?.at)
  if (Number.isFinite(ts)) return costOf(row, ts)
  if (typeof row?.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.day)) {
    const t2 = Date.parse(row.day + 'T12:00:00+08:00')
    if (Number.isFinite(t2)) return costOf(row, t2)
  }
  return 0
}

/**
 * 对账本行做成本汇总：按天（row.day）合计 + 总计。
 * @param {Array} rows readUsageRows 读出来的行
 * @param {{days?: number}} [opts]
 */
export function summarizeUsageCost(rows = [], { days = 7 } = {}) {
  const map = new Map()
  let total = 0
  for (const r of Array.isArray(rows) ? rows : []) {
    const day = typeof r?.day === 'string' ? r.day : ''
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue
    const c = costOfRow(r)
    const acc = map.get(day) || { day, cost: 0, rounds: 0 }
    acc.cost = Math.round((acc.cost + c) * 1e6) / 1e6
    acc.rounds += 1
    map.set(day, acc)
    total += c
  }
  const lim = Math.max(1, Math.min(366, Math.floor(Number(days)) || 7))
  const byDay = [...map.values()].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0)).slice(0, lim)
  return { days: lim, byDay, total: Math.round(total * 1e6) / 1e6, currency: 'CNY', estimate: true }
}
