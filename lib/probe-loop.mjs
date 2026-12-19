// lib/probe-loop.mjs —— 探针 → 确认 → 画像 overlay → 推荐 闭环（矩阵 §5.2 :330）
// ============================================================================
// 吸收自 openbiliclaw 的「探针」四态闭环：系统抛一条待确认的小问题（探针），
// 人/模型答 confirm / reject / defer / chat：
//   confirm → 该 topic 进画像 overlay 正权重（liked）
//   reject  → 进负权重（rejected），推荐里降权
//   defer   → 先搁着，next() 在 open 都翻完之后再把它翻出来
//   chat    → 想聊两句，不产生权重，只留 note 作依据
// 纯本地落盘（<data>/probe.json），不联网、不发写请求；坏文件当空账本读，不抛。
// ============================================================================
import { atomicWriteJson, readJson } from './state.mjs'

export const PROBE_FILE_NAME = 'probe.json'
export const PROBE_STATUSES = ['open', 'confirmed', 'rejected', 'deferred', 'chat']
export const PROBE_VERDICTS = ['confirm', 'reject', 'defer', 'chat']
export const MAX_PROBES = 200

const VERDICT_STATUS = { confirm: 'confirmed', reject: 'rejected', defer: 'deferred', chat: 'chat' }

function clip(s, n) {
  const t = String(s ?? '').trim()
  return t.length > n ? t.slice(0, n) : t
}

export function emptyProbeStore() {
  return { v: 1, items: [] }
}

/** 探针 id：时间可排序 + 两位随机防同毫秒撞车（人能读，不用 uuid） */
export function newProbeId(now = Date.now(), rand = Math.random()) {
  const n = Number(now) > 0 ? Math.floor(Number(now)) : Date.now()
  const r = Math.floor(Math.min(0.999999, Math.max(0, Number(rand) || 0)) * 1296)
  return 'p' + n.toString(36) + r.toString(36).padStart(2, '0')
}

/** 读账本；缺文件 / 坏 JSON / 形状不对都返回空账本（不抛） */
export function readProbeStore(file) {
  const raw = readJson(file, null)
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) return emptyProbeStore()
  return { v: Number(raw.v) || 1, items: raw.items.filter((it) => it && typeof it === 'object' && it.id) }
}

/** 画像 overlay：从已确认 / 已否掉的探针折叠出 { liked, rejected, weights } */
export function buildOverlay(items = []) {
  const weights = {}
  for (const it of items) {
    const topic = String(it?.topic || '').trim()
    if (!topic) continue
    if (it.status === 'confirmed') weights[topic] = (weights[topic] || 0) + 1
    else if (it.status === 'rejected') weights[topic] = (weights[topic] || 0) - 1
  }
  const topics = Object.keys(weights)
  return {
    liked: topics.filter((t) => weights[t] > 0),
    rejected: topics.filter((t) => weights[t] < 0),
    weights,
  }
}

/** 候选条目的可匹配文本：标题 + 作者 + 简介 + 标签 */
export function candidateText(it) {
  if (!it) return ''
  const tags = Array.isArray(it.tags) ? it.tags.join(' ') : (it.tag ? String(it.tag) : '')
  return [it.title, it.author, it.owner && it.owner.name, it.desc, it.description, tags]
    .filter((x) => x != null && x !== '')
    .join(' ')
}

/** 单条候选的 overlay 增量：命中 topic 就加上/扣掉权重（单字 topic 不参与，防误伤） */
export function probeDelta(item, overlay, { likedBoost = 2, rejectedPenalty = 3 } = {}) {
  const text = candidateText(item).toLowerCase()
  const weights = overlay?.weights || {}
  const hits = []
  let delta = 0
  for (const [topic, w] of Object.entries(weights)) {
    const t = String(topic).toLowerCase()
    if (t.length < 2) continue
    if (!text.includes(t)) continue
    hits.push(topic)
    delta += w > 0 ? likedBoost : -rejectedPenalty
  }
  return { delta, hits }
}

/** 用 overlay 重排候选（确定性：分数相同保持原序），不修改入参 */
export function applyOverlay(items = [], overlay, opts = {}) {
  const list = Array.isArray(items) ? items : []
  const weights = overlay?.weights || {}
  if (!Object.keys(weights).length) return list.slice()
  const decorated = list.map((it, idx) => {
    const d = probeDelta(it, overlay, opts)
    const base = Number(it && it._score)
    const score = (Number.isFinite(base) ? base : 0) + d.delta
    return { it, idx, score, delta: d.delta, hits: d.hits }
  })
  decorated.sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
  return decorated.map((x) => ({ ...x.it, _probe: { delta: x.delta, hits: x.hits } }))
}

function nextOf(items) {
  return items.find((i) => i.status === 'open') || items.find((i) => i.status === 'deferred') || null
}

/** 探针账本：ask / answer / next / overlay / rank 一套 */
export function makeProbeStore({ file, now = () => Date.now() } = {}) {
  const load = () => readProbeStore(file)
  const save = (st) => {
    let items = st.items
    if (items.length > MAX_PROBES) items = items.slice(items.length - MAX_PROBES)
    atomicWriteJson(file, { v: 1, items })
  }
  return {
    list() { return load().items },
    next() { return nextOf(load().items) },
    ask({ topic, question, source = '' } = {}) {
      const q = clip(question, 300)
      const tp = clip(topic, 60)
      if (!q) return { ok: false, why: '探针缺 question' }
      if (!tp) return { ok: false, why: '探针缺 topic' }
      const st = load()
      const it = {
        id: newProbeId(now()),
        topic: tp,
        question: q,
        ...(source ? { source: clip(source, 80) } : {}),
        status: 'open',
        askedAt: new Date(now()).toISOString(),
      }
      st.items.push(it)
      save(st)
      return { ok: true, item: it, next: it }
    },
    answer(id, verdict, { note = '' } = {}) {
      const v = String(verdict || '').trim().toLowerCase()
      if (!PROBE_VERDICTS.includes(v)) return { ok: false, why: `verdict 只能是 ${PROBE_VERDICTS.join('/')}` }
      const st = load()
      const it = st.items.find((x) => x.id === id)
      if (!it) return { ok: false, why: '找不到这个探针 id' }
      if (it.status !== 'open' && it.status !== 'deferred') return { ok: false, why: `这条已经答过了（${it.status}）` }
      it.status = VERDICT_STATUS[v]
      it.answeredAt = new Date(now()).toISOString()
      if (note) it.note = clip(note, 300)
      save(st)
      return { ok: true, item: it, overlay: buildOverlay(st.items), next: nextOf(st.items) }
    },
    overlay() { return buildOverlay(load().items) },
    rank(items) { return applyOverlay(items, buildOverlay(load().items)) },
  }
}
