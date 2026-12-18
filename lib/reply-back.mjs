/**
 * lib/reply-back.mjs —— 回复监听「谁回我就回他」（矩阵 §5.2 :344–:346）
 * ============================================================================
 * 吸收自 dsh-bili-interactor lib/index.js:489-620 replyBackOnce：
 *   · 轮转：从账本里捡「我发过的评论/回复」，按最近 72 小时窗口，每轮只查
 *     perTick 个楼（默认 15），游标环形推进 —— 抗风控，不一次全扫。
 *   · 只回新账：只挑「直接回我」的人（parent 指向我的 rpid，或正文带 @我的昵称），
 *     且时间在我最后一次发言之后；已经回过的（answered）跳过。
 *   · 纯过滤：不发送、不写盘、不建队列，返回候选 + 统计；发送仍走 bili_reply（写闸照旧）。
 *
 * 设计纪律：纯函数为主（buildRoots / pickSlice / subsInfo / filterReplies），
 * 文件读写只在 loadBackState / saveBackState 两处。
 * ============================================================================
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { dirname } from 'node:path'

/** 默认参数（对齐参考实现 listen* 四项） */
export const REPLY_BACK_DEFAULTS = {
  lookbackHours: 72,
  perTick: 15,
  minLen: 2,
  perThreadMax: 0,
  perDayMax: 0,
}

/** 空状态 */
export function emptyBackState() {
  return { cursor: 0, lastAt: 0 }
}

/** 读盘（文件不在/坏 JSON → 空状态，不抛） */
export function loadBackState(file) {
  try {
    if (!file || !existsSync(file)) return emptyBackState()
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    return {
      cursor: Number.isFinite(Number(raw?.cursor)) && Number(raw.cursor) >= 0 ? Math.floor(Number(raw.cursor)) : 0,
      lastAt: Number(raw?.lastAt) || 0,
    }
  } catch { return emptyBackState() }
}

/** 原子写盘（写盘失败不抛，返回布尔） */
export function saveBackState(file, st) {
  try {
    if (!file) return false
    mkdirSync(dirname(file), { recursive: true })
    const tmp = file + '.tmp'
    writeFileSync(tmp, JSON.stringify({ cursor: Number(st?.cursor) || 0, lastAt: Number(st?.lastAt) || 0 }), 'utf8')
    renameSync(tmp, file)
    return true
  } catch { return false }
}

/** 从账本行里挑「我发过的、可能还有新回复的楼」，按时间倒序去重。
 *  行形状：{ ok, type|kind: 'comment'|'reply'|'replyback', bvid, rpid, root?, ts|at?, title? }
 *  时间认 ts（毫秒）或 at（ISO）；缺时间按不该丢处理（参考实现 when=0 也保留）。
 */
export function buildRoots(ledger, { now = Date.now(), lookbackHours = REPLY_BACK_DEFAULTS.lookbackHours } = {}) {
  const rows = Array.isArray(ledger) ? ledger : []
  const since = Number(now) - Math.max(1, Number(lookbackHours) || REPLY_BACK_DEFAULTS.lookbackHours) * 3600_000
  const map = new Map()
  for (const row of rows) {
    if (!row || row.ok !== true) continue
    const kind = row.kind ?? row.type
    if (kind !== 'comment' && kind !== 'reply' && kind !== 'replyback') continue
    const bvid = String(row.bvid ?? '').trim()
    const rpid = String(row.rpid ?? '').trim()
    if (!bvid || !rpid || rpid === '0') continue
    let when = 0
    if (Number.isFinite(Number(row.ts))) when = Number(row.ts)
    else if (row.at) when = Date.parse(row.at) || 0
    if (when && when < since) continue
    const root = String(row.root ?? '').trim() || rpid
    const key = bvid + '#' + root
    if (!map.has(key)) {
      map.set(key, { bvid, root, myRpid: rpid, at: when, title: String(row.title ?? '') })
    }
  }
  return [...map.values()].sort((a, b) => (b.at || 0) - (a.at || 0))
}

