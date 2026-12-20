/**
 * lib/ups.mjs —— 熟人名单：从互动记录里认出「你喜欢谁」（矩阵 :265）
 * ============================================================================
 * 吸收自 dsh-bili-jar/lib/ups.mjs（纯逻辑：不联网、不读文件、不依赖其它模块）。
 *
 * 计数：
 *   1. 先按 bvid 去重，再计数   —— 同一条视频点赞三次仍然只算 1 次互动
 *   2. open / like / later 分开 —— 同一个 bvid 点开又点赞是两次互动
 *   3. 只看最近 180 天
 *   4. net = open + like + later - 2 * dislike
 *      net >= 3 → regular（熟人）; net 1..2 → observing（观察中）; net <= 0 → black
 *   5. regular 最多 20 个、observing 最多 30 个，都按 lastAt 倒序保留
 *   6. regular 进池加分 0.08，observing 0.04（UP_BONUS）
 * ============================================================================
 */

export const UP_OBSERVE_AT = 3
export const UP_WINDOW_MS = 180 * 86400e3
export const UP_REGULAR_CAP = 20
export const UP_OBSERVING_CAP = 30
export const UP_BONUS = { regular: 0.08, observing: 0.04, black: 0 }

const asList = (x) => (Array.isArray(x) ? x : [])
const asText = (x) => (x == null ? '' : String(x).trim())
const asMid = (x) => { const s = asText(x); return s === '0' ? '' : s }
const asStamp = (x) => {
  if (x == null || x === '') return NaN
  const n = typeof x === 'number' ? x : Number(x)
  return Number.isFinite(n) ? n : NaN
}

/** net → 档位 */
export function tierOf(net) {
  const n = Number(net)
  if (!Number.isFinite(n)) return 'black'
  if (n >= UP_OBSERVE_AT) return 'regular'
  if (n >= 1) return 'observing'
  return 'black'
}

/** 档位 → 推荐池加分 */
export function bonusOf(tier) {
  return UP_BONUS[tier] || 0
}

/**
 * 从互动记录里算出熟人名单。纯函数：不改入参、没有副作用。
 * @returns {{ups: Array, byTier: {regular:Array, observing:Array, black:Array}, midOf: Map}}
 */
export function buildUpList({ feedback, history, later, pool, now } = {}) {
  const fbList = asList(feedback)
  const hisList = asList(history)
  const latList = asList(later)
  const poolList = asList(pool)
  const at = asStamp(now)
  const anchor = Number.isFinite(at) ? at : Date.now()

  const midOf = new Map()
  const nameByMid = new Map()
  const midsByAuthor = new Map()
  const noteName = (mid, name) => { if (mid && name && !nameByMid.has(mid)) nameByMid.set(mid, name) }

  for (const p of poolList) {
    if (!p) continue
    const bvid = asText(p.bvid)
    const mid = asMid(p.mid)
    const name = asText(p.author)
    if (bvid && mid && !midOf.has(bvid)) midOf.set(bvid, mid)
    noteName(mid, name)
    if (name && mid) {
      if (!midsByAuthor.has(name)) midsByAuthor.set(name, new Set())
      midsByAuthor.get(name).add(mid)
    }
  }

  for (const e of [...hisList, ...latList]) {
    if (!e) continue
    const bvid = asText(e.bvid)
    const mid = asMid(e.mid)
    if (!bvid || !mid) continue
    midOf.set(bvid, mid)
    noteName(mid, asText(e.author))
  }

  // 反查顺序：显式 mid > 同一个 bvid 的精确映射 > author 在 pool 里反查（同名多 mid 视为查不到）
  const midFor = (e) => {
    const explicit = asMid(e.mid)
    if (explicit) return explicit
    const bvid = asText(e.bvid)
    const exact = bvid ? midOf.get(bvid) : ''
    if (exact) return exact
    const name = asText(e.author)
    const set = name ? midsByAuthor.get(name) : null
    return set && set.size === 1 ? [...set][0] : ''
  }

  const buckets = new Map()
  const bucketOf = (mid) => {
    let b = buckets.get(mid)
    if (!b) {
      b = { mid, open: new Set(), like: new Set(), dislike: new Set(), later: new Set(), firstAt: Infinity, lastAt: -Infinity, firstByBvid: new Map() }
      buckets.set(mid, b)
    }
    return b
  }
  const record = (entry, kind, timeField) => {
    if (!entry) return
    const t = asStamp(entry[timeField])
    if (!Number.isFinite(t)) return
    if (anchor - t > UP_WINDOW_MS) return
    const bvid = asText(entry.bvid)
    if (!bvid) return
    const mid = midFor(entry)
    if (!mid) return
    if (!midOf.has(bvid)) midOf.set(bvid, mid)
    const b = bucketOf(mid)
    b[kind].add(bvid)
    if (t < b.firstAt) b.firstAt = t
    if (t > b.lastAt) b.lastAt = t
    const seen = b.firstByBvid.get(bvid)
    if (seen == null || t < seen) b.firstByBvid.set(bvid, t)
  }

  for (const e of hisList) record(e, 'open', 'watchedAt')
  for (const e of latList) record(e, 'later', 'addedAt')
  for (const e of fbList) {
    if (!e) continue
    const action = asText(e.action).toLowerCase()
    if (action === 'like') record(e, 'like', 'ts')
    else if (action === 'dislike') record(e, 'dislike', 'ts')
    else if (action === 'open') record(e, 'open', 'ts')
  }

  const ups = []
  for (const b of buckets.values()) {
    const open = b.open.size, like = b.like.size, laterN = b.later.size, dislike = b.dislike.size
    const net = open + like + laterN - 2 * dislike
    const bvids = [...b.firstByBvid.entries()]
      .sort((x, y) => x[1] - y[1] || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0))
      .map(([bvid]) => bvid)
    ups.push({
      mid: b.mid, name: nameByMid.get(b.mid) || '', open, like, later: laterN, dislike, net,
      tier: tierOf(net), bonus: bonusOf(tierOf(net)), firstAt: b.firstAt, lastAt: b.lastAt, bvids,
    })
  }

  const byLast = (a, b) => b.lastAt - a.lastAt || (a.mid < b.mid ? -1 : a.mid > b.mid ? 1 : 0)
  const pick = (tier, cap) => ups.filter((u) => u.tier === tier).sort(byLast).slice(0, cap)
  const byTier = {
    regular: pick('regular', UP_REGULAR_CAP),
    observing: pick('observing', UP_OBSERVING_CAP),
    black: ups.filter((u) => u.tier === 'black').sort(byLast),
  }
  return { ups: [...byTier.regular, ...byTier.observing, ...byTier.black], byTier, midOf }
}
