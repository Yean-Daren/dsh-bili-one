/**
 * lib/refresh.mjs —— 三档刷新（吸收自 dsh-bili-jar docs/ups-and-refresh.md §2）
 * ============================================================================
 * 纯逻辑：判定 + 状态推进。I/O 只在 load/save 两个小函数和缓存读写里，方便测试时传假文件。
 *
 * 判定顺序（按契约原文）：
 *   1) !fullAt 或 now - fullAt >= 24h        → 'full'
 *   2) opened && now - probedAt >= 3h        → 'probe'
 *   3) now - probedAt >= 6h                  → 'probe'
 *   4) 否则                                  → 'none'
 *
 * 触发同时清零：调用方在真正启动探测/重建时把 probedAt = now；全量时再 fullAt = now。
 * 状态落盘：refresh.json `{probedAt, fullAt}`（毫秒时间戳）。
 * ============================================================================
 */
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export const OPEN_AFTER_MS = 3 * 3600e3   // 打开面板，距上次探测 ≥3h 才探
export const AUTO_AFTER_MS = 6 * 3600e3   // 不管开不开，≥6h 自动探
export const FULL_AFTER_MS = 24 * 3600e3  // ≥24h 直接全量重建

/**
 * 三档判断。
 * @param {{now?:number, probedAt?:number, fullAt?:number, opened?:boolean}} s
 * @returns {'full'|'probe'|'none'}
 */
export function decideRefresh(s = {}) {
  const now = Number(s.now ?? Date.now())
  const probedAt = Number(s.probedAt) || 0
  const fullAt = Number(s.fullAt) || 0
  if (!fullAt || now - fullAt >= FULL_AFTER_MS) return 'full'
  if (s.opened && now - probedAt >= OPEN_AFTER_MS) return 'probe'
  if (now - probedAt >= AUTO_AFTER_MS) return 'probe'
  return 'none'
}

/**
 * 带原因的判定（日志/返回体用）：reason ∈ cold | age | open | auto | none
 * @returns {{action:'full'|'probe'|'none', reason:string}}
 */
export function explainRefresh(s = {}) {
  const action = decideRefresh(s)
  const fullAt = Number(s.fullAt) || 0
  const probedAt = Number(s.probedAt) || 0
  const now = Number(s.now ?? Date.now())
  let reason = 'none'
  if (action === 'full') reason = !fullAt ? 'cold' : 'age'
  else if (action === 'probe') reason = s.opened && now - probedAt >= OPEN_AFTER_MS ? 'open' : 'auto'
  return { action, reason }
}

/**
 * 推进状态（“触发同时清零”）。不改入参。
 * @param {{probedAt?:number, fullAt?:number}} state
 * @param {'full'|'probe'|'none'} action
 * @param {number} now
 */
export function applyRefresh(state = {}, action, now = Date.now()) {
  const base = { probedAt: Number(state?.probedAt) || 0, fullAt: Number(state?.fullAt) || 0 }
  if (action === 'full') return { probedAt: now, fullAt: now }
  if (action === 'probe') return { probedAt: now, fullAt: base.fullAt }
  return base
}

/** 读 refresh.json；缺文件/坏 JSON 一律返回冷态 {probedAt:0, fullAt:0} */
export function loadRefreshState(file) {
  try {
    const j = JSON.parse(readFileSync(file, 'utf8'))
    return { probedAt: Number(j?.probedAt) || 0, fullAt: Number(j?.fullAt) || 0 }
  } catch { return { probedAt: 0, fullAt: 0 } }
}

/** 原子写（tmp + rename）；失败返回 false 不抛（写盘失败不该砸主流程） */
export function saveRefreshState(file, state) {
  try {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = file + '.tmp-' + process.pid
    writeFileSync(tmp, JSON.stringify({ probedAt: Number(state?.probedAt) || 0, fullAt: Number(state?.fullAt) || 0 }))
    renameSync(tmp, file)
    return true
  } catch { return false }
}

/** 片单缓存文件：{ts, result}。读坏一律 null（等价于首次装罐）。 */
export function readFeedCache(file) {
  try {
    const j = JSON.parse(readFileSync(file, 'utf8'))
    if (!j || !j.result || typeof j.result !== 'object') return null
    return { ts: Number(j.ts) || 0, result: j.result }
  } catch { return null }
}

export function writeFeedCache(file, entry) {
  try {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = file + '.tmp-' + process.pid
    writeFileSync(tmp, JSON.stringify({ ts: Number(entry?.ts) || 0, result: entry?.result ?? null }))
    renameSync(tmp, file)
    return true
  } catch { return false }
}
