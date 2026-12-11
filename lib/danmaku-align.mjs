/**
 * C226 / 弹幕归位：把弹幕归到「它被反应的那个镜头」，而不是它自己出现的那一秒。
 *
 * 为什么要挪：弹幕不是弹幕，是**延迟的反应**。人看到画面 → 脑子转一下 → 手打字 → 发送，
 * 快嘴 1.2 秒、一般 1.8 秒、想措辞 3 秒。所以一条 "哈哈哈哈哈" 打在 00:41.2 的弹幕，
 * 被反应的多半是 00:39.4 那一格。直接按弹幕时间戳归镜头，会把它算到下一个镜头上，
 * 密集切镜的片段（鬼畜、快剪、游戏击杀）尤其错得离谱。
 *
 * 密度条：观众笑在哪一格，是「这段视频哪里好看」最便宜的证据。每条弹幕算一票，
 * 按镜头聚成 bar，一眼看出三个峰在哪。
 *
 * 边界：这里**不取数据、不发请求**，只吃「弹幕数组 + 切点数组」两个纯输入。
 * 弹幕字段沿用 lib/wbi.mjs danmaku() 的 { time, text, ... }，time 是秒（可带小数）。
 */

/** 默认反应延迟：1.8 秒。人眼看到 → 手指发出，聊天场景实测中位就在这附近。
 *  偏快会让「反应」落到上一个镜头尾部，偏慢会让它追到下一个镜头，1.8 是折中。 */
export const DEFAULT_DELAY_SEC = 1.8

/** 密度条字符集：8 级，最左是「这一格没人说话」。 */
export const BAR_CHARS = ' ▁▂▃▄▅▆▇█'

const num = (x) => {
  // 注意：Number(null)=0、Number('')=0，直接把 null 当 0 会让「没给 duration」变成「时长 0」，
  // 分格全被切没（C226 第一版就这么崩的）。空值一律当「没给」，不当 0。
  if (x === null || x === undefined || x === '') return null
  const n = Number(x)
  return Number.isFinite(n) ? n : null
}

/** 一条弹幕的「被反应时刻」：它自己的时间减去反应延迟，最早到 0（开场前没有画面可反应）。 */
export function reactionAt(t, delaySec = DEFAULT_DELAY_SEC) {
  const tt = num(t)
  if (tt === null || tt < 0) return null
  const d = num(delaySec)
  const dd = d === null || d < 0 ? DEFAULT_DELAY_SEC : d
  return Math.max(0, tt - dd)
}

/**
 * 切点数组 → 镜头区间数组。cuts 是每刀的时刻（秒），可以乱序、可以有重复、可以不带结尾。
 * 返回 [{ start, end }]，相邻相接、不留缝；没给 duration 时最后一段 end = 最后一条弹幕之后。
 */
export function shotRanges(cuts, { duration = null, items = [] } = {}) {
  const xs = (Array.isArray(cuts) ? cuts : [])
    .map(num)
    .filter((x) => x !== null && x >= 0)
    .sort((a, b) => a - b)
  // 去重（同一秒两刀等于没切）
  const marks = []
  for (const x of xs) if (!marks.length || x - marks[marks.length - 1] > 0.001) marks.push(x)
  const dur = num(duration)
  let tail = dur
  if (tail === null) {
    // 没给总长 → 用最后一帧弹幕兜底，再留 1 秒余量，别让尾巴上的弹幕被丢掉
    let last = 0
    for (const it of Array.isArray(items) ? items : []) {
      const t = num(it?.time)
      if (t !== null && t > last) last = t
    }
    tail = last > 0 ? last + 1 : 0
  }
  // 镜头从 0 开始：第一刀之前也是一格（开场），这是真的「一个镜头」
  const bounds = [0, ...marks.filter((x) => x > 0 && (tail === null || x < tail)), tail]
  const out = []
  for (let i = 0; i < bounds.length - 1; i++) {
    const start = bounds[i]
    const end = bounds[i + 1]
    if (!(end > start)) continue
    out.push({ index: out.length, start, end })
  }
  return out
}

/** 某一时刻落在第几格（-1 = 落在范围外）。二分，shots 必须升序不相交。 */
export function shotIndexAt(shots, t) {
  const tt = num(t)
  if (tt === null || !Array.isArray(shots) || !shots.length) return -1
  let lo = 0
  let hi = shots.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const s = shots[mid]
    if (tt < s.start) hi = mid - 1
    else if (tt >= s.end) lo = mid + 1
    else return s.index ?? mid
  }
  return -1
}

/**
 * 主函数：弹幕按「被反应时刻」归镜头。
 * 返回 [{ index, start, end, count, items:[{ t, reactAt, text, late }] }]，
 * late=true 表示这条弹幕的 time 已经超出 duration（B 站 xml 里偶尔有），归位时被丢到最后一格。
 */
