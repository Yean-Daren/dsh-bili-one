/**
 * lib/reply-guard.mjs —— 守护守卫：把「@我的 / 我视频下的评论」筛成值得回的一小撮。
 * ============================================================================
 * 只过滤，不发送、不写盘、不建队列（发送仍走 bili_reply，写闸照旧）。
 * 规则对齐参考实现（dsh-bili-pond）：剥表情/标点后的水评与广告直接丢掉，
 * 问句、够长的、带提问词的留下；再看白名单（可选）。
 *
 * 设计纪律：
 *   · 纯函数为主（parseWhitelist / worthReplying / normComment / guardPass），
 *     扫描器 makeReplyGuard 走注入依赖（msgfeed / reader / commentsDirect）。
 *   · 过滤原因逐条记账（skipped.byReason），排错了能查。
 */
import { existsSync, readFileSync, appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { commentsDirect } from './bili.mjs'
import { loadPollState, savePollState, emptyPollState, advanceCursor, addPending, prunePending } from './poll-guard.mjs'

export const GUARD_JUNK = /^(哈+|6+|顶+|第一|前排|来了|打卡|好耶|太棒了|支持|赞+|牛+|沙发|马克|mark|围观|路过|水)+$/i
export const GUARD_AD = /(加群|私信我|微信|vx|v信|qq群|代刷|互粉|互关|链接|https?:\/\/|www\.|淘|优惠券)/i

const HAN = /[\u4e00-\u9fff]/g
const ASK_WORD = /(吗|呢|么|怎么|如何|为什么|求|请问|能不能|有没有|多少|哪个)/

/** 白名单：`[\s,，、;；]+` 拆开，只留正整数（对齐参考实现 guardWhitelist 解析）。 */
export function parseWhitelist(raw) {
  const set = new Set()
  for (const tok of String(raw ?? '').split(/[\s,，、;；]+/)) {
    const n = Number(tok)
    if (Number.isInteger(n) && n > 0) set.add(n)
  }
  return set
}

/** 本地日期键 yyyy-mm-dd（guardAnswered 的 today 计数按它归属）。 */
export function dayKeyOf(ms) {
  const d = new Date(Number(ms) || 0)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/**
 * 「真回过」集合（对齐参考实现 guardAnswered）：
 * 只认 type==='reply' 且 ok===true 且带 rpid 的账本行；失败/草稿/其它类型一律不算。
 */
export function guardAnswered(entries = [], now = Date.now()) {
  const today = dayKeyOf(now)
  const all = new Set()
  const todaySet = new Set()
  for (const e of Array.isArray(entries) ? entries : []) {
    if (e?.type !== 'reply' || e.ok !== true) continue
    const r = String(e.rpid || '')
    if (!r) continue
    all.add(r)
    if (dayKeyOf(Number(e.ts) || 0) === today) todaySet.add(r)
  }
  return { all, today: todaySet }
}

/** 读账本尾部（最多 max 行，坏行跳过）。文件不在/读不了 = 空数组。 */
export function readGuardLog(file, max = 500) {
  try {
    if (!file || !existsSync(file)) return []
    const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim())
    const out = []
    for (const line of lines.slice(-Math.max(1, Number(max) || 500))) {
      try { out.push(JSON.parse(line)) } catch { /* 坏行跳过 */ }
    }
    return out
  } catch { return [] }
}

/** 读盘版 guardAnswered(file) → { all, today } */
export function readGuardAnswered(file, { max = 500, now = Date.now() } = {}) {
  return guardAnswered(readGuardLog(file, max), now)
}

/** 追加一行账本（失败不抛，记账失败不吃业务结果）。 */
export function appendGuardLog(file, entry) {
  try {
    if (!file) return false
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, JSON.stringify({ ...entry, ts: Number(entry?.ts) || Date.now() }) + '\n', 'utf8')
    return true
  } catch { return false }
}

