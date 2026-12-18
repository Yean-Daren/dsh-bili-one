// lib/learned.mjs —— 学说话（矩阵 :350）
// ============================================================================
// 吸收自 dsh-bili-interactor lib/learn.js（大肥鱼的「写作规律本」）。
// 记的是**规律**，不是句子：
//   kind='rule'  写作准则 —— 可执行的动作（「先给反应再给理由」）
//   kind='quote' 例句 —— 只用来感受语感，明确禁止照抄
// 存储：<dataDir>/learned.jsonl，一行一条，只追加（规则去重改加分）。
// 读的时候坏行跳过；没数据就返回空块，**绝不让一个坏文件挡住扫描/评论**。
//
// 本模块只做纯逻辑（读写文件用传入路径），index.js 负责接线。

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const KINDS = ['rule', 'quote']
export const DEFAULT_LIMIT = 8
export const MAX_RECORDS = 400
export const MAX_TEXT = 500

/** learned.jsonl 的路径（跟 paths 同一棵树：<dataDir>/learned.jsonl） */
export function learnedFile(dir) {
  return join(dir, 'learned.jsonl')
}

function norm(s) {
  return String(s || '').replace(/[\s，。、！？；：""''（）()…—~～·,.\-_!?;:'"]/g, '')
}

/** 读全部；坏行跳过，不因为一行脏数据整个坏掉。旧数据没有 kind 一律按 quote。 */
export function readLearned(file) {
  if (!file || !existsSync(file)) return []
  let txt = ''
  try { txt = String(readFileSync(file, 'utf8') || '') } catch { return [] }
  const out = []
  for (const line of txt.split(/\r?\n/)) {
    const t = line.trim()
    if (!t) continue
    try {
      const o = JSON.parse(t)
      if (!o) continue
      const kind = o.kind === 'rule' ? 'rule' : 'quote'
      const text = kind === 'rule' ? (o.rule || o.text || '') : (o.text || o.rule || '')
      if (!text) continue
      out.push({ ...o, kind, rule: kind === 'rule' ? String(text) : '', text: String(text) })
    } catch { /* 跳过坏行 */ }
  }
  return out
}

/**
 * 追加一条。kind='rule' 存准则，kind='quote' 存例句。
 * 准则去重：同一条准则不重复记，改成 score+1（越被反复验证越可信）。
 * 返回 boolean（落盘失败返回 false，调用方别因为学习失败影响主线）。
 */
export function addLearned(file, entry = {}) {
  try {
    if (!file) return false
    mkdirSync(dirname(file), { recursive: true })
    const kind = entry.kind === 'rule' ? 'rule' : 'quote'
    const text = String(kind === 'rule' ? (entry.rule || entry.text || '') : (entry.text || entry.rule || '')).trim()
    if (!text) return false

    if (kind === 'rule') {
      const all = readLearned(file)
      const key = norm(text)
      const hit = all.find((e) => e.kind === 'rule' && norm(e.text) === key)
      if (hit) {
        const next = all.map((e) => (e === hit
          ? { ...e, score: Math.min(10, Number(e.score || 0) + 1), at: new Date().toISOString() }
          : e))
        writeFileSync(file, next.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8')
        return true
      }
    }

    appendFileSync(file, JSON.stringify({
      at: new Date().toISOString(),
      kind,
      text: text.slice(0, MAX_TEXT),
      rule: kind === 'rule' ? text.slice(0, MAX_TEXT) : '',
      why: String(entry.why || '').slice(0, 300),
      from: String(entry.from || '').slice(0, 80),
      bvid: entry.bvid || '',
      rpid: entry.rpid ? String(entry.rpid) : '',
      score: Number(entry.score || 0),
    }) + '\n', 'utf8')
    return true
  } catch {
    return false
  }
}

/** 只保留最近 max 条（按 at 排序）；max<=0 不裁。 */
export function pruneLearned(file, max = MAX_RECORDS) {
  try {
    if (!file || !existsSync(file) || !(max > 0)) return 0
    const all = readLearned(file)
    if (all.length <= max) return 0
    all.sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0))
    const keep = all.slice(all.length - max)
    writeFileSync(file, keep.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8')
    return all.length - keep.length
  } catch {
    return 0
  }
}

/**
 * 挑给模型看的内容：准则优先，例句少量点缀（最多 2 条），返回 [{kind,text,rule,why,score}]，准则在前。
 * 一条准则都没有时退化为几条例句（老数据），别让记忆空着。
 */
export function pickLearned(file, limit = DEFAULT_LIMIT) {
  const n = Number(limit)
  if (!(n > 0)) return []
  const all = readLearned(file)
  if (!all.length) return []
  const rank = (list) => list.slice().sort((a, b) =>
    (Number(b.score || 0) - Number(a.score || 0)) || ((Date.parse(b.at) || 0) - (Date.parse(a.at) || 0)))
  const rules = rank(all.filter((e) => e.kind === 'rule'))
  const quotes = rank(all.filter((e) => e.kind !== 'rule'))
  const maxQuotes = Math.min(2, Math.floor(n / 3))
  if (!rules.length) return quotes.slice(0, n)
  return [...rules.slice(0, Math.max(0, n - maxQuotes)), ...quotes.slice(0, maxQuotes)]
}

/** 渲染成提示词块。没有条目返回空串。 */
export function learnedBlock(learned) {
  if (!Array.isArray(learned) || !learned.length) return ''
  const rules = learned.filter((e) => e.kind === 'rule' && (e.rule || e.text))
  const quotes = learned.filter((e) => e.kind !== 'rule' && e.text)
  const out = []
  if (rules.length) {
    out.push('你总结出来的说话规律（写评论/回复时照着做）：')
    out.push(...rules.slice(0, 10).map((e) => '· ' + String(e.rule || e.text).replace(/\s+/g, ' ').slice(0, 90)))
  }
  if (quotes.length) {
    out.push('')
    out.push('下面是别人的句子，**只用来感受语感，一个字都不许照抄**（抄了就是缝合怪，比 AI 味更假）：')
    out.push(...quotes.slice(0, 2).map((e) => '· ' + String(e.text).replace(/\s+/g, ' ').slice(0, 80)))
  }
  return out.join('\n')
}

/**
 * 把评论区真人例句收进 quote 池（不提炼规律，规律只由人/模型把关写进去）。
 * comments: 数组，元素可以是字符串或 {content|message|text} 对象。
 * 过滤：4–60 字、有汉字、不含链接/@/纯符号；按点赞降序取前 max 条；已存在的（归一化相同）不重复收。
 * 返回新增条数（失败返回 0，绝不抛）。
 */
export function harvestComments(file, comments, { max = 8, bvid = '', from = '评论区', minLen = 4, maxLen = 60 } = {}) {
  try {
    if (!file || !Array.isArray(comments) || !comments.length) return 0
    const pick = (c) => (typeof c === 'string' ? c : String(c?.content ?? c?.message ?? c?.text ?? ''))
    const likeOf = (c) => (typeof c === 'object' && c ? Number(c.like ?? c.likes ?? c.like_count ?? 0) || 0 : 0)
    const rows = comments
      .map((c) => ({ text: pick(c).replace(/\s+/g, ' ').trim(), like: likeOf(c), rpid: (c && typeof c === 'object') ? c.rpid : '' }))
      .filter((r) => r.text.length >= minLen && r.text.length <= maxLen
        && /[\u4e00-\u9fa5]/.test(r.text)
        && !/https?:\/\//i.test(r.text) && !/@/.test(r.text))
      .sort((a, b) => b.like - a.like)
    if (!rows.length) return 0
    const seen = new Set(readLearned(file).map((e) => norm(e.text)))
    let added = 0
    for (const r of rows) {
      if (added >= max) break
      const k = norm(r.text)
      if (!k || seen.has(k)) continue
      seen.add(k)
      if (addLearned(file, { kind: 'quote', text: r.text, from, bvid, rpid: r.rpid, score: Math.min(10, Math.floor(r.like / 100)) })) added++
    }
    return added
  } catch {
    return 0
  }
}
