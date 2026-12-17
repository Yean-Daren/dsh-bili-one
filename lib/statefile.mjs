/**
 * lib/statefile.mjs —— STATE.md 状态快照（人读版摘要）
 * ============================================================================
 * 把 bili_status 的本地状态落一份人读 markdown，放在数据目录里，给人直接打开看，
 * 不用每次让 AI 重新调一遍工具念。纯本地、不联网、不写新东西到外面。
 * ============================================================================
 */
import { atomicWriteText } from './state.mjs'

function pad2(n) { return String(n).padStart(2, '0') }

export function stamp(d = new Date()) {
  const x = d instanceof Date ? d : new Date(d)
  return `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())} ${pad2(x.getHours())}:${pad2(x.getMinutes())}:${pad2(x.getSeconds())}`
}

function num(v, d = 0) {
  const n = Number(v)
  return Number.isFinite(n) ? n : d
}

/**
 * renderStateMd(view, { now }) —— 把 bili_status 的返回体渲染成人读 markdown
 * 缺字段/非法值一律容错成 '—' 或 0，绝不抛异常。
 */
export function renderStateMd(view = {}, { now = new Date() } = {}) {
  const v = view && typeof view === 'object' ? view : {}
  const t = v.traffic && typeof v.traffic === 'object' ? v.traffic : {}
  const lines = []
  lines.push('# bili-one 状态快照')
  lines.push('')
  lines.push(`> 生成于 ${stamp(now)} · 由 bili_status 自动更新，不用手改`)
  lines.push('')
  lines.push('## 今天')
  lines.push(`- 日期：${v.today || '—'}`)
  lines.push(`- 开关：${v.enabled ? '开着' : '关着'} · 自动模式：${v.autoMode || '—'}`)
  lines.push(`- 今天跑了：${num(v.ranToday)} / ${v.perDay ?? '—'} 轮`)
  lines.push(`- 上次跑：${v.lastRunAt || '—'}`)
  if (v.lastWhy) lines.push(`- 上次原因：${v.lastWhy}`)
  if (v.lastTop) lines.push(`- 上次首推：${v.lastTop}`)
  const windows = Array.isArray(v.windows) ? v.windows.filter((x) => typeof x === 'string' && x) : []
  lines.push(`- 谷时窗口：${windows.length ? windows.join('、') : '无'}`)
  if (v.nextRunHint) lines.push(`- 提示：${v.nextRunHint}`)
  lines.push('')
  lines.push('## 账号与流量')
  lines.push(`- 登录：${v.loggedIn ? '已登录' : '未登录'}${v.credIncomplete ? '（凭证不全）' : ''}`)
  lines.push(`- MCP：${v.mcp || '—'}`)
  if (Object.keys(t).length) {
    lines.push(`- 写：今天 ${num(t.writeDay)}/${t.writeDayMax ?? '—'} 条 · 本小时 ${num(t.writeHour)}/${t.writeHourMax ?? '—'} 条`)
    lines.push(`- 读：今天 ${num(t.readDay)} 次 · 本小时 ${num(t.readHour)} 次`)
    if (num(t.coolingFor) > 0) lines.push(`- 冷却中：还剩 ${num(t.coolingFor)} 秒`)
    if (num(t.nextWriteIn) > 0) lines.push(`- 距下次可写：${num(t.nextWriteIn)} 秒`)
    if (num(t.pending) > 0) lines.push(`- 结果不明待核对：${num(t.pending)} 条`)
  }
  if (v.dataDir) lines.push(`- 数据目录：${v.dataDir}`)
  lines.push('')
  return lines.join('\n')
}

/** writeStateMd(file, view, { now }) —— 原子写 STATE.md，返回写进去的 markdown */
export function writeStateMd(file, view, { now = new Date() } = {}) {
  const md = renderStateMd(view, { now })
  atomicWriteText(file, md)
  return md
}
