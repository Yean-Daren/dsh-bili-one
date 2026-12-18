/**
 * lib/poll-guard.mjs —— 投稿轮询守卫（矩阵 §5.2 :195「投稿轮询守卫 pollGuard」）
 * ============================================================================
 * 吸收自 dsh-bili-eyes src/guard.js:62 pollGuard（:91-106 水位 / pending 段）：
 *   · 逐视频水位游标 cursors[aid]：第一次只记位置（baseline）不报旧评论；
 *     之后只吐 at > cursor 的新评论，水位推进到 max(cursor, 本页最大 at)。
 *   · pending 队列：按 rpid 去重、上限 60（PENDING_MAX），真回过的（answered）清掉；
 *     回不动的时候先攒着，不丢也不重报。
 *   · 安静时段 hold：新评论照常进 pending，但不吐 picked（攒着）。
 *   · 时间戳统一秒（B 站评论 at/ctime 是秒）；空评论页时水位落 nowSec，避免卡在 0 每次全量重报。
 *
 * 设计纪律：纯函数为主（advanceCursor / pendingKey / addPending / prunePending），
 * 文件读写只在 loadPollState / savePollState 两处。不发送、不写评论。
 * ============================================================================
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { dirname } from 'node:path'

/** pending 队列上限（对齐参考实现 PENDING_MAX = 60） */
export const PENDING_MAX = 60

/** 空状态 */
export function emptyPollState() {
  return { cursors: {}, pending: [], lastPoll: 0 }
}

/** 读盘（文件不在/坏 JSON/形状不对 → 空状态，不抛） */
export function loadPollState(file) {
  try {
    if (!file || !existsSync(file)) return emptyPollState()
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    const cursors = {}
    if (raw && typeof raw.cursors === 'object' && raw.cursors) {
      for (const [k, v] of Object.entries(raw.cursors)) {
        const n = Number(v)
        if (Number.isFinite(n) && n > 0) cursors[String(k)] = n
      }
    }
    const pending = Array.isArray(raw?.pending) ? raw.pending.filter((x) => x && typeof x === 'object') : []
    return { cursors, pending, lastPoll: Number(raw?.lastPoll) || 0 }
  } catch {
    return emptyPollState()
  }
}

/** 原子写盘（tmp + rename；写不了不抛，返回 false） */
export function savePollState(file, st) {
  try {
    if (!file) return false
    mkdirSync(dirname(file), { recursive: true })
    const tmp = file + '.' + process.pid + '.tmp'
    writeFileSync(tmp, JSON.stringify({ cursors: st?.cursors || {}, pending: st?.pending || [], lastPoll: Number(st?.lastPoll) || 0 }), 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    return false
  }
}

/** 一条评论/条目的时间（秒）。at 优先，其次 ctime。非法 → 0 */
function atOf(item) {
  const n = Number(item?.at ?? item?.ctime ?? 0)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/**
 * 推进某个视频的水位。
 *   cursors: { [aid]: number }  （原地更新）
 *   aid: 视频 aid（或 bvid，稳定键）
 *   items: 归一化后的评论数组（带 at 秒）
 *   nowSec: 当前时间（秒），空页时落水位用
 * 返回 { baseline, fresh, cursor, prev }
 *   baseline=true 表示第一次见这个 aid：一条也不吐，只记位置。
 */
export function advanceCursor(cursors, aid, items, nowSec) {
  const key = String(aid)
  const list = Array.isArray(items) ? items : []
  const prev = Object.prototype.hasOwnProperty.call(cursors, key) ? Number(cursors[key]) : null
  const ats = list.map(atOf).filter((n) => n > 0)
  const maxAt = ats.length ? Math.max(...ats) : 0
  if (prev == null || !Number.isFinite(prev)) {
    const cur = maxAt || Math.max(1, Math.floor(Number(nowSec) || 0))
    cursors[key] = cur
    return { baseline: true, fresh: [], cursor: cur, prev: null }
  }
  const fresh = list.filter((it) => atOf(it) > prev)
  const next = Math.max(prev, maxAt)
  if (next !== prev) cursors[key] = next
  return { baseline: false, fresh, cursor: cursors[key], prev }
}

/** pending 去重键：评论 rpid，其次 id；空 → '' */
export function pendingKey(item) {
  const r0 = String(item?.rpid ?? '').trim()
  const r = (r0 && r0 !== '0') ? r0 : String(item?.id ?? '').trim()
  if (r && r !== '0') return `c:${r}`
  return ''
}

/**
 * 把 fresh 合并进 pending：按 pendingKey 去重，末尾保留最多 max 条（老的被挤掉）。
 * 返回 { pending, added, dropped }（新数组，不改入参）
 */
export function addPending(pending, fresh, { max = PENDING_MAX } = {}) {
  const cap = Math.max(1, Number(max) || PENDING_MAX)
  const list = Array.isArray(pending) ? pending.slice() : []
  const known = new Set(list.map(pendingKey).filter(Boolean))
  let added = 0
  for (const it of Array.isArray(fresh) ? fresh : []) {
    const k = pendingKey(it)
    if (!k || known.has(k)) continue
    known.add(k)
    list.push(it)
    added += 1
  }
  const trimmed = list.length > cap ? list.slice(-cap) : list
  return { pending: trimmed, added, dropped: list.length - trimmed.length }
}

/**
 * 清掉「已经真回过」的 pending 条目（answered 是 rpid 的 Set 或数组）。
 * 返回 { pending, removed }（新数组）
 */
export function prunePending(pending, answered) {
  const list = Array.isArray(pending) ? pending : []
  const set = answered instanceof Set ? answered : new Set(Array.isArray(answered) ? answered.map(String) : [])
  if (!set.size) return { pending: list.slice(), removed: 0 }
  const keep = list.filter((it) => {
    const r = String(it?.rpid ?? it?.id ?? '')
    return !(r && set.has(r))
  })
  return { pending: keep, removed: list.length - keep.length }
}

/** 静默 hold：在静默时段里新评论只进 pending 不吐 → 这里给出 hold 标记（供 scan 用） */
export function shouldHold(quiet) {
  return !!quiet
}
