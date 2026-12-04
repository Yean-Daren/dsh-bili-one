// dstats.mjs — 弹幕统计三件套。底模：dsh-bili-eyes src/danmaku.js（语义搬运，收进 bili-one lib 纪律）。
import { readFileSync } from 'node:fs'

/** 解析弹幕 XML → [{t, text}]，按时间升序。 */
export function parseDanmaku(xml) {
  const out = []
  const re = /<d p="([^"]+)"[^>]*>([^<]*)<\/d>/g
  let m
  while ((m = re.exec(xml))) {
    const t = Number((m[1] || '').split(',')[0])
    const text = unescapeXml((m[2] || '').trim())
    if (Number.isFinite(t) && text) out.push({ t, text })
  }
  out.sort((a, b) => a.t - b.t)
  return out
}

function unescapeXml(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/** 弹幕规整：压空白、去重复字符（超过 3 个压回 1 个）、去重复标点、截 20 字。 */
export function normalizeDanmaku(text) {
  let s = String(text ?? '').trim()
  s = s.replace(/\s+/g, '')
  s = s.replace(/(.)\1{2,}/gu, '$1$1$1')
  s = s.replace(/([?？!！])\1+/gu, '$1$1')
  if (s.length > 20) s = s.slice(0, 20)
  return s
}

function fmtClock(sec) {
  const m = Math.floor(sec / 60)
  const s = Math.round(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

/**
 * 弹幕统计：{count, top, peaks}。
 * top = 高频词前 N（出现≥2）；peaks = 密度峰（固定窗口分桶，取最密且互不相邻、高于均值 1.8 倍；弹幕太少不算）。
 * 底模 eyes danmaku.js danmakuStats 语义；duration(秒) 用于自适应窗口。
 */
export function danmakuStats(items, { duration = 0, topN = 8, peaksN = 3 } = {}) {
  const count = items.length
  if (!count) return { count: 0, top: [], peaks: [] }

  // —— top：词频（规整后按整条计，去全等重复条目）
  const freq = new Map()
  for (const it of items) {
    const k = normalizeDanmaku(it.text)
    if (!k) continue
    freq.set(k, (freq.get(k) || 0) + 1)
  }
  const top = [...freq.entries()]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([text, n]) => ({ text, n }))

  // —— peaks：固定窗口密度峰
  const peaks = []
  if (count >= 30 && items.length >= 2) {
    // span 用视频时长兜底（eyes danmaku.js:40 同款）：长视频尾段弹幕稀疏时，弹幕跨度会严重低估真实时长
    const span = Math.max(Number(duration) || 0, items[items.length - 1].t, 1)
    const win = Math.max(5, Math.min(30, Math.round(span / 30)))
    const buckets = new Map()
    for (const it of items) {
      const b = Math.floor(it.t / win)
      const arr = buckets.get(b) || []
      arr.push(it)
      buckets.set(b, arr)
    }
    // avg 分母用总桶数（eyes danmaku.js:48 同款）：buckets.size 只数有弹幕的桶，稀疏弹幕下阈值会被抬得过严
    const avg = count / Math.max(1, Math.ceil(span / win))
    const cand = [...buckets.entries()]
      .map(([b, list]) => ({ b, at: list[0].t, n: list.length }))
      .filter((x) => x.n >= avg * 1.8)
      .sort((a, b) => b.n - a.n)
    const taken = []
    for (const x of cand) {
      if (taken.length >= peaksN) break
      if (taken.some((y) => Math.abs(y.b - x.b) <= 1)) continue // 互不相邻
      taken.push(x)
    }
    taken.sort((a, b) => a.at - b.at)
    for (const x of taken) {
      const start = x.b * win
      const end = start + win
      peaks.push({ b: x.b, start, end, at: x.at, n: x.n, fmt: fmtClock(x.at) })
    }
  }
  return { count, top, peaks }
}

/** 从本地弹幕文件（XML）读并统计的便捷入口。 */
export function danmakuStatsFromFile(file, opts = {}) {
  const xml = readFileSync(file, 'utf8')
  return danmakuStats(parseDanmaku(xml), opts)
}
