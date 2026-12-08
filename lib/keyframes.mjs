// ══════ 自动选帧（纯函数，无 I/O）══════
// 吸收自 dsh-bilibili/lib/keyframes.js:74-113（原文 107 行，MIT）。
// 原模块的设计原则值得保留，一并抄下来：
//   「文稿驱动的选帧不做关键词猜测 —— 结合上下文判断『文稿哪里不完整、必须看画面』
//     是语义分析，属于主 Agent 的两段式工作流；本模块只提供单次调用的自动兜底。」
// 也就是说：给 timestamps 是 Agent 的判断，这里只负责「没给的时候怎么选」。
//
// 三个兜底层次，按优先级：
//   1. extraCandidates（场景切换峰值，画面信号）—— 先按桶分散，防止剪辑密集的片头吃掉全部名额
//   2. 最大空档回填 —— 让帧覆盖整条视频而不是挤在一头
//   3. 均匀间隔补齐 —— 前面都没有（纯静态视频）时兜底
// 任意两帧间隔 ≤ MIN_GAP_SECONDS 视为重复。

const MIN_GAP_SECONDS = 5

function normalizeCandidate(candidate, duration) {
  const time = Number(candidate?.time)
  if (!Number.isFinite(time) || time < 0 || time >= Math.max(duration, 1)) return null
  return { time: Math.floor(time), reason: candidate?.reason ?? 'candidate', text: candidate?.text ?? '' }
}

function nearAny(list, time) {
  return list.some((item) => Math.abs(item.time - time) <= MIN_GAP_SECONDS)
}

function pushUnique(list, item, duration, cap) {
  const candidate = normalizeCandidate(item, duration)
  if (!candidate || list.length >= cap) return false
  if (nearAny(list, candidate.time)) return false
  list.push(candidate)
  return true
}

/**
 * 把候选按时间桶分散。
 * 候选数 > cap 时，把时长切成 cap 个等宽桶，每桶取离桶中心最近的那个候选 ——
 * 这样「剪得很碎的开头」拿不走所有名额。空桶留给调用方用均匀间隔回填。
 */
function spreadCandidates(candidates, duration, cap) {
  const list = (Array.isArray(candidates) ? candidates : [])
    .map((c) => normalizeCandidate(c, duration))
    .filter(Boolean)
    .sort((a, b) => a.time - b.time)
  if (list.length <= cap || duration <= 0) return list
  const bucket = duration / cap
  const picked = new Set()
  for (let i = 0; i < cap; i++) {
    const lo = i * bucket
    const hi = lo + bucket
    const center = lo + bucket / 2
    let best = null
    for (const c of list) {
      if (c.time < lo || c.time >= hi || picked.has(c)) continue
      if (!best || Math.abs(c.time - center) < Math.abs(best.time - center)) best = c
    }
    if (best) picked.add(best)
  }
  return [...picked]
}

/**
 * 单次调用的自动抓帧计划。
 *
 * @param {Array<{start:number,end:number,text:string}>} segments 保留参数位以对齐原模块签名；
 *        故意不扫字幕文本 —— 语义判断是 Agent 的事，不是这个函数的。
 * @param {number} duration 视频时长（秒）
 * @param {number} maxFrames 上限帧数（默认 6）
 * @param {Array<{time:number,reason?:string,text?:string}>} [extraCandidates] 场景切换峰值等
 * @returns {Array<{time:number,reason:string,text:string}>} 按时间升序的抓帧计划
 */
export function selectKeyframeTimestamps(segments, duration, maxFrames, extraCandidates = []) {
  void segments
  const cap = Number.isInteger(maxFrames) && maxFrames > 0 ? Math.min(maxFrames, 30) : 6
  const validDuration = Number.isFinite(duration) && duration > 0 ? duration : 0

  const out = []
  for (const candidate of spreadCandidates(extraCandidates, validDuration, cap)) {
    pushUnique(out, candidate, validDuration, cap)
  }

  if (validDuration > 0 && out.length > 0 && out.length < cap) {
    // 有场景峰值时，用「最大空档的中点」回填，让帧铺满整条视频
    while (out.length < cap) {
      const times = out.map((item) => item.time).sort((a, b) => a - b)
      const edges = [0, ...times, validDuration]
      let best = { gap: 0, mid: 0 }
      for (let i = 1; i < edges.length; i++) {
        const gap = edges[i] - edges[i - 1]
        if (gap > best.gap) best = { gap, mid: Math.floor(edges[i - 1] + gap / 2) }
      }
      if (best.gap <= MIN_GAP_SECONDS * 2) break
      if (!pushUnique(out, { time: best.mid, reason: 'gap backfill', text: '' }, validDuration, cap)) break
    }
  }

  if (validDuration > 0 && out.length < cap) {
    const step = Math.max(Math.floor(validDuration / (cap + 1)), 10)
    for (let i = 1; i <= cap && out.length < cap; i++) {
      const t = step * i
      if (t >= validDuration) break
      pushUnique(out, { time: t, reason: 'even interval', text: '' }, validDuration, cap)
    }
  }

  out.sort((a, b) => a.time - b.time)
  return out.slice(0, cap)
}

/** 秒 → 'mm:ss' */
export function formatTime(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0))
  return String(Math.floor(s / 60)) + ':' + String(s % 60).padStart(2, '0')
}
