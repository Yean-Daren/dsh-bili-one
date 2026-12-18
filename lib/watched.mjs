// lib/watched.mjs —— /watched 的服务端分页与正交筛选（state × tier）
//
// 吸收自 dsh-bili-scroll 的 /api/bili-duty/watched（state×tier 两轴可叠加），数据源换成
// bili-one 自己的三本账：
//   seen.json        —— 看过的 BV 与日期、评论记录
//   credibility.json —— 字幕可信度三档（trust / doubt / untrust / unknown）
//   state.json       —— 三连账（tripledMap / tripleLog）
//
// 一行 = 一个 BV，state 与 tier 是两个独立维度，各自可筛、可叠加，互不吞并：
//   state: 'commented'（在 seen.comments 里）> 'tripled'（三连账里有）> 'watched'（只在 seen）
//   tier : credibility 记录的 verdict，没有记录就是 'unknown'
//
// 纯函数：不读盘、不发网、不抛（坏输入一律当空账）。分页在筛选之后做（total 是筛后的总数）。

export const DEFAULT_LIMIT = 60
export const MAX_LIMIT = 200

function s(v) {
  return v == null ? '' : String(v)
}

/** 三本账 → 一行一个大全表（按时间倒序：先看日期、再看 at 时间戳） */
export function buildWatchedRows({ seen, cred, state } = {}) {
  const bvs = new Map()
  const touch = (bvid) => {
    const bv = s(bvid).trim()
    if (!bv) return null
    if (!bvs.has(bv)) bvs.set(bv, { bvid: bv, watchedAt: '', at: '', tier: 'unknown', state: 'watched', title: '', why: '' })
    return bvs.get(bv)
  }

  // 1) 看过的（seen.json.bvs: { BV: 'YYYY-MM-DD' }）
  for (const [bv, d] of Object.entries(seen?.bvs && typeof seen.bvs === 'object' ? seen.bvs : {})) {
    const r = touch(bv)
    if (r) r.watchedAt = s(d)
  }

  // 2) 评论过的（seen.comments: [{ bv, text, at }]）
  for (const c of Array.isArray(seen?.comments) ? seen.comments : []) {
    const bv = c?.bv ?? c?.bvid
    const r = touch(bv)
    if (!r) continue
    r.state = 'commented'
    if (!r.why) r.why = s(c?.text).slice(0, 120)
    if (c?.at) r.at = r.at || s(c.at)
  }

  // 3) 三连过的（state.tripledMap: { bvid: ['like','coin','fav'] }；state.tripleLog: [{ bvid, mode, at }]）
  const tripled = state?.tripledMap && typeof state.tripledMap === 'object' ? state.tripledMap : {}
  for (const [bv, mods] of Object.entries(tripled)) {
    const r = touch(bv)
    if (!r) continue
    if (r.state !== 'commented') r.state = 'tripled'
    if (!r.triple) r.triple = Array.isArray(mods) ? mods.map(s) : []
  }
  for (const e of Array.isArray(state?.tripleLog) ? state.tripleLog : []) {
    const r = touch(e?.bvid)
    if (!r) continue
    if (r.state !== 'commented') r.state = 'tripled'
    if (e?.at) {
      const at = s(e.at)
      if (!r.at || String(at) > String(r.at)) r.at = at
    }
  }

  // 4) 可信度三档（cred.items: { bvid: { verdict, at, title, why } }）
  const items = cred?.items && typeof cred.items === 'object' ? cred.items : {}
  for (const [bv, it] of Object.entries(items)) {
    const r = touch(bv)
    if (!r) continue
    const v = s(it?.verdict)
    if (['trust', 'doubt', 'untrust', 'unknown'].includes(v)) r.tier = v
    if (it?.title && !r.title) r.title = s(it.title).slice(0, 120)
    if (it?.why && !r.why) r.why = s(it.why).slice(0, 200)
    if (it?.at && !r.at) r.at = s(it.at)
  }

  const rows = [...bvs.values()]
  rows.sort((a, b) => String(b.watchedAt || b.at).localeCompare(String(a.watchedAt || a.at)))
  return rows
}

/** 两轴独立筛选：state 与 tier 都可以单独给、也可以一起给（叠加 = AND） */
export function filterWatched(rows, { state = '', tier = '' } = {}) {
  let out = Array.isArray(rows) ? rows : []
  const st = s(state).trim()
  const ti = s(tier).trim()
  if (st) out = out.filter((r) => r.state === st)
  if (ti) out = out.filter((r) => r.tier === ti)
  return out
}

/** 筛选 + 分页：返回 { ok, total, offset, limit, rows }；limit 夹在 1..200，offset ≥ 0 */
export function watchedPage(rows, { state = '', tier = '', offset = 0, limit = DEFAULT_LIMIT } = {}) {
  const all = filterWatched(rows, { state, tier })
  const lim = Math.min(MAX_LIMIT, Math.max(1, Math.floor(Number(limit)) || DEFAULT_LIMIT))
  const off = Math.max(0, Math.floor(Number(offset)) || 0)
  return { ok: true, total: all.length, offset: off, limit: lim, rows: all.slice(off, off + lim) }
}

/** 查询串 → 参数（给路由用；坏串一律给默认值） */
export function watchedQuery(search) {
  let sp = null
  try { sp = new URLSearchParams(String(search ?? '')) } catch { sp = null }
  const get = (k) => (sp ? sp.get(k) : null)
  return {
    state: s(get('state')).trim(),
    tier: s(get('tier')).trim(),
    offset: Math.max(0, Math.floor(Number(get('offset')) || 0)),
    limit: Math.min(MAX_LIMIT, Math.max(1, Math.floor(Number(get('limit')) || DEFAULT_LIMIT))),
  }
}
