/**
 * lib/quota-hour.mjs —— 小时滑动窗口配额（矩阵 §5.2 P2 eyes「小时配额」）
 * ============================================================================
 * 按 key 分桶的滑动窗口计数：check 看额度、record 记一笔。
 * 纪律（与 lib/ratelimit.mjs 同姿态）：落盘失败不挡请求——账本写不进去就
 * 退化为「内存里记着，这轮有效」，绝不因为 IO 坏了把业务卡死。
 * 注入 now()，测试不碰真实时钟。
 * ============================================================================
 */
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

/** 读账本：文件不存在/坏了/结构不对都当空账本，不抛（调用方没义务做 try/catch） */
function loadLedger(file) {
  try {
    const raw = readFileSync(file, 'utf8')
    const data = JSON.parse(raw)
    // 结构不对（比如被别的东西覆盖成对象套对象）也当空账本
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
    const out = {}
    for (const [k, v] of Object.entries(data)) {
      // 每桶必须是 {hits: [{t: 毫秒}]}，条目不对的桶直接丢弃
      if (v && typeof v === 'object' && !Array.isArray(v) && Array.isArray(v.hits)) {
        out[k] = { hits: v.hits.filter((h) => h && typeof h.t === 'number' && Number.isFinite(h.t)) }
      }
    }
    return out
  } catch {
    return {}
  }
}

/** 原子写（tmp+rename，和 lib/state.mjs 一个路数）；失败静默返回 false */
function saveLedger(file, data) {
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

/**
 * 小时配额工厂。
 * @param {object} o
 * @param {string} o.file      账本文件路径
 * @param {number} [o.limit]   窗口内允许的次数（默认 60）
 * @param {number} [o.windowMs] 窗口长度毫秒（默认 1 小时）
 * @param {() => number} [o.now] 时钟注入（默认 Date.now）
 */
export function makeHourQuota({ file, limit = 60, windowMs = 3600_000, now = Date.now } = {}) {
  if (!file || typeof file !== 'string') throw new Error('makeHourQuota: file 必填')
  if (!Number.isFinite(limit) || limit < 1) throw new Error('makeHourQuota: limit 必须是正数')
  if (!Number.isFinite(windowMs) || windowMs < 1) throw new Error('makeHourQuota: windowMs 必须是正毫秒')

  let ledger = loadLedger(file) // 内存账本；每次 record 后尝试落盘

  /** 清理某桶里已过期的笔数（原地改），返回剩余笔数 */
  function sweep(key) {
    const bucket = ledger[key]
    if (!bucket) return 0
    const cut = now() - windowMs
    bucket.hits = bucket.hits.filter((h) => h.t > cut)
    if (bucket.hits.length === 0) delete ledger[key]
    return bucket ? bucket.hits.length : 0
  }

  /** check(key) → {ok, used, limit, remainMs}；remainMs = 最早那笔过期还要多久（桶空时 0） */
  function check(key) {
    const k = String(key ?? '')
    sweep(k)
    const bucket = ledger[k]
    const used = bucket ? bucket.hits.length : 0
    let remainMs = 0
    if (used >= limit && bucket && bucket.hits.length) {
      const oldest = bucket.hits.reduce((min, h) => Math.min(min, h.t), Infinity)
      remainMs = Math.max(0, oldest + windowMs - now())
    }
    return { ok: used < limit, used, limit, remainMs }
  }

  /** record(key)：check 过了再记。落盘失败不挡请求（内存账本继续用）。 */
  function record(key) {
    const k = String(key ?? '')
    sweep(k)
    const used = ledger[k] ? ledger[k].hits.length : 0
    if (used >= limit) {
      const st = check(k)
      return { ok: false, why: `quota:${k} 窗口内已达 ${limit} 次`, ...st }
    }
    if (!ledger[k]) ledger[k] = { hits: [] }
    ledger[k].hits.push({ t: now() })
    const saved = saveLedger(file, ledger)
    // 落盘失败不回滚内存账本：这轮计数仍然生效，下一轮从盘上重读时少记一笔，
    // 属于「宁可少记不许挡人」的姿态（与 ratelimit 同款取舍，注释给后来人）。
    return { ok: true, used: ledger[k].hits.length, persisted: saved }
  }

  /** stats(key)：只读快照，不改账本 */
  function stats(key) {
    const k = String(key ?? '')
    const snapshotLedger = loadLedger(file)
    const bucket = snapshotLedger[k]
    if (!bucket) return { used: 0, limit, windowMs }
    const cut = now() - windowMs
    const live = bucket.hits.filter((h) => h.t > cut)
    return { used: live.length, limit, windowMs, oldestAt: live.length ? live[0].t : undefined }
  }

  return { check, record, stats }
}
