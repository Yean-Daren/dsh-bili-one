// lib/timeline.mjs —— 时间轴数据模型 cues + timeline.exact（矩阵 :157）
// 参照 src/index.js:1571 emitTextJson 的 cues 形状：统一 {start,end,text}，并标明时间轴「是不是官方刻度」：
//   - 官方字幕（bili_subtitle，api/mcp 两路都是 B 站字幕轨）→ exact:true
//   - ASR（本地 whisper / 远程 ASR / 必剪 bcut）→ 模型给的时间戳是估算，exact:false
//  调用方靠 timeline.exact 区分「官方/估算」，不再靠猜。
export function cuesOf(segments) {
  const out = []
  if (!Array.isArray(segments)) return out
  for (const s of segments) {
    if (!s || typeof s !== 'object') continue
    const start = Number(s.from ?? s.start)
    const end = Number(s.to ?? s.end)
    const text = String(s.content ?? s.text ?? '').trim()
    if (!Number.isFinite(start) || !Number.isFinite(end) || !text) continue
    if (start < 0) continue
    out.push({ start, end: Math.max(end, start), text })
  }
  out.sort((a, b) => a.start - b.start || a.end - b.end)
  return out
}

export function buildTimeline(segments, { source = 'subtitle', exact } = {}) {
  const cues = cuesOf(segments)
  const official = source === 'subtitle' || source === 'subtitle-mcp'
  const exactFlag = typeof exact === 'boolean' ? exact : official
  const duration = cues.length ? cues[cues.length - 1].end : 0
  return {
    cues,
    timeline: { exact: exactFlag, source, count: cues.length, duration },
  }
}

/** 给工具返回体挂 cues + timeline（原地改并返回同一个对象；非对象原样返回） */
export function withTimeline(result, opts = {}) {
  if (!result || typeof result !== 'object') return result
  const { cues, timeline } = buildTimeline(result.segments, opts)
  result.cues = cues
  result.timeline = timeline
  return result
}
