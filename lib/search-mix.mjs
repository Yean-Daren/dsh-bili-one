/**
 * lib/search-mix.mjs · J2 排序槽混血 + 检索词轮换接线
 *
 * 吸收自 dsh-bili-jar 的 pool.mjs（orderSlotsFor / termsOf 两个函数在 lib/pool.mjs 里
 * 一直零调用）。这里把它们接进 bili_search 的 mix 模式：
 *   - termsOf：本关键词 + related 里按小时轮换的第 3 个词（一小时换一个）
 *   - orderSlotsFor：最后一个槽走 pubdate（给新视频留入口），其余 totalrank
 * 同一轮里每个槽各搜一次，结果按槽交错合并、按 bvid 去重。
 */
import { termsOf, orderSlotsFor } from './pool.mjs'

/** 规划一轮混血：返回 [{ term, order }]，空关键词返回 [] */
export function planMixSlots(keyword, { related = [], hour = new Date().getHours(), maxTerms = 3 } = {}) {
  const kw = String(keyword ?? '').trim()
  if (!kw) return []
  const rel = (Array.isArray(related) ? related : String(related || '').split(/[,，\s]+/))
    .map((w) => String(w || '').trim())
    .filter((w) => w && w !== kw)
  // 轴：检索词=kw；subs 提供「第 3 个按小时轮换」的候选（去重）
  const subs = Array.from(new Set(rel)).map((w) => ({ terms: [w] }))
  const axis = { search: [kw], groups: [[kw]], subs, cats: [], none: [] }
  const terms = termsOf(axis, hour, maxTerms)
  if (!terms.length) return []
  const orders = orderSlotsFor(terms.length)
  return terms.map((term, i) => ({ term, order: orders[i] || 'totalrank' }))
}

/** 搜索项归一（search/type 的 result 项 → 工具返回的视频形状） */
export function normSearchVideo(it) {
  return {
    bvid: it?.bvid,
    title: String(it?.title || '').replace(/<[^>]+>/g, ''),
    author: it?.author,
    mid: it?.mid,
    play: it?.play,
    pubdate: it?.pubdate,
    duration: it?.duration,
    tag: it?.tag,
  }
}

/** 多槽结果交错合并 + 按 bvid 去重，最多取 num 条；返回 { videos, stats: [{term,order,got}] } */
export function mergeMixSlots(slots, num = 10) {
  const cap = Math.max(1, Math.round(Number(num) || 10))
  const lists = slots.map((s) => Array.isArray(s?.videos) ? s.videos : [])
  const maxLen = lists.reduce((m, l) => Math.max(m, l.length), 0)
  const out = []
  const seen = new Set()
  for (let i = 0; i < maxLen && out.length < cap; i++) {
    for (let k = 0; k < slots.length && out.length < cap; k++) {
      const v = lists[k][i]
      if (!v) continue
      const key = v.bvid || ('title:' + (v.title || ''))
      if (seen.has(key)) continue
      seen.add(key)
      out.push(v)
    }
  }
  return {
    videos: out,
    stats: slots.map((s, k) => ({ term: s?.term, order: s?.order, got: lists[k].length })),
  }
}
