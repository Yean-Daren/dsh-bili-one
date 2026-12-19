// lib/affect-evidence.mjs — 矩阵 :314–:318
// 心情证据链（公开素材 + 逐字引文）· 覆盖校验 · 双模型对抗归纳 · 记忆访问记账/游标 · 记忆作用域 8 场景
import { createHash } from 'node:crypto'

const HOUR = 3600 * 1000

// ===== :314 心情必须挂在「公开素材 + 逐字引文」证据链上 =====
const materialSource = (e) => Boolean(e) && e.kind === 'video-read' && e.publicMaterial === true

export function topicKind(topic) {
  const sources = Array.isArray(topic?.sources) ? topic.sources : []
  if (sources.length === 0) return 'unsupported'
  if (sources.some((e) => e && e.kind === 'received')) return 'conversation'
  const ids = Array.isArray(topic.sourceEventIds) ? topic.sourceEventIds : []
  const linked = ids.length > 0 && ids.every((id) => sources.some((e) => e && e.id === id && materialSource(e)))
  return sources.every(materialSource) && linked ? 'material' : 'unsupported'
}

export function quoteGrounded(topic, text) {
  const quotes = []
  if (Array.isArray(topic?.evidence)) for (const e of topic.evidence) if (typeof e?.quote === 'string') quotes.push(e.quote)
  if (typeof topic?.quote === 'string') quotes.push(topic.quote)
  if (typeof text !== 'string' || quotes.length === 0) return false
  return quotes.every((q) => q.length >= 4 && text.includes(q))
}

export const TOPIC_FRESH_MS = 24 * HOUR

export function freshTopic(topic, at) {
  if (!topic || !Number.isFinite(topic.createdAt) || !Number.isFinite(at)) return false
  const cutoff = at - TOPIC_FRESH_MS
  if (topic.createdAt < cutoff) return false
  const ats = (Array.isArray(topic.sources) ? topic.sources : []).map((s) => Number(s?.at)).filter(Number.isFinite)
  return ats.every((x) => x >= cutoff)
}

export function selectable(topic, at, text) {
  return (
    topic?.status === 'open' &&
    !topic?.creditReleased &&
    Number.isFinite(topic?.expiresAt) &&
    topic.expiresAt > at &&
    (topic?.deferUntil ?? 0) <= at &&
    topicKind(topic) === 'material' &&
    quoteGrounded(topic, text)
  )
}

// ===== :315 覆盖校验：模型对每个 topic 输出 {topicId, covered, quote}，quote 必须逐字在正文里 =====
export function parseCoverage(raw, text, topicIds) {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > 4096) throw new Error('覆盖校验回包过大或不是字符串')
  let obj
  try {
    obj = JSON.parse(raw)
  } catch {
    throw new Error('覆盖校验不是合法 JSON')
  }
  const list = Array.isArray(obj) ? obj : Array.isArray(obj?.coverages) ? obj.coverages : [obj]
  const want = Array.isArray(topicIds) ? new Set(topicIds) : null
  const out = []
  for (const it of list) {
    if (!it || typeof it !== 'object') throw new Error('覆盖校验形状不对')
    if (typeof it.topicId !== 'string' || !it.topicId) throw new Error('覆盖校验缺 topicId')
    if (want && !want.has(it.topicId)) throw new Error(`覆盖校验里冒出未知 topicId：${it.topicId}`)
    if (typeof it.covered !== 'boolean') throw new Error('覆盖校验缺 covered 布尔')
    const quote = it.quote ?? ''
    if (typeof quote !== 'string') throw new Error('覆盖校验 quote 不是字符串')
    if (it.covered && (quote.length < 4 || typeof text !== 'string' || !text.includes(quote))) throw new Error('覆盖校验引文不在正文里')
    out.push({ topicId: it.topicId, covered: it.covered, quote })
  }
  if (want) for (const id of want) if (!out.some((x) => x.topicId === id)) throw new Error(`覆盖校验漏了 topicId：${id}`)
  return out
}

// ===== :316 双模型对抗归纳：generate 出候选 → review 独立 accept/clarify/reject =====
export const REVIEW_ACTIONS = ['accept', 'clarify', 'reject']

export async function dualModelInduce({ generate, review, source, context = '' } = {}) {
  if (typeof generate !== 'function' || typeof review !== 'function') throw new Error('双模型对抗归纳需要 generate 与 review 两个函数')
  const rawCands = await generate(source, context)
  if (!Array.isArray(rawCands)) throw new Error('generate 没有返回候选数组')
  const seen = new Set()
  const cands = []
  rawCands.forEach((c, i) => {
    const key = String(c?.key ?? `c${i}`)
    if (seen.has(key)) throw new Error(`候选 key 重复：${key}`)
    seen.add(key)
    cands.push({ ...c, key })
  })
  if (cands.length === 0) return { candidates: [], decisions: [], accepted: [], clarified: [], rejected: [] }
  const rawReview = await review(cands, source, context)
  const list = Array.isArray(rawReview) ? rawReview : Array.isArray(rawReview?.decisions) ? rawReview.decisions : null
  if (!list) throw new Error('review 没有返回 decisions 数组')
  const byKey = new Map()
  for (const d of list) {
    if (!d || typeof d.key !== 'string') throw new Error('review 决策缺 key')
    if (!seen.has(d.key)) throw new Error(`review 冒出未知候选：${d.key}`)
    if (byKey.has(d.key)) throw new Error(`review 对同一候选给了两个决策：${d.key}`)
    const action = String(d.action || '')
    if (!REVIEW_ACTIONS.includes(action)) throw new Error(`review 动作非法：${action}`)
    const reason = String(d.reason ?? '').trim()
    if (!reason) throw new Error(`review 没给依据：${d.key}`)
    byKey.set(d.key, { key: d.key, action, reason })
  }
  const decisions = cands.map((c) => byKey.get(c.key) ?? { key: c.key, action: 'reject', reason: '审核未覆盖这条候选（保守拒绝）' })
  const withDec = cands.map((c) => ({ candidate: c, decision: decisions.find((d) => d.key === c.key) }))
  return {
    candidates: cands,
    decisions,
    accepted: withDec.filter((x) => x.decision.action === 'accept'),
    clarified: withDec.filter((x) => x.decision.action === 'clarify'),
    rejected: withDec.filter((x) => x.decision.action === 'reject'),
  }
}

