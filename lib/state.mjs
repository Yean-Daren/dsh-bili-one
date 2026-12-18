/**
 * lib/state.mjs —— 时间窗口 + 运行态 + 去重水位
 * ============================================================================
 * 从老实现里抽出来的三样东西，都是纯逻辑，不碰 IO 之外的任何东西：
 *   1. 谷时窗口：noon 12:00–14:00 / night 18:00–09:00（跨零点），周末全天算谷时
 *   2. dayKey：本地日期 YYYY-MM-DD
 *   3. seen：看过的 BV 水位（Markdown 存一份给人看，json 存一份给程序读）
 * ============================================================================
 */
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

/** 谷时窗口定义（可被 config.noonWindow / nightWindow 覆盖，见 valleyWindows） */
export const WINDOWS = {
  noon: { start: '12:00', end: '14:00' },
  night: { start: '18:00', end: '09:00' },
}

/** 解析 '12:00-14:00'（容忍 – — ~ 至 到 和空格，允许 24:00 收尾）；不合法返回 null，由调用方回退默认 */
export function parseWindow(text) {
  const s = String(text || '').trim()
  const m = s.match(/^(.+?)\s*(?:-|–|—|~|至|到)\s*(.+)$/)
  if (!m) return null
  const t = (x) => {
    const mm = String(x).trim().match(/^(\d{1,2}):(\d{2})$/)
    if (!mm) return null
    const h = Number(mm[1]), mi = Number(mm[2])
    if (h > 24 || mi > 59) return null
    if (h === 24 && mi !== 0) return null
    return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`
  }
  const a = t(m[1]), b = t(m[2])
  if (!a || !b) return null
  return { start: a, end: b }
}

/** 从 cfg 组装今天的真实窗口：开关关=没有这个窗口；时间串不合法=回退默认。
 *  修的是历史 bug：老调用 inValley(now, cfg) 把布尔当窗口传，inWindow 解构出
 *  start/end 全 undefined → toMin 归 0 → s===e 恒真，谷时闸形同虚设。
 *  v0.3.0：支持 cfg.windows 任意时段列表（[{label,start,end}]，设置面板可增删），
 *  优先于旧的 noon/night 双槽；列表为空或缺省时回退旧逻辑（向后兼容）。 */
export function valleyWindows(cfg = {}) {
  const w = {}
  if (Array.isArray(cfg.windows) && cfg.windows.length > 0) {
    cfg.windows.forEach((x, i) => {
      if (!x || x.off === true) return // 单行开关关了=没有这个窗口
      const p = parseWindow(`${x.start}-${x.end}`)
      if (p) w[`w${i}`] = { label: x.label || `时段 ${i + 1}`, ...p }
    })
    return w // 有列表就听列表：全部 off = 工作日永不在谷时（v0.4.8，主人要求可关）
  }
  if (cfg.noon !== false) w.noon = parseWindow(cfg.noonWindow) || WINDOWS.noon
  if (cfg.night !== false) w.night = parseWindow(cfg.nightWindow) || WINDOWS.night
  return w
}

export function dayKey(d = new Date()) {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${dd}`
}

function toMin(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

/** 支持跨零点的窗口判断（18:00–09:00） */
export function inWindow(now, { start, end }) {
  const cur = now.getHours() * 60 + now.getMinutes()
  const s = toMin(start)
  const e = toMin(end)
  if (s === e) return true
  if (s < e) return cur >= s && cur < e
  return cur >= s || cur < e // 跨零点
}

export function isWeekend(now) {
  const w = now.getDay()
  return w === 0 || w === 6
}

/** 谷时 = 周末全天 或 落在任一窗口（v0.3.0 起窗口数量任意，来自设置面板的时段表格）。
 *  缺窗=跳过(全缺=工作日永不是谷时，周末仍全天) */
export function inValley(now = new Date(), windows = WINDOWS) {
  if (isWeekend(now)) return true
  const w = windows || {}
  return Object.values(w).some((win) => win && win.start && win.end && inWindow(now, win))
}

/** 原子写：tmp + rename（断电不会留半截文件） */
export function atomicWriteJson(file, obj, mode = 0o600) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, JSON.stringify(obj, null, 2), { encoding: 'utf8', mode })
  renameSync(tmp, file)
  return file
}