export function alignToCuts(items, cuts, { delaySec = DEFAULT_DELAY_SEC, duration = null } = {}) {
  const list = Array.isArray(items) ? items : []
  const shots = shotRanges(cuts, { duration, items: list })
  const buckets = shots.map((s) => ({ ...s, count: 0, items: [] }))
  let dropped = 0
  for (const it of list) {
    const reactAt = reactionAt(it?.time, delaySec)
    if (reactAt === null) {
      dropped++
      continue
    }
    let idx = shotIndexAt(shots, reactAt)
    if (idx < 0 || !buckets[idx]) {
      // 落在范围外（弹幕时间戳比总长还大）→ 算最后一格，别静默丢
      idx = buckets.length - 1
      if (idx < 0) {
        dropped++
        continue
      }
    }
    buckets[idx].count++
    buckets[idx].items.push({ t: num(it.time), reactAt, text: String(it?.text ?? '') })
  }
  buckets.dropped = dropped
  return buckets
}

/**
 * 密度条：一格一个字，字符按「这一格的热度 / 最热那格」分 7 档。
 * 超过 width 格时按等分合并（不是抽样，是合并相邻镜头，票数相加），保证条形长度就是 width。
 */
export function densityBars(buckets, { width = 20 } = {}) {
  const bs = (Array.isArray(buckets) ? buckets : []).filter((b) => b && Number.isFinite(b.count))
  if (!bs.length) return ''
  const w = Math.max(1, Math.min(200, Number(width) || 20))
  // 合并到 w 格
  const cells = []
  for (let i = 0; i < w; i++) {
    const from = Math.floor((i * bs.length) / w)
    const to = Math.max(from + 1, Math.floor(((i + 1) * bs.length) / w))
    let c = 0
    for (let j = from; j < to && j < bs.length; j++) c += bs[j].count
    cells.push(c)
  }
  const max = Math.max(...cells)
  if (max <= 0) return BAR_CHARS[0].repeat(cells.length)
  return cells
    .map((c) => {
      if (c <= 0) return BAR_CHARS[0]
      const lvl = Math.max(1, Math.min(BAR_CHARS.length - 1, Math.round((c / max) * (BAR_CHARS.length - 1))))
      return BAR_CHARS[lvl]
    })
    .join('')
}

/** 最热的几格——「观众在这几处笑了/炸了」。返回带时间窗与代表性弹幕（最多 keepEach 条）。 */
export function peakShots(buckets, { n = 3, keepEach = 3 } = {}) {
  const bs = (Array.isArray(buckets) ? buckets : []).filter((b) => b && b.count > 0)
  const sorted = [...bs].sort((a, b) => b.count - a.count || a.start - b.start)
  const k = Math.max(1, Math.min(20, Number(n) || 3))
  const each = Math.max(0, Math.min(10, Number(keepEach) || 3))
  return sorted.slice(0, k).map((b) => ({
    start: b.start,
    end: b.end,
    count: b.count,
    at: `${fmt(b.start)}–${fmt(b.end)}`,
    samples: b.items.slice(0, each).map((x) => x.text),
  }))
}

/** 秒 → m:ss.s（密度条旁边那种短标）。 */
export function fmt(sec) {
  const s = Math.max(0, Number(sec) || 0)
  const m = Math.floor(s / 60)
  const r = s - m * 60
  return `${m}:${r.toFixed(1).padStart(4, '0')}`
}

/**
 * 一次给全：对齐 + 密度条 + 峰位。给 bili_danmaku 这种 op 用的成品。
 * 没有切点时退化为「按 10 秒一格」的均匀分格 —— 没有分镜也要能看密度。
 */
export function summarize(items, cuts, { delaySec = DEFAULT_DELAY_SEC, duration = null, width = 20, top = 3, fallbackStepSec = 10 } = {}) {
  const list = Array.isArray(items) ? items : []
  const hasCuts = Array.isArray(cuts) && cuts.filter((x) => num(x) !== null).length > 0
  let useCuts = cuts
  if (!hasCuts) {
    // 没有切点：按 fallbackStepSec 均匀切，至少一格
    let span = num(duration)
    if (span === null) {
      let last = 0
      for (const it of list) {
        const t = num(it?.time)
        if (t !== null && t > last) last = t
      }
      span = last + 1
    }
    const step = Math.max(1, Number(fallbackStepSec) || 10)
    useCuts = []
    for (let t = step; t < span; t += step) useCuts.push(t)
  }
  const buckets = alignToCuts(list, useCuts, { delaySec, duration })
  return {
    delaySec: num(delaySec) ?? DEFAULT_DELAY_SEC,
    grid: hasCuts ? 'cuts' : `every-${Math.max(1, Number(fallbackStepSec) || 10)}s`,
    shots: buckets.map((b) => ({ start: b.start, end: b.end, count: b.count })),
    bars: densityBars(buckets, { width }),
    peaks: peakShots(buckets, { n: top }),
    total: list.filter((it) => reactionAt(it?.time, delaySec) !== null).length,
    dropped: buckets.dropped,
  }
}
