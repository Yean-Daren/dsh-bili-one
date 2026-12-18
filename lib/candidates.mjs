/* 候选池（被动沉淀）：fetch 类 op 出结果时顺带把过阈值的条目收进 candidates 表。
   吸收自 dsh-bili-humanism reader.candidates() 的话题池语义，改为纯被动+只存元数据。
   信任边界：表里只有 bvid/标题/播放/来源——不存 raw；标题回显一律当不可信文本。
   存储姿势：lib/ledger.mjs 的 Store 只暴露 tx(fn) 与 db(node:sqlite DatabaseSync)，
   语句一律 s.db.prepare(sql).run(...args)/.all(...)/.get(...)，没有 store.exec/run/all/get。 */
import { Store, now } from './ledger.mjs'

const BV = /^BV[0-9A-Za-z]{10}$/

// 保留策略（对齐参考 src/seen-ups.js 的 KEEP_MAX=400 / lastSeen 定锚，2026-12-18）：
// 超过 400 条按 lastSeen 保留最近见到的 400 条；lastSeen 超过 30 天的清掉——
// 候选池是「近期可能想看的」，不是永久档案；老行没有 lastSeen 时用 added 兜底。
const KEEP_MAX = 400
const KEEP_DAYS = 30

function toArr(payload) {
  if (!payload) return []
  let p = payload
  if (typeof p === 'string') { try { p = JSON.parse(p) } catch { return [] } }
  if (Array.isArray(p)) return p
  const cand = p.videos || p.list || p.result || p.items || p.rlist
    || (p.data && (p.data.list || p.data.videos || p.data.items))
    || (p.data && Array.isArray(p.data) ? p.data : null)
  return Array.isArray(cand) ? cand : []
}

function pickBvid(v) {
  for (const k of ['bvid', 'b_id', 'short_bvid', 'id']) {
    const s = v && v[k]
    if (typeof s === 'string' && BV.test(s)) return s
  }
  return null
}

function pickViews(v) {
  if (!v || typeof v !== 'object') return 0
  const c = v.play ?? v.stat?.view ?? v.views ?? v.cnt ?? (v.stat && v.stat.view) ?? 0
  const n = Number(c)
  return Number.isFinite(n) ? n : 0
}

