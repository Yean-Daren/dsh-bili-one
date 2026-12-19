/**
 * lib/axis-suggest.mjs —— 从现有池子里挖「子簇建议」（tag DF + 两两共现 PMI）+ 模型复核
 * ============================================================================
 * 吸收自 dsh-bili-jar lib/tree.mjs suggestSubs() / lib/tree-review.mjs reviewClusters()：
 *   ① 种子词 DF + 两两共现 PMI；泛 tag 用「与所有共现词 PMI 中位数」判（低 = 跟谁都不特别）
 *   ② 跨轴去重：别的轴的检索词不当候选；本轴已有的词/分组/子簇词不重复挖
 *   ③ PMI 阈值自适应：候选对 PMI 中位数，clamp 到 [0.15, 0.8]（样本太少退回 0.2）
 *   ④ review=1：把「轴 + 检索词 + 已有子簇 + 候选词/同簇词/命中数/样本标题」交给模型，
 *      判「要不要 / 起个能当标签的名字 / 说一句为什么」；模型没提到的候选宁可不采纳
 * 挖出来的只是**建议**，不自动写进树（要人点 POST /tree）。
 * 纯函数 + 注入 ask（lib/reasons.mjs 的 call：直连 DeepSeek 优先、宿主 llm 回落）。
 */
import { AXIS_BASE } from './axis-tree.mjs'

/** B站 活动/系列/纯装饰标签：跟谁都能共现，没有分类意义 */
export const GENERIC = new Set([
  '必剪创作', '直播', '高能', '生活记录', 'vlog', '原创', '日常', '记录', '自制', '剪辑',
  '科技猎手', 'b站ai无限竞技场', '请回答这个时代', '双11', '双十一', '新品测评官',
  '搞笑', '娱乐', '热门', '推荐', '分享',
])

export const CLUSTER_DEFAULTS = { maxClusters: 4, minDf: 3, minPair: 2 }

export const REVIEW_SYSTEM = [
  '你在帮一个人整理他的 B站 兴趣轴。',
  '下面这根轴会拿去搜索，所以它的「子簇」必须是**能当搜索词用的内容方向**。',
  '',
  '每个候选都要判断，标准只有三条：',
  '① 它是不是这根轴的一个真实细分方向（比如「时政」下的「美国」「俄乌」）？',
  '② 它是不是 B站 的活动标签、官方系列名、UP 主个人品牌、或者纯装饰词？——是就丢掉。',
  '③ 它是不是已经属于别的轴，或者跟已有子簇重复？——是就丢掉，重复的保留已有那个。',
  '',
  '留下的候选，再给它一个能当标签用的中文名：2–6 个字，像一个分类，不像一句话。',
  '（「蓝牙耳机推荐」→「蓝牙耳机」；「ai编程」→「AI 编程」；「美国」就保持「美国」）',
  '',
  '只输出 JSON 数组，不要代码块、不要解释：',
  '[{"i":1,"keep":true,"name":"美国","why":"时政的稳定细分方向"},{"i":2,"keep":false,"why":"B站活动标签，不是内容分类"}]',
].join('\n')

const clip = (s, n) => String(s || '').slice(0, n)

/**
 * 从池子里给某根轴挖子簇候选（不调模型）。
 * @param {object[]} items 池子（可带 tags: string[]）
 * @param {string} axis
 * @param {{search?:string[], groups?:string[][], subs?:{name:string, terms?:string[]}[]}} node 合并后的轴节点
 * @param {{maxClusters?:number, minDf?:number, minPair?:number, bases?:object}} [opts]
 */
