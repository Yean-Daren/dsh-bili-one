/**
 * lib/shown.mjs —— 重复抑制：记「最近 N 轮推荐给过的片」（shown.json）
 * ============================================================================
 * 吸收自 dsh-bili-watch 的 shown.json（最近 N 轮）语义。
 * bili-one 原来只有 seen.json（K2：扫过的 / 看过的），这里补的是另一层：
 * 「推荐面板里露过脸的」—— 与看没看无关，只看给没给过。
 * 每轮推荐结束后记一条 {ts, bvids}，下一轮出片时把最近 N 轮出现过的 BV 剔掉；
 * 剔到不足 floor 条就整批保留（跟 skipSeen 的保底一致：宁可重复几条，也别交空列表）。
 * ============================================================================
 */
import { readJson, atomicWriteJson } from './state.mjs'

export const SHOWN_FILE = 'shown.json'
export const DEFAULT_ROUNDS = 5
export const MAX_ROUNDS_KEEP = 50
export const MAX_ROUND_BV = 80
export const DEFAULT_FLOOR = 5
export const BV_RE = /^BV[0-9A-Za-z]{10}$/

export function emptyShown() {
  return { rounds: [] }
}

/** 容错规整：只认 {rounds:[{ts,bvids:[]}]}，坏数据直接当空（不抛）。 */
export function normalizeShown(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.rounds)) return emptyShown()
  const rounds = []
  for (const r of raw.rounds) {
    if (!r || typeof r !== 'object') continue
    const ts = Number(r.ts) || 0
    const bvids = Array.isArray(r.bvids) ? r.bvids.map(String).filter((b) => BV_RE.test(b)) : []
    if (bvids.length) rounds.push({ ts, bvids: [...new Set(bvids)] })
  }
  return { rounds }
}

export function loadShown(file) {
  let raw = null
  try { raw = readJson(file, emptyShown()) } catch { raw = null }
  return normalizeShown(raw)
}

export function saveShown(file, doc) {
  if (!file) return false
  try { atomicWriteJson(file, normalizeShown(doc)); return true } catch { return false }
}

/** 追加一轮：去重、丢坏 BV、只留最近 maxRounds 轮。返回新 doc。 */
export function addShown(doc, bvids, { now = Date.now(), maxRounds = MAX_ROUNDS_KEEP } = {}) {
  const cur = normalizeShown(doc)
  const clean = []
  for (const b of (Array.isArray(bvids) ? bvids : [])) {
    const s = String(b || '')
    if (BV_RE.test(s) && !clean.includes(s)) clean.push(s)
    if (clean.length >= MAX_ROUND_BV) break
  }
  if (!clean.length) return cur
  const rounds = [...cur.rounds, { ts: Number(now) || Date.now(), bvids: clean }]
  const cap = Math.max(1, Math.min(500, Number(maxRounds) || MAX_ROUNDS_KEEP))
  return { rounds: rounds.slice(-cap) }
}

/** 最近 rounds 轮里出现过的 BV 集合（空/非法 rounds → 空集）。 */
export function recentShown(doc, { rounds = DEFAULT_ROUNDS } = {}) {
  const cur = normalizeShown(doc)
  const n = Math.max(0, Math.min(500, Number(rounds) || 0))
  if (!n || !cur.rounds.length) return new Set()
  const set = new Set()
  for (const r of cur.rounds.slice(-n)) for (const b of r.bvids) set.add(b)
  return set
}

/**
 * 用最近 N 轮 shown 过滤一批条目。
 * 剔到不足 floor 条 → 整批保留（同 skipSeen 保底语义），并在 note 里说清。
 */
export function suppressShown(items, doc, { rounds = DEFAULT_ROUNDS, floor = DEFAULT_FLOOR } = {}) {
  const list = Array.isArray(items) ? items : []
  const recent = recentShown(doc, { rounds })
  const drop = new Set(recent)
  const kept = list.filter((it) => !drop.has(String((it && (it.bvid || it.b_id)) || '')))
  const droppedCount = list.length - kept.length
  const fl = Math.max(0, Number(floor) || 0)
  if (!droppedCount) return { kept: list, dropped: 0, keptCount: list.length, note: undefined, recent: recent.size }
  if (kept.length < Math.min(fl, list.length)) {
    return { kept: list, dropped: 0, keptCount: list.length, wouldDrop: droppedCount, note: `可剔 ${droppedCount} 条，但会低于保底 ${Math.min(fl, list.length)} 条，整批保留`, recent: recent.size }
  }
  return { kept, dropped: droppedCount, keptCount: kept.length, note: undefined, recent: recent.size }
}

/** 落盘小仓库：record(一轮) / recent() / suppress(一批) / peek()。 */
export function makeShownStore({ file, rounds = DEFAULT_ROUNDS, maxRounds = MAX_ROUNDS_KEEP, now = () => Date.now() } = {}) {
  const read = () => loadShown(file)
  return {
    file,
    get rounds() { return rounds },
    peek() { return read() },
    recent(r = rounds) { return recentShown(read(), { rounds: r }) },
    suppress(items, r = rounds) { return suppressShown(items, read(), { rounds: r }) },
    record(bvids) {
      const doc = addShown(read(), bvids, { now: now(), maxRounds })
      const ok = saveShown(file, doc)
      return { ok, rounds: doc.rounds.length, bvids: doc.rounds.length ? doc.rounds[doc.rounds.length - 1].bvids.length : 0 }
    },
  }
}