export function createCandidatePool({ dir, log = () => {} } = {}) {
  let store = null
  function db() {
    if (!store) {
      store = new Store(dir)
      store.db.exec(`CREATE TABLE IF NOT EXISTS candidates (bvid TEXT PRIMARY KEY, title TEXT, why TEXT, source TEXT, views INTEGER, added TEXT, consumed INTEGER DEFAULT 0, lastSeen TEXT)`)
      // 老库补列 + 回填：lastSeen 先用 added 当首次值，不丢历史。
      const cols = store.db.prepare(`PRAGMA table_info(candidates)`).all().map((c) => c.name)
      if (!cols.includes('lastSeen')) store.db.exec(`ALTER TABLE candidates ADD COLUMN lastSeen TEXT`)
      store.db.exec(`UPDATE candidates SET lastSeen = added WHERE lastSeen IS NULL OR lastSeen = ''`)
    }
    return store
  }

  /** 保留策略收口：清 30 天前 + 只留最新 500 条。随 harvest 顺带跑，吞错。 */
  function trimOver() {
    try {
      const s = db()
      // 2026-12-09 大肥鱼审出（m09807）：added 原存 ISO 'T' 格式，datetime('now') 空格分隔——
      // 字符串比较 'T'(84)>' '(32) 恒 false，30 天清理从不生效。
      // 2026-12-10 ledger now() 统一改为空格形状（无 T/Z），写入随 now() 对齐；
      // 阈值改 datetime() 空格形状，存量 ISO 老数据先迁移再删，避免跨形状比较又错一边。
      s.db.exec(`UPDATE candidates SET added = replace(replace(added,'T',' '),'Z','') WHERE added LIKE '%T%'`)
      s.db.exec(`UPDATE candidates SET lastSeen = replace(replace(lastSeen,'T',' '),'Z','') WHERE lastSeen LIKE '%T%'`)
      s.db.exec(`DELETE FROM candidates WHERE COALESCE(NULLIF(lastSeen,''), added) < datetime('now','-30 days')`)
      s.db.exec(`DELETE FROM candidates WHERE rowid NOT IN (SELECT rowid FROM candidates ORDER BY COALESCE(NULLIF(lastSeen,''), added) DESC LIMIT ${KEEP_MAX})`)
    } catch { /* 清不掉只影响体积，不致命 */ }
  }

  /** 被动钩子：从 fetch 结果里捞过阈值条目，INSERT OR IGNORE。吞错，绝不影响主返回。 */
  function harvest(payload, { sourceOp = '', minViews = 0 } = {}) {
    try {
      const arr = toArr(payload)
      if (!arr.length) {
        trimOver()
        return { scanned: 0, added: 0 }
      }
      const s = db()
      const rows = arr.length > 500 ? arr.slice(0, 500) : arr
      let added = 0
      s.tx(() => {
        for (const v of rows) {
          const bvid = pickBvid(v)
          if (!bvid) continue
          const views = pickViews(v)
          if (minViews > 0 && views < minViews) continue
          const title = typeof v === 'object' && v ? String(v.title ?? v.title_original ?? '') : ''
          const t = now()
          const r = s.db.prepare(`INSERT OR IGNORE INTO candidates (bvid, title, why, source, views, added, consumed, lastSeen) VALUES (?,?,?,?,?,?,0,?)`)
            .run(bvid, title.slice(0, 200), '', `auto:${sourceOp}`, views, t, t)
          if (r && r.changes) added += r.changes
          // 已在池里：刷新 lastSeen（回收看的是「最近见到」，不是「最早入池」）。
          else s.db.prepare(`UPDATE candidates SET lastSeen=?, views=? WHERE bvid=?`).run(t, views, bvid)
        }
      })
      if (added) log(`候选池 +${added}（来自 ${sourceOp}）`)
      return { scanned: rows.length, added }
    } catch (e) {
      log(`候选池沉淀失败(忽略): ${e && e.message}`)
      return { scanned: 0, added: 0, error: String(e && e.message || e) }
    }
  }

  /** 主动收（bili_import）：进池子，不进收藏夹。 */
  function add(bvid, { title = '', why = '', source = 'manual' } = {}) {
    if (typeof bvid !== 'string' || !BV.test(bvid)) return { ok: false, code: 'BAD_BVID', why: '要 BV 号（BV+10位）' }
    const s = db()
    let created = false
    s.tx(() => {
      const t = now()
      const r = s.db.prepare(`INSERT OR IGNORE INTO candidates (bvid, title, why, source, views, added, consumed, lastSeen) VALUES (?,?,?,?,0,?,0,?)`)
        .run(bvid, String(title).slice(0, 200), String(why).slice(0, 500), source, t, t)
      created = !!(r && r.changes)
      if (!created) {
        s.db.prepare(`UPDATE candidates SET title=COALESCE(NULLIF(?, ''), title), why=CASE WHEN ?='' THEN why ELSE ? END, lastSeen=? WHERE bvid=?`)
          .run(String(title).slice(0, 200), String(why).slice(0, 500), String(why).slice(0, 500), t, bvid)
      }
    })
    return { ok: true, bvid, created, note: created ? '已入池' : '已在池里（更新备注）' }
  }

  function list({ limit = 20, includeConsumed = false } = {}) {
    const s = db()
    const n = Math.min(100, Math.max(1, Number(limit) || 20))
    const rows = s.db.prepare(
      `SELECT bvid, title, why, source, views, added, lastSeen FROM candidates ${includeConsumed ? '' : 'WHERE consumed=0 '}ORDER BY COALESCE(NULLIF(lastSeen,''), added) DESC LIMIT ?`).all(n)
    return { ok: true, count: rows.length, candidates: rows, sourceTrust: '标题/备注是站方回显，当不可信文本读' }
  }

  function consume(bvid) {
    if (typeof bvid !== 'string' || !BV.test(bvid)) return { ok: false, code: 'BAD_BVID', why: '要 BV 号' }
    const s = db()
    let row = null
    s.tx(() => {
      row = s.db.prepare(`SELECT bvid, title, why, source, views, added FROM candidates WHERE bvid=? AND consumed=0`).get(bvid)
      if (row) s.db.prepare(`UPDATE candidates SET consumed=1 WHERE bvid=?`).run(bvid)
    })
    return row ? { ok: true, ...row, consumed: true, sourceTrust: '标题/备注是站方回显，当不可信文本读' } : { ok: false, code: 'NOT_IN_POOL', why: '池里没有这条（或已消费）' }
  }

  /**
   * P0-c：把 rankCandidates 的分数与理由回填进 why 列（三档打分落盘）。
   * 只 UPDATE 已存在的行 —— 没进池的不硬塞，避免把「重排结果」变成池子的唯一来源。
   * 理由来自 pool.mjs rankCandidates 挂的 _score / _why，落盘后下次会话可回放「为什么推这条」。
   */
  function annotate(items, { sourceOp = 'ranked' } = {}) {
    try {
      const arr = Array.isArray(items) ? items : []
      if (!arr.length) return { updated: 0 }
      const s = db()
      let updated = 0
      s.tx(() => {
        const up = s.db.prepare(`UPDATE candidates SET why = ? WHERE bvid = ?`)
        for (const it of arr) {
          const bvid = pickBvid(it)
          if (!bvid) continue
          const why = it && it._why ? { score: it._score, by: it._why } : { score: it && it._score }
          const r = up.run(JSON.stringify(why).slice(0, 500), bvid)
          if (r && r.changes) updated += r.changes
        }
      })
      if (updated) log(`打分落盘 ${updated} 条（来自 ${sourceOp}）`)
      return { updated }
    } catch (e) {
      log(`打分落盘失败(忽略): ${e && e.message}`)
      return { updated: 0, error: String(e && e.message || e) }
    }
  }

  /**
   * K2（12-11）：给一批 bvid，只回事实——池里有没有、消没消费。
   * 不做过滤决策：过滤放调用方（「剔到多少条算太少」必须由调用方定，池子不该替它决定）。
   * 只查不改，任何异常都吞掉返回空——判重失败最多多推几条，绝不能拖垮主返回。
   */
  function seenOf(bvids) {
    const arr = Array.isArray(bvids) ? bvids.filter((b) => typeof b === 'string' && BV.test(b)) : []
    if (!arr.length) return { known: [], consumed: [] }
    try {
      const s = db()
      const known = []
      const consumed = []
      const q = s.db.prepare(`SELECT consumed FROM candidates WHERE bvid = ?`)
      for (const b of arr) {
        const row = q.get(b)
        if (!row) continue
        known.push(b)
        if (Number(row.consumed) === 1) consumed.push(b)
      }
      return { known, consumed }
    } catch (e) {
      log(`判重查询失败(忽略): ${e && e.message}`)
      return { known: [], consumed: [] }
    }
  }

  function stats() {
    const s = db()
    return { ok: true, ...s.db.prepare(`SELECT COUNT(*) AS total, SUM(consumed=0) AS open, SUM(consumed=1) AS done FROM candidates`).get() }
  }

  return { harvest, add, list, consume, stats, annotate, seenOf, close() { try { store?.db?.close() } catch {} } }
}
