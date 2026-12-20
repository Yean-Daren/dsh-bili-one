/**
 * lib/action-quota.mjs —— 写动作三级额度（矩阵 :349）
 * ============================================================================
 * 参考 dsh-bili-eyes/lib/state.js：maxActionsPerRun 20 / maxActionsPerDay 120 /
 * maxPerUpPerRun 2。三道闸依次是：
 *   1) 一轮（runId）内总动作数 <= perRun
 *   2) 当天（自然日）总动作数 <= perDay
 *   3) 同一 UP（up 参数；调用方拿不到就给 '-'）在一轮内 <= perUp
 * 纪律与 lib/quota-hour.mjs 一致：落盘失败不挡请求，注入 now() 供测试。
 * 记账只在「真放行且业务成功」后由调用方 record；被闸拦下不记账。
 * ============================================================================
 */
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export const DEFAULT_ACTION_LIMITS = Object.freeze({ perRun: 20, perDay: 120, perUp: 2 })

export function dayKeyOf(ms) {
  const d = new Date(ms)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${dd}`
}

function load(file) {
  try {
    const o = JSON.parse(readFileSync(file, 'utf8'))
    if (o && typeof o === 'object' && !Array.isArray(o)) return o
  } catch {}
  return {}
}

function save(file, data) {
  try {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = file + '.tmp'
    writeFileSync(tmp, JSON.stringify(data), 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

function posInt(v, dflt) {
  const n = Number(v)
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : dflt
}

/**
 * @param {object} o
 * @param {string} [o.file]       账本文件路径（空 = 纯内存）
 * @param {object} [o.limits]     { perRun, perDay, perUp }
 * @param {() => number} [o.now]  时钟注入（默认 Date.now）
 */
export function makeActionQuota({ file = '', limits = {}, now = Date.now } = {}) {
  const perRun = posInt(limits.perRun, DEFAULT_ACTION_LIMITS.perRun)
  const perDay = posInt(limits.perDay, DEFAULT_ACTION_LIMITS.perDay)
  const perUp = posInt(limits.perUp, DEFAULT_ACTION_LIMITS.perUp)
  const hasFile = typeof file === 'string' && file.length > 0

  let data = hasFile ? load(file) : {}
  let memOnly = !hasFile

  function roll(dayKey) {
    if (data.day !== dayKey) {
      data = { day: dayKey, dayCount: 0, runId: '', runCount: 0, runUp: {} }
    }
    if (!Number.isFinite(data.dayCount) || data.dayCount < 0) data.dayCount = 0
    if (!data.runUp || typeof data.runUp !== 'object' || Array.isArray(data.runUp)) data.runUp = {}
    if (!Number.isFinite(data.runCount) || data.runCount < 0) data.runCount = 0
  }

  function ensureRun(runId) {
    if (data.runId !== runId) {
      data.runId = runId
      data.runCount = 0
      data.runUp = {}
    }
  }

  const keyOfRun = (runId) => String(runId ?? 'default')
  const keyOfUp = (up) => (up === undefined || up === null || up === '' ? '-' : String(up))

  function check({ runId, up } = {}) {
    const dayKey = dayKeyOf(now())
    roll(dayKey)
    const rid = keyOfRun(runId)
    const uid = keyOfUp(up)
    if (data.dayCount >= perDay) {
      return { ok: false, reason: 'day', used: data.dayCount, limit: perDay, dayKey,
        code: 'ACTION_QUOTA_DAY', retryable: false,
        hint: `今天的写动作额度已用完（${data.dayCount}/${perDay}），明天再动` }
    }
    ensureRun(rid)
    if (data.runCount >= perRun) {
      return { ok: false, reason: 'run', used: data.runCount, limit: perRun, dayKey,
        code: 'ACTION_QUOTA_RUN', retryable: false,
        hint: `这一轮写动作已到上限（${data.runCount}/${perRun}），下一轮再来` }
    }
    const upUsed = Number(data.runUp[uid] || 0)
    if (upUsed >= perUp) {
      return { ok: false, reason: 'up', used: upUsed, limit: perUp, dayKey, up: uid,
        code: 'ACTION_QUOTA_UP', retryable: false,
        hint: `这一轮对同一个 UP 的写动作已到上限（${upUsed}/${perUp}），下一轮再说` }
    }
    return { ok: true, dayKey, dayUsed: data.dayCount, dayLimit: perDay, runUsed: data.runCount, runLimit: perRun, upUsed, upLimit: perUp }
  }

  function record({ runId, up } = {}) {
    const dayKey = dayKeyOf(now())
    roll(dayKey)
    ensureRun(keyOfRun(runId))
    const uid = keyOfUp(up)
    data.dayCount += 1
    data.runCount += 1
    data.runUp[uid] = Number(data.runUp[uid] || 0) + 1
    if (hasFile && !memOnly) save(file, data)
    return { dayCount: data.dayCount, runCount: data.runCount, upCount: data.runUp[uid] }
  }

  function stats({ runId, up } = {}) {
    const dayKey = dayKeyOf(now())
    roll(dayKey)
    const rid = keyOfRun(runId)
    ensureRun(rid)
    const uid = keyOfUp(up)
    return {
      day: data.day, dayUsed: data.dayCount, dayLimit: perDay,
      runId: rid, runUsed: data.runCount, runLimit: perRun,
      up: uid, upUsed: Number(data.runUp[uid] || 0), upLimit: perUp,
    }
  }

  return { check, record, stats, limits: { perRun, perDay, perUp } }
}