/** 轮转切片：从 cursor 起拿 perTick 个（不足=全量），返回新游标（到尾巴回 0） */
export function pickSlice(roots, cursor = 0, perTick = REPLY_BACK_DEFAULTS.perTick) {
  const all = Array.isArray(roots) ? roots : []
  const n = Math.max(1, Number(perTick) || REPLY_BACK_DEFAULTS.perTick)
  if (!all.length) return { slice: [], cursor: 0, total: 0 }
  const cur = ((Number(cursor) || 0) % all.length + all.length) % all.length
  const slice = all.length <= n ? all : [...all.slice(cur), ...all.slice(0, cur)].slice(0, n)
  return { slice, cursor: (cur + n) % all.length, total: all.length }
}

/** 楼中楼条目归一：兼容 debrief.thread 的 { mid, rpid, parent?, content, ctime } 形状 */
function normSub(x, myMid) {
  const uid = String(x?.mid ?? x?.uid ?? x?.member?.mid ?? 0)
  const parent = String(x?.parent ?? x?.parent_rpid ?? 0)
  const rpid = String(x?.rpid ?? x?.id ?? '')
  const content = String(x?.content?.message ?? x?.content ?? x?.message ?? '')
  const ctime = Number(x?.ctime ?? x?.time ?? 0) || 0
  const uname = String(x?.member?.uname ?? x?.uname ?? x?.user ?? '')
  const mine = myMid != null && String(myMid) !== '' && uid === String(myMid)
  return { rpid, parent, uid, uname, content, ctime, mine }
}

/**
 * 楼里的「我的信息」：我的 rpid 集合（含根）、我最后一次发言时间、我占了几层。
 * myMid 为空时用 is_mine 标记兜底（参考实现 sub-replies 带 is_mine）。
 */
export function subsInfo(items, myMid, myRpid = '') {
  const list = Array.isArray(items) ? items : []
  const myRpids = new Set()
  let myLastAt = 0
  let mineCount = 0
  for (const raw of list) {
    const x = normSub(raw, myMid)
    const isMine = x.mine || raw?.is_mine === true
    if (!isMine) continue
    mineCount++
    if (x.rpid) myRpids.add(x.rpid)
    if (x.ctime > myLastAt) myLastAt = x.ctime
  }
  if (myRpid) myRpids.add(String(myRpid))
  return { myRpids, myLastAt, mineCount }
}

/** 这条是不是真在回我：parent 指向我的 rpid，或正文带 @我的昵称 */
export function directedAtMe(x, { myRpids = new Set(), myName = '' } = {}) {
  const parent = String(x?.parent ?? 0)
  if (parent && myRpids.has(parent)) return true
  const name = String(myName || '').trim()
  if (name && String(x?.content ?? '').includes('@' + name)) return true
  return false
}

/**
 * 从楼中楼里筛出「该回的新回复」。
 * items：归一后的条目（subsInfo 同源）；opts.myMid / myName / myRpid / replied(Set) / minLen / myLastAt
 * 返回 { cands, already }，cands 每条只留 { rpid, parent, uid, uname, content, ctime }。
 */
export function filterReplies(items, { myMid = null, myName = '', myRpid = '', replied = new Set(), minLen = REPLY_BACK_DEFAULTS.minLen, myLastAt = 0 } = {}) {
  const list = Array.isArray(items) ? items : []
  const info = subsInfo(list, myMid, myRpid)
  const lastAt = Number(myLastAt) || info.myLastAt
  const min = Math.max(0, Number(minLen) || 0)
  const rep = replied instanceof Set ? replied : new Set((Array.isArray(replied) ? replied : String(replied ?? '').split(/[\s,]+/)).map(String).filter(Boolean))
  const cands = []
  for (const raw of list) {
    const x = normSub(raw, myMid)
    const isMine = x.mine || raw?.is_mine === true
    if (isMine) continue
    if (!x.rpid || rep.has(x.rpid)) continue
    if (x.content.trim().length < min) continue
    if (!directedAtMe({ parent: x.parent, content: x.content }, { myRpids: info.myRpids, myName })) continue
    if (lastAt && x.ctime && x.ctime < lastAt) continue
    cands.push({ rpid: x.rpid, parent: x.parent, uid: x.uid, uname: x.uname, content: x.content, ctime: x.ctime })
  }
  return { cands, already: info.mineCount, myLastAt: info.myLastAt }
}

