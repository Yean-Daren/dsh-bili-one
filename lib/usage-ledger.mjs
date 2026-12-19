// lib/usage-ledger.mjs —— 用量账本 usage-log.jsonl（矩阵 :239）
// 吸收自 dsh-bili-pond index.js:2720-2747（recordUsage / readUsageToday）。
// 只记 token 用量（in / cache / out），不记钱；金额估算不在界面展示，免得把估算价当真账单。
// 数据来源：宿主/上游把一轮的 usage 经 POST /usage/record 传进来（或工具 bili_usage 记账）。
import { appendFileSync, existsSync, readFileSync } from 'node:fs'

export const USAGE_FILE_NAME = 'usage-log.jsonl'

const pad2 = (n) => String(n).padStart(2, '0')

/** 本地日历日 YYYY-MM-DD（与 pond 的 dayKey 同口径） */
export function usageDay(ts = Date.now()) {
  const d = ts instanceof Date ? ts : new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function count(v) {
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0) return 0
  return Math.floor(n)
}

/** 把外面传进来的用量收成四个非负整数 */
export function normalizeUsage(u) {
  const src = u && typeof u === 'object' ? u : {}
  return { in: count(src.in), cache: count(src.cache), out: count(src.out), steps: count(src.steps) }
}

/** 追加一行；tokens 全 0 或缺失时不写空账 */
export function recordUsage(file, u, now = Date.now()) {
  const { in: tin, cache, out, steps } = normalizeUsage(u)
  const total = tin + cache + out
  if (total <= 0) return { ok: false, skipped: true, reason: '没有 token 用量（in/cache/out 全是 0）' }
  const row = { at: new Date(now).toISOString(), day: usageDay(now), in: tin, cache, out, steps }
  try {
    // 上一次留下的内容可能没以换行收尾，直接 append 会粘成 `}{`（pond 踩过）
    let lead = ''
    if (existsSync(file)) {
      const raw = readFileSync(file, 'utf8')
      if (raw && !raw.endsWith('\n')) lead = '\n'
    }
    appendFileSync(file, lead + JSON.stringify(row) + '\n', 'utf8')
    return { ok: true, row }
  } catch (e) {
    return { ok: false, error: String(e?.message || e) }
  }
}

/** 读整本账；坏行跳过（记账失败不能拖垮读取） */
export function readUsageRows(file) {
  try {
    if (!existsSync(file)) return []
    const raw = readFileSync(file, 'utf8')
    const rows = []
    for (const line of raw.split(/\r?\n/)) {
      const s = line.trim()
      if (!s) continue
      try {
        const r = JSON.parse(s)
        if (r && typeof r === 'object' && typeof r.day === 'string') rows.push(r)
      } catch { /* 坏行跳过 */ }
    }
    return rows
  } catch { return [] }
}

/** 今天（或 now 所在日）的汇总 —— 只出 tokens，不出钱 */
export function readUsageToday(file, now = Date.now()) {
  const day = usageDay(now)
  let tin = 0, cache = 0, out = 0, steps = 0, rounds = 0
  for (const r of readUsageRows(file)) {
    if (r.day !== day) continue
    tin += count(r.in); cache += count(r.cache); out += count(r.out); steps += count(r.steps); rounds += 1
  }
  return { day, rounds, tokens: tin + cache + out, in: tin, cache, out, steps }
}

/** 按天汇总，日期倒序，留最近 days 天 */
export function readUsageHistory(file, { days = 7 } = {}) {
  const map = new Map()
  for (const r of readUsageRows(file)) {
    const d = r.day
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue
    const acc = map.get(d) || { day: d, rounds: 0, in: 0, cache: 0, out: 0, steps: 0 }
    acc.rounds += 1; acc.in += count(r.in); acc.cache += count(r.cache); acc.out += count(r.out); acc.steps += count(r.steps)
    map.set(d, acc)
  }
  const lim = Math.max(1, Math.min(366, Math.floor(Number(days)) || 7))
  return [...map.values()].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0)).slice(0, lim)
    .map((r) => ({ ...r, tokens: r.in + r.cache + r.out }))
}

/** 工厂：index.js 用 */
export function makeUsageLedger({ file, now = () => Date.now() } = {}) {
  return {
    file,
    rows: () => readUsageRows(file),
    record: (u, ts) => recordUsage(file, u, ts ?? now()),
    today: (ts) => readUsageToday(file, ts ?? now()),
    history: (n) => readUsageHistory(file, { days: n }),
  }
}
