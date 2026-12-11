// lib/credibility-store.mjs — 可信度判定落盘（矩阵 X3）
//
// 为什么要有这个文件：credibility.mjs 只把判定塞进 bili_subtitle 的返回值，
// 返回值一丢判定就没了 —— 排序、筛选、回看全部失效。
// 这里把 assessSubtitle 的结果按 bvid 记进一份 json，只做三件事：
//   落一条 / 读一条 / 列出来（可按档筛、按时间倒序）。
//
// 三档由 credibility.ok 与 suspect 组合得出，不另造打分：
//   trust   = ok 且不踩可疑信号
//   doubt   = ok 但踩了可疑信号
//   untrust = ok 不为 true（判据不成立，没法采信）
//   unknown = 账本里没有这条（没评估过），或这条记的是 skipped
//
// 落盘是「有上限的账本」，不是无限日志：超过 max 条按写入时间淘汰最旧。
// 读失败一律当空账本，不让一个坏文件挡住字幕主流程。

import { atomicWriteJson, readJson } from './state.mjs'

export const STORE_VERSION = 1
export const DEFAULT_MAX = 500

/** 三档判定：只吃 assessSubtitle 的返回形状，缺字段一律当不可信 */
export function verdictOf(assess) {
  if (!assess || typeof assess !== 'object') return 'unknown'
  const cr = assess.credibility
  if (!cr || cr.ok !== true) return 'untrust'
  return assess.suspect ? 'doubt' : 'trust'
}

function emptyStore() {
  return { v: STORE_VERSION, items: {} }
}

/** 读账本；坏文件/缺文件都返回空账本（不抛） */
export function readStore(file) {
  const raw = readJson(file, null)
  if (!raw || typeof raw !== 'object' || typeof raw.items !== 'object' || !raw.items) return emptyStore()
  return { v: raw.v ?? STORE_VERSION, items: raw.items }
}

/**
 * 记一条判定。
 * @param {string} file 账本路径
 * @param {string} bvid 视频号（空/非 BV 开头不记，返回 {ok:false}）
 * @param {object} assess assessSubtitle 的返回
 * @param {{now?:number, max?:number, title?:string, skipped?:boolean, why?:string}} opts
 * @returns {{ok:boolean, verdict:string, at?:string, dropped?:number, why?:string}}
 */
export function record(file, bvid, assess, opts = {}) {
  const bv = String(bvid || '').trim()
  if (!/^BV[0-9A-Za-z]{8,}$/.test(bv)) return { ok: false, verdict: 'unknown', why: '无合法 bvid，不记' }
  const at = new Date(opts.now ?? Date.now()).toISOString()
  const store = readStore(file)
  const verdict = opts.skipped ? 'unknown' : verdictOf(assess)
  const cr = assess?.credibility ?? null
  const reasons = Array.isArray(assess?.reasons) ? assess.reasons.slice(0, 8) : []
  const row = {
    verdict,
    ok: cr?.ok === true,
    suspect: assess?.suspect === true,
    reasons,
    at,
  }
  if (opts.title) row.title = String(opts.title).slice(0, 120)
  if (opts.why) row.why = String(opts.why).slice(0, 200)
  if (cr?.speed && typeof cr.speed === 'object') row.speed = { ok: cr.speed.ok === true, wpm: cr.speed.wpm ?? null }
  if (cr?.keywords && typeof cr.keywords === 'object') row.keywords = { hit: cr.keywords.hit ?? 0, total: cr.keywords.total ?? 0 }
  store.items[bv] = row

  // 上限淘汰：只按 at 年龄删，不按档位删（不能因为「不可信」就先丢证据）
  const max = Number.isFinite(opts.max) && opts.max > 0 ? opts.max : DEFAULT_MAX
  const keys = Object.keys(store.items)
  let dropped = 0
  if (keys.length > max) {
    keys
      .sort((a, b) => String(store.items[a]?.at ?? '').localeCompare(String(store.items[b]?.at ?? '')))
      .slice(0, keys.length - max)
      .forEach((k) => { delete store.items[k]; dropped++ })
  }
  try {
    atomicWriteJson(file, store)
  } catch (e) {
    return { ok: false, verdict, at, why: `账本写不进：${String(e?.message ?? e).slice(0, 160)}` }
  }
  return dropped ? { ok: true, verdict, at, dropped } : { ok: true, verdict, at }
}

/** 读一条；没有返回 null */
export function get(file, bvid) {
  const bv = String(bvid || '').trim()
  if (!bv) return null
  return readStore(file).items[bv] ?? null
}

/**
 * 列账本，按 at 倒序。
 * @param {{verdict?:'trust'|'doubt'|'untrust'|'unknown'|'suspect', limit?:number}} opts
 *   verdict='suspect' 等价于 doubt+untrust（要看的都是这两档）
 */
export function list(file, opts = {}) {
  const store = readStore(file)
  const want = opts.verdict ? String(opts.verdict) : ''
  const limit = Number.isFinite(opts.limit) && opts.limit > 0 ? opts.limit : 50
  let rows = Object.entries(store.items).map(([bvid, v]) => ({ bvid, ...v }))
  if (want === 'suspect') rows = rows.filter((r) => r.verdict === 'doubt' || r.verdict === 'untrust')
  else if (want) rows = rows.filter((r) => r.verdict === want)
  rows.sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')))
  return { ok: true, total: rows.length, items: rows.slice(0, limit) }
}

/** 计数：给设置页/自检用 */
export function stats(file) {
  const store = readStore(file)
  const out = { total: 0, trust: 0, doubt: 0, untrust: 0, unknown: 0 }
  for (const v of Object.values(store.items)) {
    out.total++
    const k = v?.verdict
    if (k === 'trust' || k === 'doubt' || k === 'untrust' || k === 'unknown') out[k]++
    else out.unknown++
  }
  return out
}
