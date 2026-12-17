/**
 * lib/freshness.mjs —— 内容「会不会过期」的判定（吸收自 dsh-bili-jar/lib/freshness.mjs）
 * ============================================================================
 * news      14 天窗口，时效分权重 0.10 —— 今天不看就没意义的（时政/财经/新闻）。
 * evergreen 不设窗口，时效分 0.02 —— 攻略/音乐/历史这类什么时候看都行的内容。
 *
 * 判定看「合格条目的年龄中位数」：> 90 天判 evergreen；但近 14 天
 * 有 >= 2 条新内容时不允许判 evergreen（防止把还有新内容的轴误判成常青后
 * 拆掉日期窗、越推越旧的反馈回路）。
 *
 * 上游 freshnessOf 依赖 jar 的用户轴树（tree.mjs），bili-one 的兴趣是
 * string[] 没有轴树，所以这里只搬判定纯函数，轴模式由调用方传参。
 * ============================================================================
 */

export const EVERGREEN_AFTER_DAYS = 90

/** 合法取值 */
export function isFreshness(v) {
  return v === 'news' || v === 'evergreen'
}

/** 这轮用多宽的日期窗口（天）：news 用全局窗口（默认 14），evergreen 不限 */
export function freshnessWindow(freshness, maxDays = 14) {
  if (freshness === 'evergreen') return 0
  const n = Number(maxDays)
  return Number.isFinite(n) && n > 0 ? n : 14
}

/** 时效分衰减窗口（天）：常青用 365 天软衰减，news 用日期窗 */
export function freshScoreWindow(freshness, maxDays = 14) {
  if (freshness === 'evergreen') return 365
  return freshnessWindow(freshness, maxDays)
}

/**
 * 按合格条目的年龄中位数判 news / evergreen。
 * @param {number[]} ages 合格条目的「多少天前」
 * @param {{freshCount?:number}} [opts] 近 14 天发布的合格条目数
 */
export function decideFreshness(ages, opts = {}) {
  const list = (ages || []).filter((n) => Number.isFinite(n)).sort((a, b) => a - b)
  if (!list.length) return { freshness: 'news', medianAge: 0, reason: '没有合格条目' }
  const mid = list[Math.floor(list.length / 2)]
  if (mid > EVERGREEN_AFTER_DAYS) {
    const freshCount = Number(opts.freshCount) || 0
    if (freshCount >= 2) {
      return { freshness: 'news', medianAge: mid, reason: `近两周有 ${freshCount} 条新内容，不判常青` }
    }
    return { freshness: 'evergreen', medianAge: mid, reason: `合格 ${list.length} 条，年龄中位 ${Math.round(mid)} 天` }
  }
  return { freshness: 'news', medianAge: mid, reason: `合格 ${list.length} 条，年龄中位 ${Math.round(mid)} 天` }
}

/** 从条目列表数出近 days 天内发布的条数（缺 pubdate 的不计） */
export function freshCountOf(items, days = 14, nowMs = Date.now()) {
  let n = 0
  for (const it of (items || [])) {
    const ts = Number(it?.pubdate)
    if (!Number.isFinite(ts) || ts <= 0) continue
    if (nowMs / 1000 - ts <= days * 86400) n += 1
  }
  return n
}
