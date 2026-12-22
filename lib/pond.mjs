// 大肥鱼面板聚合：陪伴账本（XP = 看过×10 + 回过×5 + 跑过一天×20）+ 本周流水
// 吸收自 dsh-bili-pond /api/bili-pond/pond；数据源换成本地三本账（seen.json / credibility.json / state.json）。
// 说明：XP 是「陪伴账本」，只表示一起看过/回过的量，等级用它做除法算出来，不代表鱼变强了。

// 默认值保留导出做兼容；运行时以 opts.xp（来自 lib/config.mjs 的 cfg）为准
export const XP_STEP = 200
export const XP_WATCH = 10
export const XP_REPLY = 5
export const XP_DAY = 20

function xpInt(v, lo, hi, dflt) {
  const n = Math.trunc(Number(v))
  if (!Number.isFinite(n)) return dflt
  return Math.min(hi, Math.max(lo, n))
}

function pad2(n) { return String(n).padStart(2, '0') }
export function dayKey(date) {
  const d = date instanceof Date ? date : new Date(date)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function dateOf(s) {
  const t = String(s ?? '')
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(t)
  if (m) return m[1]
  const d = new Date(t)
  return isNaN(d.getTime()) ? '' : dayKey(d)
}

/**
 * 计算大肥鱼面板。
 * @param {{seen?:object, cred?:object, state?:object, now?:number|Date, limit?:number, xp?:{step?:number,watch?:number,reply?:number,day?:number}}} opts
 */
export function computePond(opts = {}) {
  const now = opts.now instanceof Date ? opts.now : new Date(opts.now ?? Date.now())
  const limit = Math.max(1, Math.min(200, Number(opts.limit) || 60))
  const seen = opts.seen && typeof opts.seen === 'object' ? opts.seen : {}
  const cred = opts.cred && typeof opts.cred === 'object' ? opts.cred : {}
  const state = opts.state && typeof opts.state === 'object' ? opts.state : {}
  const xpCfg = opts.xp && typeof opts.xp === 'object' ? opts.xp : {}
  const step = xpInt(xpCfg.step, 1, 100000, XP_STEP)
  const watch = xpInt(xpCfg.watch, 0, 10000, XP_WATCH)
  const reply = xpInt(xpCfg.reply, 0, 10000, XP_REPLY)
  const day = xpInt(xpCfg.day, 0, 10000, XP_DAY)

  const bvs = seen.bvs && typeof seen.bvs === 'object' ? seen.bvs : {}
  const comments = Array.isArray(seen.comments) ? seen.comments : []
  const tripleLog = Array.isArray(state.tripleLog) ? state.tripleLog : []
  const credItems = cred.items && typeof cred.items === 'object' ? cred.items : {}

  // 每种 BV 一条：日期取最早出现的 watched 日期（没有就取 lastSeen）
  const rows = new Map()
  const touch = (bv, date, patch = {}) => {
    if (!bv) return
    const prev = rows.get(bv) || { bvid: bv, date: '', watched: false, replied: 0, tripled: [], verdict: '' }
    if (date && (!prev.date || date > prev.date)) prev.date = date
    Object.assign(prev, patch)
    rows.set(bv, prev)
  }

  for (const [bv, date] of Object.entries(bvs)) {
    touch(bv, dateOf(date))
    rows.get(bv).watched = true
  }
  const days = new Set()
  for (const [bv, date] of Object.entries(bvs)) {
    const d = dateOf(date)
    if (d) days.add(d)
  }
  for (const c of comments) {
    const bv = c?.bv ?? c?.bvid ?? c?.bvid ?? ''
    const d = dateOf(c?.at ?? '')
    if (bv) { touch(bv, d); rows.get(bv).replied += 1 }
    if (d) days.add(d)
  }
  for (const e of tripleLog) {
    const bv = e?.bvid ?? e?.bv ?? ''
    const d = dateOf(e?.at ?? '')
    if (bv) {
      touch(bv, d)
      const t = rows.get(bv)
      const mode = e?.mode || ''
      if (mode && !t.tripled.includes(mode)) t.tripled.push(mode)
    }
    if (d) days.add(d)
  }
  for (const [bv, it] of Object.entries(credItems)) {
    touch(bv, dateOf(it?.at ?? ''))
    rows.get(bv).verdict = it?.verdict || ''
    if (it?.title) rows.get(bv).title = it.title
    const d = dateOf(it?.at ?? '')
    if (d) days.add(d)
  }

  const list = [...rows.values()]
  const watched = list.filter((r) => r.watched).length
  const replied = comments.length
  const tripled = list.filter((r) => r.tripled.length > 0).length
  const xp = watched * watch + replied * reply + days.size * day
  const level = Math.max(1, Math.floor(xp / step) + 1)
  const xpIn = xp % step

  const week = []
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400000)
    const key = dayKey(d)
    week.push({ date: key, n: list.filter((r) => r.date === key).length })
  }

  // 排序：日期倒序，同日期按 bvid
  list.sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.bvid.localeCompare(b.bvid))

  return {
    ok: true,
    stats: {
      xp, step, level, xpIn,
      rates: { watch, reply, day },
      days: days.size, watched, items: list.length, tripled, replies: replied,
    },
    week,
    items: list.slice(0, limit).map((r) => ({
      bvid: r.bvid, date: r.date, watched: r.watched, replied: r.replied,
      tripled: r.tripled, verdict: r.verdict, title: r.title || '',
    })),
    recentComments: comments.slice(-20).reverse().map((c) => ({
      bv: c?.bv ?? c?.bvid ?? '', text: String(c?.text ?? '').slice(0, 120), at: c?.at ?? '',
    })),
  }
}