export function suggestSubs(items, axis, node, opts = {}) {
  const maxClusters = Math.max(1, Number(opts.maxClusters) || CLUSTER_DEFAULTS.maxClusters)
  const minDf = Math.max(1, Number(opts.minDf) || CLUSTER_DEFAULTS.minDf)
  const minPair = Math.max(1, Number(opts.minPair) || CLUSTER_DEFAULTS.minPair)
  const bases = opts.bases || AXIS_BASE
  const n0 = node || {}

  const known = new Set()
  for (const w of n0.search || []) known.add(String(w).toLowerCase())
  for (const g of n0.groups || []) for (const w of g) known.add(String(w).toLowerCase())
  for (const sub of n0.subs || []) for (const w of sub.terms || []) known.add(String(w).toLowerCase())

  // 别的轴占用的核心词（只用检索词，不用整张领域词表——误杀太多）
  const otherTerms = new Set()
  for (const [name, other] of Object.entries(bases || {})) {
    if (name === axis) continue
    for (const w of other?.search || []) otherTerms.add(String(w).toLowerCase())
  }

  const rows = (Array.isArray(items) ? items : []).filter((it) => it && typeof it === 'object')
  const n = rows.length || 1

  const df = new Map()
  const pair = new Map() // tag -> Map(other -> 共现条数)
  const bump = (a, b) => {
    let m = pair.get(a)
    if (!m) { m = new Map(); pair.set(a, m) }
    m.set(b, (m.get(b) || 0) + 1)
  }
  const pairCount = (a, b) => {
    const m = pair.get(a)
    return (m && m.get(b)) || 0
  }

  for (const it of rows) {
    const tags = Array.from(new Set(
      (Array.isArray(it.tags) ? it.tags : []).map((x) => String(x).toLowerCase().trim()).filter(Boolean),
    )).filter((t) => !known.has(t) && !GENERIC.has(t) && t.length >= 2 && !otherTerms.has(t))
    for (const t of tags) df.set(t, (df.get(t) || 0) + 1)
    for (let i = 0; i < tags.length; i++) {
      for (let j = i + 1; j < tags.length; j++) {
        bump(tags[i], tags[j])
        bump(tags[j], tags[i])
      }
    }
  }

  const pmi = (x, y) => {
    const c = pairCount(x, y)
    if (!c) return 0
    const px = (df.get(x) || 0) / n
    const py = (df.get(y) || 0) / n
    const pxy = c / n
    if (!px || !py || !pxy) return 0
    return Math.log(pxy / (px * py))
  }

  /** 泛度 = 该 tag 与所有共现 tag 的 PMI 中位数（低 = 跟谁都不特别） */
  const specificity = (t) => {
    const mates = pair.get(t)
    if (!mates || !mates.size) return 0
    const vals = []
    for (const [other, c] of mates.entries()) {
      if (c >= minPair) vals.push(pmi(t, other))
    }
    if (!vals.length) return 0
    vals.sort((a, b) => a - b)
    return vals[Math.floor(vals.length / 2)]
  }

  const candidates = []
  for (const [tag, c] of df.entries()) {
    if (c < minDf) continue
    const spec = specificity(tag)
    // 高频 + 不特别 ⇒ 泛 tag，丢掉
    if (c / n >= 0.45 && spec < 0.3) continue
    candidates.push({ tag, df: c, spec })
  }
  candidates.sort((a, b) => b.df - a.df || b.spec - a.spec)

  // 自适应阈值：候选对 PMI 中位数，clamp 到 [0.15, 0.8]
  const pairVals = []
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const a = candidates[i].tag
      const b = candidates[j].tag
      if (pairCount(a, b) < minPair) continue
      pairVals.push(pmi(a, b))
    }
  }
  pairVals.sort((a, b) => a - b)
  const median = pairVals.length ? pairVals[Math.floor(pairVals.length / 2)] : 0.2
  const threshold = Math.max(0.15, Math.min(0.8, median))

  const used = new Set()
  const clusters = []
  for (const cand of candidates) {
    if (clusters.length >= maxClusters) break
    if (used.has(cand.tag)) continue
    const mates = candidates
      .filter((x) => x.tag !== cand.tag && !used.has(x.tag))
      .map((x) => ({ tag: x.tag, s: pmi(cand.tag, x.tag), c: pairCount(cand.tag, x.tag) }))
      .filter((x) => x.c >= minPair && x.s >= threshold)
      .sort((a, b) => b.s - a.s)
      .slice(0, 3)
      .map((x) => x.tag)
    const terms = [cand.tag, ...mates]
    for (const t of terms) used.add(t)
    const samples = rows
      .filter((it) => (Array.isArray(it.tags) ? it.tags : []).some((x) => String(x).toLowerCase().trim() === cand.tag))
      .slice(0, 3)
      .map((it) => String(it.title || '').slice(0, 40))
    clusters.push({ name: cand.tag, terms, df: cand.df, spec: Number(cand.spec.toFixed(2)), samples })
  }

  const loose = candidates
    .filter((x) => !used.has(x.tag))
    .slice(0, 8)
    .map((x) => ({ tag: x.tag, df: x.df }))

  return {
    axis,
    sampled: rows.length,
    threshold: Number(threshold.toFixed(2)),
    clusters,
    loose,
  }
}

