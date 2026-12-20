/**
 * lib/ups-store.mjs —— 熟人名单 I/O（矩阵 :265）
 * 从数据目录的 feedback.jsonl / later.json / seen.json / feed-cache.json 里收集互动，
 * 交给 lib/ups.mjs 的 buildUpList 算出三档名单，原子写入 ups.json。
 * 读坏一律当空（不抛）：熟人名单是推荐加分项，坏文件不能拖垮推荐流。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildUpList } from './ups.mjs'
import { readFeedCache } from './refresh.mjs'
import { loadLater } from './later.mjs'
import { readRows } from './feedback-store.mjs'
import { atomicWriteJson, readJson } from './state.mjs'

export function upsFile(dir) { return join(dir, 'ups.json') }

/** 读 ups.json；缺/坏 → null */
export function readUps(dir) {
  try {
    const file = upsFile(dir)
    if (!existsSync(file)) return null
    const j = JSON.parse(readFileSync(file, 'utf8'))
    if (!j || !Array.isArray(j.ups) || !j.byTier) return null
    return j
  } catch { return null }
}

/** 收集 4 个来源 → buildUpList 的入参形状 */
export function collectUpsInputs(dir) {
  const feedback = readRows(join(dir, 'feedback.jsonl'))
  const laterDoc = loadLater(join(dir, 'later.json'))
  const later = Array.isArray(laterDoc && laterDoc.items) ? laterDoc.items : []
  const seen = readJson(join(dir, 'seen.json'), {}) || {}
  const history = Object.entries(seen.bvs || {}).map(([bvid, date]) => ({
    bvid,
    watchedAt: Number.isFinite(Date.parse(String(date))) ? Date.parse(String(date)) : undefined,
  }))
  const fc = readFeedCache(join(dir, 'feed-cache.json'))
  const pool = Array.isArray(fc && fc.result && fc.result.videos) ? fc.result.videos : []
  return { feedback, history, later, pool }
}

/** 重算并（默认）写盘 ups.json；返回 {ts, ups, byTier, midOf}。写失败不抛（writeOk:false）。 */
export function rebuildUps(dir, { now = Date.now(), write = true } = {}) {
  const inputs = collectUpsInputs(dir)
  const built = buildUpList({ ...inputs, now })
  const doc = { ts: now, version: 1, ups: built.ups, byTier: built.byTier }
  let writeOk = true
  if (write) { try { writeOk = atomicWriteJson(upsFile(dir), doc, 0o600) !== false } catch { writeOk = false } }
  return { ...doc, midOf: built.midOf, writeOk }
}

/** 推荐池要的熟人中档：regular+observing 的 [{mid,tier,bonus}]（给 rankCandidates upsList 用） */
export function upsListFrom(doc) {
  const t = doc && doc.byTier
  if (!t) return []
  const pick = (arr, tier) => (Array.isArray(arr) ? arr : []).filter((u) => u && u.mid).map((u) => ({ mid: String(u.mid), tier, bonus: Number(u.bonus) || 0 }))
  return [...pick(t.regular, 'regular'), ...pick(t.observing, 'observing')]
}

/** 熟人 mids（打 fromUpList 用） */
export function upsMidsFrom(doc) {
  return upsListFrom(doc).map((u) => u.mid)
}