/**
 * 扫描器：注入依赖做成一件件小的，测试好钉。
 * deps: {
 *   readLedger(): rows           账本行（guard-log / writes 等，buildRoots 认）
 *   thread(bvid, root): {ok, replies}   楼中楼拉取（返回 items 形状同 subs）
 *   myMid: string|number         我的 mid（判断 is_mine 与已回）
 *   myName: string               我的昵称（@识别）
 *   replied: Set|string[]        已回过的 rpid（含 guard-log）
 *   state: {cursor,lastAt}       轮转游标（可传对象，扫描后 mutate）
 *   now: number                  当前毫秒（测试可钉）
 *   lookbackHours, perTick, minLen, perThreadMax
 * }
 * 返回 { ok:true, checked, total, cursor, picked:[...], skipped, errors }。
 */
export async function scanReplyBack(deps = {}) {
  const now = Number(deps.now) || Date.now()
  const rootsAll = buildRoots(deps.readLedger ? await deps.readLedger() : [], {
    now, lookbackHours: deps.lookbackHours ?? REPLY_BACK_DEFAULTS.lookbackHours,
  })
  const st = deps.state || {}
  const { slice, cursor, total } = pickSlice(rootsAll, st.cursor, deps.perTick ?? REPLY_BACK_DEFAULTS.perTick)
  const picked = []
  const errors = []
  let checked = 0
  let skipped = 0
  const perThreadMax = Math.max(0, Number(deps.perThreadMax ?? REPLY_BACK_DEFAULTS.perThreadMax) || 0)
  const replied = deps.replied instanceof Set ? deps.replied : new Set(Array.isArray(deps.replied) ? deps.replied.map(String) : [])
  for (const t of slice) {
    checked++
    let r = null
    try {
      r = deps.thread ? await deps.thread(t.bvid, t.root) : null
    } catch (e) {
      errors.push({ bvid: t.bvid, root: t.root, error: String(e?.message || e) })
      continue
    }
    if (!r || r.ok === false) { errors.push({ bvid: t.bvid, root: t.root, error: r?.why || '拉不到楼中楼' }); continue }
    const items = Array.isArray(r.replies) ? r.replies : (Array.isArray(r.items) ? r.items : [])
    const { cands, already } = filterReplies(items, {
      myMid: deps.myMid, myName: deps.myName, myRpid: t.myRpid, replied, minLen: deps.minLen, myLastAt: 0,
    })
    if (perThreadMax > 0 && already >= perThreadMax) { skipped += cands.length; continue }
    for (const c of cands) picked.push({ ...c, bvid: t.bvid, root: t.root, title: t.title || '' })
  }
  st.cursor = cursor
  st.lastAt = now
  return { ok: true, checked, total, cursor, picked, skipped, errors }
}

/** 从账本里拿「已经回过的 rpid」：ok===true 的 reply/replyback/comment 的 rpid（和 root） */
export function repliedFromLedger(ledger) {
  const s = new Set()
  for (const row of Array.isArray(ledger) ? ledger : []) {
    if (!row || row.ok !== true) continue
    const kind = row.kind ?? row.type
    if (kind !== 'reply' && kind !== 'replyback' && kind !== 'comment') continue
    const r = String(row.rpid ?? '').trim()
    if (r && r !== '0') s.add(r)
  }
  return s
}
