// lib/asr-quota.mjs —— 本地 ASR 每日熔断（吸收自 dsh-bili-pond transcribePerDay，矩阵 :232）
// 只拦「本地 whisper（B 路）」：A 路远程 / C 路必剪不吃本机算力，不计数。
// 计数文件 asr-count.json：{ 'YYYY-MM-DD': n }，按本地日期切天，只留最近 7 天。
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { dirname } from 'node:path'

export const DEFAULT_ASR_PER_DAY = 10
export const KEEP_DAYS = 7

/** 本地日期 YYYY-MM-DD（与 state.mjs dayKey 同语义） */
export function localDay(d = new Date()) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${dd}`
}

/** limit ≤ 0 / 非数字 = 不限（返回 0 表示不限） */
function limOf(limit) {
  const n = Math.trunc(Number(limit))
  return Number.isFinite(n) && n > 0 ? n : 0
}

export function makeAsrQuota({ file, now = () => new Date() } = {}) {
  const day = () => localDay(now())

  function readAll() {
    try {
      const j = JSON.parse(readFileSync(file, 'utf8'))
      return j && typeof j === 'object' && !Array.isArray(j) ? j : {}
    } catch {
      return {}
    }
  }

  function writeAll(j) {
    try {
      mkdirSync(dirname(file), { recursive: true })
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
      writeFileSync(tmp, JSON.stringify(j, null, 2), 'utf8')
      renameSync(tmp, file)
      return true
    } catch {
      return false
    }
  }

  function used() {
    return Number(readAll()[day()] || 0) || 0
  }

  /** 查今天还能不能转：{ ok, reason?, used, limit, left }（limit=0 不限，left=null） */
  function check(limit = DEFAULT_ASR_PER_DAY) {
    const lim = limOf(limit)
    const u = used()
    if (lim > 0 && u >= lim) {
      return { ok: false, reason: 'asr-daily-cap', used: u, limit: lim, left: 0 }
    }
    return { ok: true, used: u, limit: lim, left: lim > 0 ? lim - u : null }
  }

  /** 记一次（本地 whisper 真正跑过才记，成败都算——算力已经花了）。返回记后的今日次数。 */
  function record(n = 1) {
    const j = readAll()
    const k = day()
    const add = Math.trunc(Number(n))
    j[k] = Math.max(0, (Number(j[k]) || 0) + (Number.isFinite(add) ? add : 0))
    const keys = Object.keys(j).sort().slice(-KEEP_DAYS)
    const out = {}
    for (const kk of keys) out[kk] = j[kk]
    writeAll(out)
    return out[k] ?? 0
  }

  function stats(limit = DEFAULT_ASR_PER_DAY) {
    const c = check(limit)
    return {
      day: day(),
      used: c.used,
      limit: c.limit,
      left: c.left,
      ...(c.ok ? {} : { reason: c.reason }),
    }
  }

  /** 手动清掉今天的计数（设置里「重置今日熔断」用；不删旧天） */
  function reset() {
    const j = readAll()
    delete j[day()]
    writeAll(j)
    return true
  }

  return { day, used, check, record, stats, reset, file }
}