export function atomicWriteText(file, text, mode = 0o600) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, text, { encoding: 'utf8', mode })
  renameSync(tmp, file)
  return file
}

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

// ---------------------------------------------------------------------------
// 运行态：今日额度、上次跑的时间、上次挑中的 BV
// ---------------------------------------------------------------------------

export const EMPTY_STATE = {
  day: '',
  count: 0, // 今天刷了几轮
  picked: 0, // 今天挑出几条视频
  lastRunAt: 0,
  lastWhy: '',
  retryAfter: 0, // 失败冷却到什么时候（ms epoch）
  lastTopBvid: '',
  lastBvs: [], // 最近挑过的，给 bili_triple 兜底
  dynDay: '',
  dynCount: 0,
  dynAt: 0,
}

/** 跨天就把计数清零（保留 lastTopBvid / lastBvs） */
export function bumpDay(state, now = new Date()) {
  const k = dayKey(now)
  if (state.day !== k) {
    state.day = k
    state.count = 0
    state.picked = 0
  }
  return state
}

// ---------------------------------------------------------------------------
// seen：两套存储
//   seen.json  —— 程序读：{ bvs: { BVxxx: '2026-11-14' }, comments: [...] }
//   seen.md    —— 人读：两个小节，保持老格式以便主人直接看
// ---------------------------------------------------------------------------

export const EMPTY_SEEN = { bvs: {}, comments: [] }

export function loadSeen(file) {
  return readJson(file, { ...EMPTY_SEEN })
}

/** 记住一个见过的 BV；超过 limit 就按日期裁掉最旧的 */
export function markSeen(seen, bv, dateStr = dayKey(), limit = 800) {
  if (!bv) return seen
  seen.bvs[bv] = dateStr
  const keys = Object.keys(seen.bvs)
  if (keys.length > limit) {
    keys
      .sort((a, b) => String(seen.bvs[a]).localeCompare(String(seen.bvs[b])))
      .slice(0, keys.length - limit)
      .forEach((k) => delete seen.bvs[k])
  }
  return seen
}

export function hasSeen(seen, bv) {
  return Boolean(seen?.bvs?.[bv])
}

/** 渲染成给人看的 Markdown（和老格式兼容） */
export function renderSeenMd(seen) {
  const lines = ['# 刷B站 · 去重水位', '']
  lines.push('## 评论记录', '')
  lines.push('| BV | rpid | root | 时间 | 正文 |')
  lines.push('| --- | --- | --- | --- | --- |')
  for (const c of seen.comments ?? []) {
    lines.push(
      `| ${c.bv ?? ''} | ${c.rpid ?? ''} | ${c.root ?? ''} | ${c.at ?? ''} | ${String(c.text ?? '').replace(/\|/g, '\\|').slice(0, 60)} |`,
    )
  }
  lines.push('', '## 看过的视频', '')
  const entries = Object.entries(seen.bvs ?? {}).sort((a, b) => String(b[1]).localeCompare(String(a[1])))
  for (const [bv, d] of entries) lines.push(`- ${bv} ${d}`)
  lines.push('')
  return lines.join('\n')
}

/** K2：把看过的 BV 压成一行，塞进扫描提示词，免得子代理重复推荐。 */
export function renderSeenPrompt(seen, { limit = 30 } = {}) {
  const entries = Object.entries(seen?.bvs ?? {})
    .filter(([bv]) => /^BV[0-9A-Za-z]{10}$/.test(bv))
    .sort((a, b) => String(b[1]).localeCompare(String(a[1])))
  if (!entries.length) return ''
  const list = entries.slice(0, limit).map(([bv]) => bv).join('、')
  const more = entries.length > limit ? `…等共 ${entries.length} 条` : ''
  return `

之前看过的（别重复推荐，这次点名的除外）：${list}${more}`
}

export function saveSeen(seen, seenJsonFile, seenMdFile) {
  atomicWriteJson(seenJsonFile, seen)
  atomicWriteText(seenMdFile, renderSeenMd(seen))
}
