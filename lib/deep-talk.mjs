// lib/deep-talk.mjs —— 深聊审查（矩阵 :351）
// ============================================================================
// 吸收自 dsh-bili-interactor（lib/index.js checkBeforeReply + lib/danmaku.js reviewConversation / makeFarewell）。
// 同一个人、同一个视频下，来回聊满 N 轮（默认 10）就审一次：有营养吗 / 像真人吗 / 有推进吗。
// 判 stop=true → 生成最后一句（1-3 句、≤60 字、不骂人）+ 本地记进 ignored.json（不是 B 站拉黑）。
// 审查失败一律保守继续（宁可多聊两句，不误杀一个真人）。
// 纯逻辑 + 依赖注入：LLM / 账本 / dir 都由调用方给（index.js 接线见 lib/deep-talk.mjs 末尾 makeDeepTalk）。

import { isIgnored, addIgnored, countRounds } from './ignore.mjs'
import { pickTemplate } from './prompt-template.mjs'

export const DEEP_TALK_LIMIT = 10
export const FAREWELL_FALLBACK = '行了，跟你说话又累又没意思，这是最后一句。以后别 @ 我了。'
export const FAREWELL_MAX = 60

const cut = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

/** 审查用的提示词：三条标准 + 强制 JSON 输出 */
export function buildReviewPrompt({ title = '', theirLines = [], myLines = [], rounds = 0 } = {}) {
  const system = [
    '你在判断：这个网友我还要不要继续回。',
    '三条标准：1) 有营养吗（不是纯水/复读/谩骂/引流）2) 像真人吗（不是机器人/脚本）3) 有推进吗（话题有没有往前走，不是原地绕）',
    '只输出一个 JSON 对象：{"stop":true|false,"reason":"一句话","score":0-10}',
    '拿不准就 stop:false —— 宁可放过。',
  ].join('\n')
  const tl = (Array.isArray(theirLines) ? theirLines : [theirLines]).filter((x) => String(x ?? '').trim()).slice(-5)
  const ml = (Array.isArray(myLines) ? myLines : [myLines]).filter((x) => String(x ?? '').trim()).slice(-5)
  const lines = [
    `视频：${cut(title, 120) || '（未知）'}`,
    `已经来回聊了 ${Math.max(0, Number(rounds) || 0)} 轮，现在问：还要不要继续。`,
    '对方最近说的：',
    ...(tl.length ? tl.map((t, i) => `${i + 1}. ${cut(t, 200)}`) : ['（没有）']),
    '我最近说的：',
    ...(ml.length ? ml.map((t, i) => `${i + 1}. ${cut(t, 200)}`) : ['（没有）']),
  ]
  return { system, user: lines.join('\n') }
}

/** 解析审查结果；不是合法 JSON / 缺 stop → null（调用方保守继续） */
export function parseReviewVerdict(raw) {
  const s = String(raw ?? '')
  const m = s.match(/\{[\s\S]*\}/)
  if (!m) return null
  let o
  try { o = JSON.parse(m[0]) } catch { return null }
  if (!o || typeof o !== 'object' || typeof o.stop !== 'boolean') return null
  const n = Number(o.score)
  const score = Number.isFinite(n) ? Math.max(0, Math.min(10, n)) : null
  const reason = cut(o.reason, 120) || (o.stop ? '聊到头了' : '还有得聊')
  return { stop: o.stop, reason, score }
}

/** 审一次。失败/异常/看不懂 → { stop:false, reviewed:false }（保守继续） */
export async function reviewConversation({ ask, title = '', theirLines = [], myLines = [], rounds = 0, overrides = null } = {}) {
  if (typeof ask !== 'function') return { stop: false, reason: '没有可用的模型，保守继续', score: null, reviewed: false }
  const p = buildReviewPrompt({ title, theirLines, myLines, rounds })
  // 矩阵 :122：cfg.promptOverrides.review 只覆盖 user 段（素材），system 的 JSON 输出约束保留，parseReviewVerdict 仍可解析
  if (overrides) {
    const tl = (Array.isArray(theirLines) ? theirLines : [theirLines]).filter((x) => String(x ?? '').trim()).slice(-5)
    const ml = (Array.isArray(myLines) ? myLines : [myLines]).filter((x) => String(x ?? '').trim()).slice(-5)
    const ov = pickTemplate('review', '', overrides, {
      title: cut(title, 120) || '（未知）',
      rounds: Math.max(0, Number(rounds) || 0),
      theirLines: tl.map((t, i) => `${i + 1}. ${cut(t, 200)}`).join(String.fromCharCode(10)) || '（没有）',
      myLines: ml.map((t, i) => `${i + 1}. ${cut(t, 200)}`).join(String.fromCharCode(10)) || '（没有）',
    })
    if (ov) p.user = ov
  }
  let r
  try { r = await ask({ system: p.system, user: p.user, maxTokens: 200 }) } catch (e) {
    return { stop: false, reason: '审查出错，保守继续：' + cut(e?.message ?? e, 80), score: null, reviewed: false }
  }
  if (!r || r.ok === false || !String(r.text ?? '').trim()) {
    return { stop: false, reason: '审查没拿到结果，保守继续', score: null, reviewed: false }
  }
  const v = parseReviewVerdict(r.text)
  if (!v) return { stop: false, reason: '审查输出看不懂，保守继续', score: null, reviewed: false }
  return { ...v, reviewed: true }
}