/** 值不值得回：返回布尔。text 不是字符串直接 false。 */
export function worthReplying(text) {
  if (typeof text !== 'string') return false
  // 剥表情与标点空白（@ 不剥：B 站 @ 文本没有分隔符，剥了会把正文一起吃）
  const core = text.replace(/\[[^\]]*\]/g, '').replace(/[\s\p{P}\p{S}]+/gu, '')
  if (!core) return false
  if (GUARD_JUNK.test(core)) return false
  if (GUARD_AD.test(text)) return false
  const han = (text.match(HAN) || []).length
  if (/[?？]/.test(text) && text.length >= 3) return true
  if (han >= 6 || text.length >= 8) return true
  return ASK_WORD.test(text)
}

/** 评论原始对象 → 统一形状（与 msgfeed.atme 的 items 对齐，便于一起过 guardPass）。 */
export function normComment(c, extra = {}) {
  const rawText = typeof c?.content === 'string' ? c.content : (c?.content?.message ?? c?.content ?? '')
  return {
    kind: 'comment',
    id: Number(c?.rpid ?? 0),
    rpid: Number(c?.rpid ?? 0),
    root: Number(c?.root ?? 0),
    mid: Number(c?.mid ?? c?.member?.mid ?? 0),
    nickname: String(c?.nickname ?? c?.member?.uname ?? '').trim(),
    content: String(rawText).trim(),
    bvid: String(extra.bvid ?? c?.bvid ?? ''),
    aid: Number(extra.aid ?? c?.aid ?? c?.oid ?? 0),
    title: String(extra.title ?? c?.title ?? ''),
    at: Number(c?.at ?? c?.ctime ?? 0),
  }
}

/**
 * 一条过不过闸：返回 { pass, why }。
 * why: '' | 'self' | 'owner' | 'seen' | 'junk' | 'ad' | 'short' | 'not-wl'
 */
export function guardPass(item, { whitelist, selfUid = 0, ownerUid = 0, seen, answered, ignored } = {}) {
  const mid = Number(item?.mid || 0)
  if (ignored && typeof ignored === 'function') {
    try { if (ignored(item)) return { pass: false, why: 'ignored' } } catch { /* 判定失败不拦 */ }
  }
  if (selfUid && mid === Number(selfUid)) return { pass: false, why: 'self' }
  if (item?.kind === 'comment' && ownerUid && mid === Number(ownerUid)) return { pass: false, why: 'owner' }
  if (seen) {
    const k = seenKey(item)
    if (seen.has(k)) return { pass: false, why: 'seen' }
  }
  if (answered && answered.size) {
    const rid = String(item?.rpid || item?.id || '')
    if (rid && answered.has(rid)) return { pass: false, why: 'answered' }
  }
  const text = item?.content
  if (!worthReplying(text)) {
    // 细分原因，方便排查
    const core = typeof text === 'string' ? text.replace(/\[[^\]]*\]/g, '').replace(/[\s\p{P}\p{S}]+/gu, '') : ''
    if (core && GUARD_AD.test(text)) return { pass: false, why: 'ad' }
    if (core && GUARD_JUNK.test(core)) return { pass: false, why: 'junk' }
    return { pass: false, why: 'short' }
  }
  if (whitelist && whitelist.size && !whitelist.has(mid)) return { pass: false, why: 'not-wl' }
  return { pass: true, why: '' }
}

/** 去重键：评论用 rpid，@ 用 atId/reply 的 id。 */
export function seenKey(item) {
  if (!item) return ''
  // 同一条回复可能同时出现在「@我的」和「我视频评论区」——按 rpid 合一，别让同一条进两次候选
  if (item.kind === 'comment' || item.rpid) return `c:${item.rpid || item.id || 0}`
  return `a:${item.id || 0}`
}

/**
 * 纯过滤：给一批 items，返回 { picked, byReason }。
 * picked 每条带 why:'' 统一形状；byReason 记每条被丢的原因计数。
 */