// ===== :317 记忆访问记账 access{useMass, effectiveUseCount} + 检索游标 base64url+fingerprint，失配即拒 =====
export function emptyAccessState() {
  return { access: {} }
}

export function validateAccess(state) {
  if (!state || typeof state !== 'object' || !state.access || typeof state.access !== 'object') throw new Error('动态访问状态无效')
  for (const v of Object.values(state.access)) {
    if (!v || !Number.isInteger(v.version) || v.version < 1 || !Number.isFinite(v.useMass) || v.useMass < 0 || v.useMass > 32 || !Number.isSafeInteger(v.effectiveUseCount) || v.effectiveUseCount < 0) throw new Error('动态访问状态无效')
  }
  return state
}

export function recordAccess(state, { id, version = 1, view, receipt, wanted = 1 } = {}) {
  validateAccess(state)
  if (typeof id !== 'string' || !id) throw new Error('访问记账缺记忆 id')
  if (!Number.isInteger(version) || version < 1) throw new Error('访问记账 version 无效')
  if (!Number.isFinite(wanted) || wanted < 0 || wanted > 32) throw new Error('访问记账 wanted 超出 0..32')
  const weight = Number(receipt?.weight ?? 0)
  if (!Number.isFinite(weight) || weight < 0 || weight > wanted) throw new Error('访问记账收据 weight 越界')
  const cur = state.access[id]
  const same = cur && cur.version === version
  const prevMass = same ? cur.useMass : 0
  const prevCount = same ? cur.effectiveUseCount : 0
  const viewMass = Number.isFinite(view?.useMass) ? view.useMass : prevMass
  const next = {
    version,
    useMass: Math.max(0, Math.min(32, viewMass + wanted - weight)),
    effectiveUseCount: weight === 0 ? prevCount + 1 : prevCount,
  }
  state.access[id] = next
  return next
}

export function cursorEncode(payload) {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
}

export function cursorDecode(value, fingerprint) {
  try {
    if (typeof value !== 'string' || !value) throw new Error('empty')
    const c = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))
    if (fingerprint !== undefined && c?.fingerprint !== fingerprint) throw new Error('fp')
    return c
  } catch {
    throw new Error('检索游标失效，请重新检索')
  }
}

export function fingerprintOf(x) {
  return createHash('sha256').update(typeof x === 'string' ? x : JSON.stringify(x)).digest('hex').slice(0, 16)
}

export function pageByCursor(items, { cursor = null, limit = 20 } = {}) {
  if (!Array.isArray(items)) throw new Error('分页缺数据数组')
  const lim = Number.isInteger(limit) && limit > 0 ? limit : 20
  const fp = fingerprintOf(items.map((x) => JSON.stringify(x)))
  const offset = cursor ? Number(cursorDecode(cursor, fp).offset) : 0
  if (!Number.isInteger(offset) || offset < 0 || offset > items.length) throw new Error('目录分页位置无效')
  const page = items.slice(offset, offset + lim)
  const next = offset + lim < items.length ? cursorEncode({ fingerprint: fp, offset: offset + lim }) : null
  return { items: page, cursor: next, total: items.length }
}

// ===== :318 记忆作用域 8 场景枚举（公开场景只放 public/已发内容） =====
export const SCENES = ['private-reply', 'private-recommendation', 'public-comment', 'reply', 'public-recommendation', 'local-management', 'private', 'public']

export const publicScene = (scene) => ['public', 'public-comment', 'reply', 'public-recommendation'].includes(scene)

export function assertScene(scene) {
  if (!SCENES.includes(scene)) throw new Error('未知记忆场景')
  return scene
}

export function visible(item, scene) {
  assertScene(scene)
  if (!item || typeof item !== 'object') return false
  return !publicScene(scene) || item.visibility === 'public' || item.data?.visibility === 'public' || item.kind === 'video-read' || (item.kind === 'sent' && item.channel === 'comment')
}

export function inScope(m, scene) {
  if (!visible(m, scene)) return false
  if (Array.isArray(m.scope?.scenes) && !m.scope.scenes.includes(scene) && !['private', 'public', 'local-management'].includes(scene)) return false
  const scope = m.scope?.scene
  return !scope || scope === 'all' || scope === scene || (scope === 'public' && publicScene(scene)) || (scope === 'private' && !publicScene(scene)) || (scope === 'recommend' && scene.includes('recommendation')) || scene === 'local-management'
}
