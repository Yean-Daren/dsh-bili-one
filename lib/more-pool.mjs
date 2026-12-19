// lib/more-pool.mjs —— 「更多电子榨菜」（吸收自 dsh-bili-jar index.js:1151-1216 的 /more）
// 语义：不重新搜/不重新拉流，从上一批留下的余粮池里按互动率捞几条接到片单后面。
// 互动率沿用 jar 的权重：币×2 + 藏×2 + 赞（币藏是强意愿信号，赞是弱信号）。
// 模型写理由（curate/reasons.json）不搬：bili-one 无 LLM 通道，理由字段缺就是缺，不假造。

export const MORE_MAX = 30   // 片单上限：到 30 条就停手，先看一阵子（jar 同款）
export const POOL_CAP = 200  // 余粮池上限（防缓存文件无限长大）
export const MORE_TAKE_DEFAULT = 3
export const MORE_TAKE_MAX = 10

/** 卡片互动率：pct = {like, coin, fav}（百分比）。缺字段当 0。 */
export function rateOf(card) {
  const p = (card && card.pct) || {}
  return (Number(p.coin) || 0) * 2 + (Number(p.fav) || 0) * 2 + (Number(p.like) || 0)
}

/** 合并余粮池：fresh 在前（同 bvid 取 fresh 那份），去重，截到 cap。 */
export function mergePool(fresh = [], prev = [], cap = POOL_CAP) {
  const seen = new Set()
  const out = []
  for (const it of [...(Array.isArray(fresh) ? fresh : []), ...(Array.isArray(prev) ? prev : [])]) {
    const bvid = it && it.bvid
    if (!bvid || seen.has(bvid)) continue
    seen.add(bvid)
    out.push(it)
    if (out.length >= cap) break
  }
  return out
}

/**
 * 从池子里挑 n 条没给过的。
 * @param {object} p
 * @param {Array} p.pool 余粮池
 * @param {Set|Array} p.exclude 排除集（已发/已看/无感/踩过）
 * @param {number} p.n 挑几条
 * @returns {{picked:Array, left:number}}
 */
export function pickMore({ pool = [], exclude = [], n = MORE_TAKE_DEFAULT } = {}) {
  const ex = exclude instanceof Set ? new Set([...exclude].map(String)) : new Set((Array.isArray(exclude) ? exclude : []).map(String))
  const uniq = new Map()
  for (const c of (Array.isArray(pool) ? pool : [])) {
    if (!c || !c.bvid) continue
    if (!uniq.has(c.bvid)) uniq.set(c.bvid, c)
  }
  const cand = [...uniq.values()].filter((c) => !ex.has(String(c.bvid)))
  const sorted = cand
    .map((c, i) => ({ c, i }))
    .sort((a, b) => rateOf(b.c) - rateOf(a.c) || a.i - b.i)
    .map((x) => x.c)
  const k = Math.max(1, Math.min(MORE_TAKE_MAX, Number(n) || MORE_TAKE_DEFAULT))
  const picked = sorted.slice(0, k)
  return { picked, left: sorted.length - picked.length }
}
