/**
 * lib/watch-window.mjs —— 长视频窗口裁剪（矩阵 §5.2 P2 · eyes）
 *
 * 问题：3 小时的视频均匀抽 8 帧 = 每 22 分钟一帧，等于什么都没看。
 * 做法：先划一个窗口（默认 30 分钟），窗口内均匀取样，窗口外明确标 truncated，
 *      调用方据此知道「只看了这一段」，而不是以为看全了。
 *
 * 为什么不做「自动挑最精彩的 30 分钟」：那要先扫 ASR 或弹幕密度，一次几十秒，
 * 对一次随手调用太重，而且「精彩」的判据本身不稳。窗口交给调用方给（from/to），
 * 这个 lib 只负责两件事：窗口内取样均匀、窗口边界不说谎。
 */

/** 默认窗口：30 分钟。8 帧 → 平均 3.75 分钟一帧，够看清剧情节奏。 */
export const DEFAULT_WINDOW_SEC = 1800

/** 秒 → m:ss / h:mm:ss */
export function fmtClock(seconds) {
  const t = Math.max(0, Math.round(Number(seconds) || 0))
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const s = t % 60
  const pad = (x) => String(x).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

/**
 * 算窗口与取样秒数。
 * @param {object} o
 * @param {number} o.duration  视频总时长（秒），未知时传 0/undefined
 * @param {number} [o.from=0]  窗口起点（秒）
 * @param {number} [o.to]      窗口终点（秒），不给则到片尾（再被窗口上限夹）
 * @param {number} [o.want=8]  要几帧
 * @param {number} [o.maxWindow] 窗口上限（秒），默认 30 分钟
 * @returns {{ok:boolean, why?:string, window:null|{from:number,to:number,duration:number,truncated:boolean}, truncated:boolean, frames:number[], label:string}}
 */
export function planWindow({ duration, from = 0, to, want = 8, maxWindow = DEFAULT_WINDOW_SEC } = {}) {
  const dur = Number(duration)
  if (!Number.isFinite(dur) || dur <= 0) {
    return { ok: false, why: 'duration 未知（拿不到时长就先别猜窗口）', window: null, truncated: false, frames: [], label: '' }
  }
  const n = Math.max(1, Math.floor(Number(want) || 8))
  const cap = Math.max(60, Number(maxWindow) || DEFAULT_WINDOW_SEC)

  let a = Number(from)
  a = Number.isFinite(a) && a > 0 ? Math.min(a, dur) : 0

  let b
  if (to == null || to === '') {
    b = dur
  } else {
    const t = Number(to)
    b = Number.isFinite(t) && t > a ? Math.min(t, dur) : dur
  }

  // 起点已经在片尾之后：给最后一段，而不是给空窗口（空窗口调用方没法用）
  if (b <= a) {
    a = Math.max(0, dur - cap)
    b = dur
  }

  let truncated = false
  if (b - a > cap) {
    b = a + cap
    truncated = true
  }

  const span = Math.max(0, b - a)
  const step = span / n
  // 采样点取每等份的中点：避免首帧正好卡在 0 秒的黑场/台标上
  const frames = Array.from({ length: n }, (_, i) => Math.round((a + step * (i + 0.5)) * 10) / 10)

  return {
    ok: true,
    window: { from: a, to: b, duration: dur, truncated },
    truncated,
    frames,
    label: `${fmtClock(a)}–${fmtClock(b)}`,
  }
}
