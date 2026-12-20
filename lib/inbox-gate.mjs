// lib/inbox-gate.mjs —— 收件箱四道闸 + 记账（矩阵 :125）
// 吸收自 dsh-bili-subagent index.js:1919-2025（pickInbox / commitInbox / markInboxReplied）：
//   · 只挑不记账：真递出去了才 commit —— 没递成功就不算提醒过，下次还会提。
//   · 四道闸：① 回过了 → 不再提；② inboxOnceOnly → 同一条只提醒一次；
//     ③ inboxMaxRemind → 同一条最多提醒 N 次；④ inboxPerDay → 每天最多看几个「别人」
//     （自己号不算额度）。手动（manual）只免 ②③④，① 照旧跳过。
//   · 记账：n / lastAt / mid / kind，只留最近 300 条（避免 JSON 无限长）。
//   · 回答过之后 markReplied 把这批标成已回。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export const KEY_MAX = 300

const dayKey = (ms) => {
  const d = new Date(Number(ms) || Date.now())
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 收件键：kind + id（没有 id 用 bvid:rpid，再没有用 mid:content 兜底） */
export function itemKey(it) {
  const kind = String(it?.kind || 'item')
  const id = it?.id ?? it?.rpid ?? ''
  if (id !== '' && String(id) !== '0') return `${kind}:${id}`
  const bvid = String(it?.bvid || '')
  if (bvid) return `${kind}:${bvid}:${it?.rpid ?? ''}`
  return `${kind}:${it?.mid ?? ''}:${String(it?.content ?? '').slice(0, 40)}`
}

export function makeInboxGate({ file, now = () => Date.now() } = {}) {
  const read = () => {
    try {
      const j = JSON.parse(readFileSync(file, 'utf8'))
      if (j && typeof j === 'object' && !Array.isArray(j)) return j
    } catch { /* 文件不存在或坏了就从头来 */ }
    return {}
  }
  const write = (box) => {
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, JSON.stringify(box, null, 2), 'utf8')
      return true
    } catch { return false }
  }

  /** 今天已经回过「别人」几条（自己 @ 自己的不算额度） */
  function repliedTodayOthers(box, selfUid) {
    const today = dayKey(now())
    let n = 0
    for (const rec of Object.values(box.seen || {})) {
      if (!rec || !rec.replied || !rec.repliedAt) continue
      if (dayKey(rec.repliedAt) !== today) continue
      const mid = Number(rec.mid || 0)
      if (selfUid && mid === selfUid) continue
      n++
    }
    return n
  }

  /**
   * 挑出该递的（只挑不记账）。
   * @param {Array} items 候选
   * @param {{cfg?: object, manual?: boolean}} [opts]
   * @returns {{items: Array, stats: object, off?: boolean}}
   */
  function pick(items, { cfg = {}, manual = false } = {}) {
    const stats = { pulled: 0, picked: 0, replied: 0, once: 0, remind: 0, quota: 0 }
    if (cfg.inboxOn === false) return { items: [], stats, off: true }
    const box = read()
    if (!box.seen || typeof box.seen !== 'object') box.seen = {}
    const out = []
    const selfUid = Number(cfg.dmUid || 0)
    const maxRemind = Math.max(1, Number(cfg.inboxMaxRemind ?? 2) || 2)
    const perDay = Math.max(0, Number(cfg.inboxPerDay ?? 5) || 0)
    let left = Math.max(0, perDay - repliedTodayOthers(box, selfUid))
    for (const it of items || []) {
      stats.pulled++
      const k = itemKey(it)
      const rec = box.seen[k] || { n: 0, replied: false }
      if (rec.replied) { stats.replied++; continue }
      if (!manual && cfg.inboxOnceOnly && Number(rec.n || 0) >= 1) { stats.once++; continue }
      if (!manual && Number(rec.n || 0) >= maxRemind) { stats.remind++; continue }
      const isSelf = selfUid && Number(it?.mid ?? it?.uid ?? 0) === selfUid
      if (!manual && !isSelf) {
        if (left <= 0) { stats.quota++; continue }
        left--
      }
      out.push(it)
    }
    stats.picked = out.length
    return { items: out, stats }
  }

  /** 真的递出去了才记账 —— 没递成功就不算提醒过，下次还会提 */
  function commit(items) {
    const box = read()
    if (!box.seen || typeof box.seen !== 'object') box.seen = {}
    const t = now()
    let n = 0
    for (const it of items || []) {
      const k = itemKey(it)
      const rec = box.seen[k] || { n: 0, replied: false }
      rec.n = Number(rec.n || 0) + 1
      rec.lastAt = t
      rec.mid = Number(it?.mid ?? it?.uid ?? 0)
      rec.kind = String(it?.kind || '')
      box.seen[k] = rec
      n++
    }
    const entries = Object.entries(box.seen)
    if (entries.length > KEY_MAX) {
      entries.sort((a, b) => Number(b[1]?.lastAt || 0) - Number(a[1]?.lastAt || 0))
      box.seen = Object.fromEntries(entries.slice(0, KEY_MAX))
    }
    const ok = write(box)
    return { ok, committed: n, total: Object.keys(box.seen).length }
  }

  /** 用 bili_reply 回完之后，把对应的收件记录标成已回（按 rpid / id 匹配；不传 id 时不改） */
  function markReplied({ rpid = '', id = '' } = {}) {
    const ids = [rpid, id].map((x) => String(x ?? '').trim()).filter((x) => x && x !== '0')
    if (!ids.length) return { ok: false, changed: 0 }
    const box = read()
    if (!box.seen || typeof box.seen !== 'object') return { ok: true, changed: 0 }
    const t = now()
    let changed = 0
    for (const k of Object.keys(box.seen)) {
      const rec = box.seen[k]
      if (!rec) continue
      if (ids.some((i) => k === `reply:${i}` || k === `at:${i}` || k.endsWith(`:${i}`))) {
        rec.replied = true
        rec.repliedAt = t
        changed++
      }
    }
    if (changed) write(box)
    return { ok: true, changed }
  }

  function stats() {
    const box = read()
    const seen = box.seen || {}
    let replied = 0, reminded = 0
    for (const rec of Object.values(seen)) {
      if (rec?.replied) replied++
      if (Number(rec?.n || 0) > 0) reminded++
    }
    return { total: Object.keys(seen).length, replied, reminded, repliedTodayOthers: repliedTodayOthers(box, 0) }
  }

  return { pick, commit, markReplied, stats, itemKey }
}