/**
 * 组装模型复核的提示词（把候选交给模型判要不要/起名/说为什么）。
 * @param {{axis:string, node?:object, clusters:object[]}} opts
 */
export function buildReviewPrompt({ axis, node = {}, clusters = [] } = {}) {
  const existing = (node.subs || []).map((s) => s.name).join('、') || '（还没有）'
  const list = (Array.isArray(clusters) ? clusters : [])
    .map((c, i) => [
      `${i + 1}. 候选词：${c.name}`,
      `   同簇词：${(c.terms || []).join(' / ')}`,
      `   命中 ${c.df} 条`,
      c.samples?.length ? `   样本标题：${c.samples.map((t) => clip(t, 34)).join(' ｜ ')}` : '',
    ].filter(Boolean).join('\n'))
    .join('\n')
  const user = [
    `轴：${axis}`,
    `这根轴现在的检索词：${(node.search || []).join('、') || '（无）'}`,
    `已有子簇：${existing}`,
    '',
    '候选：',
    list,
  ].join('\n')
  return { system: REVIEW_SYSTEM, user }
}

/**
 * 解析模型返回的 JSON 数组（容忍代码块 / 前后解释文字）。
 * @returns {null|object[]}
 */
export function parseReviewText(text) {
  const s = String(text || '')
  let arr = null
  try {
    const m = s.match(/\[[\s\S]*\]/)
    arr = JSON.parse(m ? m[0] : s)
  } catch { arr = null }
  return Array.isArray(arr) ? arr : null
}

/**
 * 模型复核候选子簇：kept / dropped / 没提到的候选（宁可不采纳）。
 * @param {{system:string,user:string,maxTokens?:number}} p
 * @param {{ask:Function, clusters:object[]}} o ask({system,user,maxTokens}) → {ok,text,via}
 * @returns {Promise<{ok:boolean, kept:object[], dropped:object[], note:string}>}
 */
export async function reviewClusters(promptIn, { ask, clusters = [] } = {}) {
  const list = Array.isArray(clusters) ? clusters : []
  if (!list.length) return { ok: false, kept: [], dropped: [], note: '没有候选' }
  if (typeof ask !== 'function') return { ok: false, kept: [], dropped: [], note: '没有可用的模型调用' }
  let r
  try {
    r = await ask({ ...promptIn, maxTokens: Number(promptIn?.maxTokens) || 1200 })
  } catch (e) {
    return { ok: false, kept: [], dropped: [], note: `模型调用失败：${String(e?.message || e).slice(0, 200)}` }
  }
  const text = r && r.ok ? String(r.text || '') : ''
  if (!text.trim()) return { ok: false, kept: [], dropped: [], note: `模型没返回：${(r && r.via) || '空'}` }
  const arr = parseReviewText(text)
  if (!arr) return { ok: false, kept: [], dropped: [], note: '模型返回不是 JSON' }

  const kept = []
  const dropped = []
  for (const row of arr) {
    const idx = Number(row?.i) - 1
    const c = list[idx]
    if (!c) continue
    const why = clip(row?.why, 60)
    if (!row?.keep) { dropped.push({ seed: c.name, why }); continue }
    const name = clip(row?.name, 12).trim() || c.name
    kept.push({ name, terms: c.terms, df: c.df, why })
  }
  // 模型没提到的候选：宁可不采纳，也别塞进树里
  for (let i = 0; i < list.length; i++) {
    const c = list[i]
    if (!arr.some((row) => Number(row?.i) - 1 === i)) dropped.push({ seed: c.name, why: '模型没提，先不用' })
  }
  return { ok: kept.length > 0, kept, dropped, note: kept.length ? '' : '模型一条都没留' }
}