export function filterGuard(items, { whitelist, selfUid = 0, ownerUid = 0, seen, answered, ignored, limit = 10 } = {}) {
  const picked = []
  const byReason = {}
  for (const it of items || []) {
    const r = guardPass(it, { whitelist, selfUid, ownerUid, seen, answered, ignored })
    if (r.pass) {
      picked.push(it)
      if (seen) seen.add(seenKey(it))
    } else byReason[r.why] = (byReason[r.why] || 0) + 1
  }
  return { picked: picked.slice(0, Math.max(0, Number(limit) || 0)), byReason }
}

/**
 * makeReplyGuard —— 扫描器（注入依赖，方便测试）：
 *   scan({ cred, selfUid, bvid, scope, limit, whitelist }) →
 *     { ok:true, scanned:{ats,comments,videos}, picked:[...], skipped:{byReason}, note }
 */
/**
 * 守护提示词注入：把候选排成一段「该回哪几条」的说明（带 rpid / 回复规矩）。
 * 空数组返回空串；非数组/超长内容自动截断，避免把提示词撑爆。
 */
export function guardPromptPart(items, { max = 5 } = {}) {
  const list = (Array.isArray(items) ? items : []).slice(0, Math.max(0, Number(max) || 0))
  if (!list.length) return ''
  const lines = list.map((it, i) => {
    const where = it.bvid ? `BV ${it.bvid}` : '评论区'
    const who = it.nickname || `uid ${it.mid || 0}`
    const txt = String(it.content || '').replace(/\s+/g, ' ').slice(0, 80)
    const rpid = it.rpid || it.id || 0
    const root = it.root ? ` root=${it.root}` : ''
    const bid = it.bvid ? ` bvid=${it.bvid}` : ''
    const toUid = it.mid ? ` toUid=${it.mid}` : '' // 被回复者 uid：bili_reply 照抄记进守护账本，深聊轮数按 (bvid,toUid) 统计
    const dt = it.deepTalk && it.deepTalk.stop && it.deepTalk.farewell ? `
   ⚠ 深聊到头（${it.deepTalk.rounds} 轮）：最后一句就说「${it.deepTalk.farewell}」，发完就别再理他` : ''
    return `${i + 1}. [${it.kind || 'comment'}] ${who}（${where}）：${txt}
   → bili_reply rpid=${rpid}${root}${bid}${toUid}${dt}`
  })
  return '[守护候选] 下面这些 @/评论值得回（回复用 bili_reply）：\n' + lines.join('\n')
    + '\n回复要求：1-3 句、≤120 字、末尾一个表情；没话说就跳过。'
}

/** 还没回过的守护候选：去掉账本里已回复（all 集合）的 rpid，保持原顺序。 */
export function pendingGuardItems(items, answered) {
  const done = answered instanceof Set ? answered : new Set(answered || [])
  return (Array.isArray(items) ? items : []).filter((it) => {
    const id = String(it?.rpid ?? it?.id ?? '')
    return id && !done.has(id)
  })
}