/** 把模型写的最后一句洗干净：去 @ / 链接 / 引号 / 换行，截到 60 字 */
export function cleanFarewell(text) {
  let s = String(text ?? '')
    .replace(/\r?\n+/g, ' ')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/@[^\s@]+/g, '')
    .replace(/[“”"'「」『』]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (s.length > FAREWELL_MAX) s = s.slice(0, FAREWELL_MAX)
  return s
}

/** 最后一句。模型写不来（或空）→ 固定兜底句（不是沉默） */
export async function makeFarewell({ ask, title = '', theirLines = [], reason = '', rounds = 0 } = {}) {
  if (typeof ask === 'function') {
    try {
      const r = await ask({
        system: '你在告别一个聊不下去的网友。写最后一句：1-3 句、不超过 60 字、不骂人、不解释，只给态度。只输出这句话本身。',
        user: [
          `视频：${cut(title, 120) || '（未知）'}`,
          `聊了 ${Math.max(0, Number(rounds) || 0)} 轮。为什么到头：${cut(reason, 120) || '没营养'}`,
          ...(Array.isArray(theirLines) && theirLines.length ? ['他最近说的：' + cut(theirLines[theirLines.length - 1], 120)] : []),
        ].join('\n'),
        maxTokens: 100,
      })
      if (r && r.ok !== false) {
        const s = cleanFarewell(r.text)
        if (s) return s
      }
    } catch { /* 写不出来就走兜底 */ }
  }
  return FAREWELL_FALLBACK
}

/**
 * 深聊审查器。
 *   dir     数据目录（ignored.json 落这里）
 *   ledger  () => 账本行[]（guard-log；行要有 ok:true + kind/type:reply|replyback + bvid + toUid/uid）
 *   ask     ({system,user,maxTokens}) => {ok,text,via}（index.js 传 reasons.ask）
 *   limit   聊满几轮就审（默认 10；0 = 关）；也接受 () => number（读实时配置）
 * 返回 { check, getLimit }
 */
export function makeDeepTalk({ dir, ledger = () => [], ask = null, limit = DEEP_TALK_LIMIT, overrides = null } = {}) {
  const getOverrides = () => (typeof overrides === 'function' ? overrides() : overrides)
  const getLimit = () => {
    const v = typeof limit === 'function' ? limit() : limit
    const n = Number(v)
    return Number.isFinite(n) ? n : DEEP_TALK_LIMIT
  }
  const rows = () => { try { return ledger() } catch { return [] } }
  /**
   * 问一句：这个人、这个视频下，还能不能接着回？
   * 返回 { ok, skip, stop, rounds, limit, reviewed?, score?, reason, farewell? }
   *   skip:true  → 已经在不想理名单里（或刚被记进去），别再拿他当候选
   *   stop:true  → 这一轮到头了：用 farewell 发最后一句，之后不再理他（已记进 ignored.json）
   */
  async function check({ bvid, uid, uname = '', title = '', theirLines = [], myLines = [] } = {}) {
    const b = String(bvid ?? '').trim()
    const u = String(uid ?? '').trim()
    if (!b || !u || u === '0') return { ok: true, skip: false, stop: false, rounds: 0, limit: getLimit(), reason: '缺 bvid/uid，不审' }
    const lim = getLimit()
    const rounds = countRounds(rows(), b, u)
    if (lim <= 0) return { ok: true, skip: false, stop: false, rounds, limit: 0, reason: '深聊审查关着' }
    if (isIgnored(dir, b, u)) return { ok: true, skip: true, stop: true, rounds, limit: lim, reason: '不想理的人（之前已经聊到头）' }
    if (rounds < lim) return { ok: true, skip: false, stop: false, rounds, limit: lim }
    const rv = await reviewConversation({ ask, title, theirLines, myLines, rounds, overrides: getOverrides() })
    if (!rv.stop) {
      return { ok: true, skip: false, stop: false, rounds, limit: lim, reviewed: rv.reviewed, score: rv.score, reason: rv.reason }
    }
    const farewell = await makeFarewell({ ask, title, theirLines, reason: rv.reason, rounds })
    let saved = false
    try { saved = addIgnored(dir, { bvid: b, uid: u, uname, rounds, reason: cut('深聊 ' + rounds + ' 轮：' + rv.reason, 120) }) } catch { saved = false }
    return { ok: true, skip: false, stop: true, rounds, limit: lim, reviewed: rv.reviewed, score: rv.score, reason: rv.reason, farewell, ignored: saved }
  }
  return { check, getLimit }
}
