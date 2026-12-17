/**
 * lib/quiet-hours.mjs —— 静默时段（跨零点）写闸
 * ============================================================================
 * 矩阵 §5.2 里「静默时段（跨零点）」的落地：在配置的时间段内，所有写操作
 * （发评论/私信/动态/关注/三连/直播写）一律本地拦下，不碰网络。
 *
 * 规格 BILI_QUIET_HOURS：
 *   "23:00-08:00"  跨零点静默（默认推荐的写法，写法本身不默认开）
 *   "22:30-23:30"  同天窗口
 *   "off" / ""     关闭（默认关闭；没配就什么也不做）
 * 边界：起点含、终点不含（23:00:00 算，08:00:00 不算）。
 * 起点=终点 视为关闭（避免配出「全天」这种事故）。
 * 格式写错直接抛错——fail-closed，不静默当成关闭。
 * ============================================================================
 */

/** "HH:MM" → 当天分钟数；非法返回 null */
function toMin(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? '').trim())
  if (!m) return null
  const h = Number(m[1])
  const mi = Number(m[2])
  if (h < 0 || h > 23 || mi < 0 || mi > 59) return null
  return h * 60 + mi
}

/**
 * 解析静默时段配置。
 * @param {string|null|undefined} spec
 * @returns {{startMin:number,endMin:number,label:string}|null}  null = 关闭
 */
export function parseQuiet(spec) {
  if (spec == null) return null
  const s = String(spec).trim()
  if (!s || /^(off|none|0|false)$/i.test(s)) return null
  const parts = s.split(/\s*[-~～]\s*/)
  if (parts.length !== 2) throw new Error(`quiet-hours: 时段格式应为 HH:MM-HH:MM，收到「${s}」`)
  const a = toMin(parts[0])
  const b = toMin(parts[1])
  if (a == null || b == null) throw new Error(`quiet-hours: 时段里的时分非法「${s}」`)
  if (a === b) return null
  return { startMin: a, endMin: b, label: `${fmt(a)}-${fmt(b)}` }
}

function fmt(min) {
  const h = String(Math.floor(min / 60)).padStart(2, '0')
  const m = String(min % 60).padStart(2, '0')
  return `${h}:${m}`
}

/**
 * 某一时刻是否落在静默窗口内。now 可以是 Date / 毫秒数。
 * 跨零点（startMin > endMin）用「或」判断：t>=start 或 t<end。
 */
export function inQuietWindow(now, range) {
  if (!range) return false
  const d = now instanceof Date ? now : new Date(Number(now))
  if (Number.isNaN(d.getTime())) throw new Error('quiet-hours: now 非法')
  const t = d.getHours() * 60 + d.getMinutes()
  const { startMin, endMin } = range
  return startMin < endMin
    ? t >= startMin && t < endMin
    : t >= startMin || t < endMin
}

/**
 * 静默时段闸门工厂。
 * @param {object} [o]
 * @param {string|(() => string)} [o.spec]  时段配置；省略时读 process.env.BILI_QUIET_HOURS（每次检查现读）
 * @param {() => number} [o.now] 时钟注入（默认 Date.now）
 */
export function makeQuietHours({ spec, now = Date.now } = {}) {
  const readSpec = typeof spec === 'function' ? spec : (() => spec ?? process.env.BILI_QUIET_HOURS)
  function current(t) {
    const r = parseQuiet(readSpec())
    if (!r) return null
    return inQuietWindow(t == null ? now() : t, r) ? r : null
  }
  return {
    /** 当前是否在静默期，返回窗口对象或 null */
    active: (t) => current(t),
    /**
     * 检查一个写操作；不在静默期返回 null，在静默期返回错误描述（含 biliCode/hint）。
     * 不自己抛——让调用方统一按写闸的异常通道处理。
     */
    check(name) {
      const r = current()
      if (!r) return null
      return {
        biliCode: 'QUIET_HOURS',
        retryable: true,
        window: r.label,
        hint: `静默时段（${r.label}${r.startMin > r.endMin ? '，跨零点' : ''}）内不发写操作：${name} 被本地拦下；调整/关闭用 BILI_QUIET_HOURS`,
      }
    },
  }
}