export function makeReplyGuard({
  msgfeed,
  reader,
  getCred = () => null,
  comments = commentsDirect,
  getAnswered = null,
  stateFile = '',
  isIgnored = null,
  now = () => Date.now(),
} = {}) {
  let memState = emptyPollState()
  return {
    async scan({ bvid = '', scope = 5, limit = 10, whitelist, watermark = false, quiet = false } = {}) {
      const cred = getCred()
      if (!cred) return { ok: false, why: '没有登录凭证（先 bili_login_start 扫码）' }
      const selfUid = Number(cred.dedeuserid) || 0
      const wl = whitelist instanceof Set ? whitelist : parseWhitelist(whitelist)
      const lim = Math.min(20, Math.max(1, Number(limit) || 10))

      // 视频清单：给了 bvid 就只扫这一条；否则扫自己的最近 scope 条投稿
      let bvids = []
      let titles = {}
      if (bvid) {
        bvids = [String(bvid).trim()]
      } else if (reader?.userVideos && selfUid) {
        const uv = await reader.userVideos(String(selfUid), { pn: 1, ps: Math.min(20, Math.max(1, Number(scope) || 5)), order: 'pubdate' }, cred)
        if (!uv.ok) return { ok: false, why: '取自己投稿失败：' + uv.why }
        bvids = (uv.data?.vlist || []).map((v) => v.bvid).filter(Boolean)
        for (const v of uv.data?.vlist || []) titles[v.bvid] = String(v.title || '')
      }

      // @ 通道
      let ats = []
      if (msgfeed?.atme) {
        const atRes = await msgfeed.atme(30, false)
        if (atRes?.ok) ats = (atRes.items || []).map((it) => ({ ...it, kind: 'at' }))
      }

      // 评论通道
      const commentsOut = []
      for (const bv of bvids) {
        const r = await comments(bv, cred, { ps: 20, pn: 1, sort: watermark ? 1 : 2 })
        if (!r?.ok) continue
        const aid = r.data?.aid || 0
        for (const c of r.data?.comments || []) {
          commentsOut.push(normComment(c, { bvid: bv, aid, title: titles[bv] || '' }))
        }
      }

      const seen = new Set()
      const ans = typeof getAnswered === 'function' ? getAnswered() : null
      const answered = ans?.all instanceof Set ? ans.all : new Set()

      // 投稿轮询守卫（矩阵 :195，lib/poll-guard.mjs）：
      //   watermark=true 时才走水位：按视频 aid 第一次只记位置（baseline），之后只吐新于水位的评论；
      //   新评论进 pending（rpid 去重、上限 60），真回过的（answered）从 pending 清掉；
      //   quiet=true（安静时段 hold）：只攒 pending，不吐 picked。
      let wm = null
      let commentCand = commentsOut
      if (watermark) {
        const st = stateFile ? loadPollState(stateFile) : memState
        const nowSec = Math.floor(now() / 1000)
        const byAid = new Map()
        for (const c of commentsOut) {
          const k = String(c.aid || c.bvid || '')
          if (!byAid.has(k)) byAid.set(k, [])
          byAid.get(k).push(c)
        }
        let baselines = 0
        const fresh = []
        for (const [aid, items] of byAid) {
          const adv = advanceCursor(st.cursors, aid, items, nowSec)
          if (adv.baseline) baselines += 1
          else fresh.push(...adv.fresh)
        }
        const merged = addPending(st.pending, fresh)
        const pruned = prunePending(merged.pending, answered)
        st.pending = pruned.pending
        st.lastPoll = now()
        if (stateFile) savePollState(stateFile, st)
        else memState = st
        commentCand = st.pending
        wm = { baselines, fresh: fresh.length, added: merged.added, pending: st.pending.length, pruned: pruned.removed }
      }

      const all = [...ats.map((a) => ({ ...a, kind: 'at' })), ...commentCand]
      const hold = !!(watermark && quiet)
      const { picked, byReason } = hold
        ? { picked: [], byReason: {} }
        : filterGuard(all, { whitelist: wl, selfUid, ownerUid: 0, seen, answered, ignored: isIgnored, limit: lim })

      return {
        ok: true,
        via: 'direct',
        scanned: { ats: ats.length, comments: commentsOut.length, videos: bvids.length },
        picked: picked.map((it) => ({
          kind: it.kind, id: it.id, rpid: it.rpid, root: it.root, mid: it.mid,
          nickname: it.nickname, content: it.content, bvid: it.bvid, aid: it.aid,
          title: it.title, at: it.at,
        })),
        skipped: { byReason },
        answered: { total: answered.size, today: ans?.today instanceof Set ? ans.today.size : 0 },
        ...(wm ? { watermark: wm, hold, pending: wm.pending } : {}),
        note: hold
          ? '安静时段：新评论先攒着（pending），不吐候选'
          : (picked.length ? '这些值得回；要回就 bili_reply(bvid, text, root, rpid)' : '这轮没有值得回的（或全被规则滤掉）'),
      }
    },
  }
}
