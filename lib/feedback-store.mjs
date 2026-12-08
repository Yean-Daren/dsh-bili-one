/**
 * lib/feedback-store.mjs —— feedback.jsonl 的读写壳（纯 I/O，不含折算逻辑）
 * ============================================================================
 * 折算在 lib/feedback.mjs（搬自 dsh-bili-jar，纯函数）。
 * 这里只负责：按行读、按行追加、给 index.js 的 op 一个统一出口。
 *
 * 为什么单独拆一层：jar 的 feedback.mjs 是「纯函数、不读写文件」的，那条约定
 * 值得保留 —— 折算可测、I/O 可换（将来若挪进 SQLite 只改这个文件）。
 * ============================================================================
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { CLEAR, CHOICES, foldFeedback, recentSkips, stateOf, upsRows } from './feedback.mjs'

export function feedbackFile(dataDir) {
  return join(dataDir, 'feedback.jsonl')
}

/** 按行读；坏行跳过不炸（追加日志天然可能有半行） */
export function readRows(file) {
  if (!existsSync(file)) return []
  let txt = ''
  try {
    txt = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const out = []
  for (const line of txt.split('\n')) {
    const s = line.trim()
    if (!s) continue
    try {
      const r = JSON.parse(s)
      if (r && typeof r === 'object') out.push(r)
    } catch {
      /* 半行/坏行：跳过 */
    }
  }
  return out
}

export function appendRow(file, row) {
  try {
    mkdirSync(dirname(file), { recursive: true })
  } catch {
    /* 已存在 */
  }
  appendFileSync(file, JSON.stringify(row) + '\n', 'utf8')
}

/**
 * 当前状态快照。
 * skips 只回流「N 天内无感过」的 bvid（前端用它把卡片滤掉），过窗口自动失效。
 */
export function feedbackState(file, { days = 14, now = Date.now() } = {}) {
  const st = foldFeedback(readRows(file))
  const vals = [...st.values()]
  return {
    ok: true,
    state: stateOf(st),
    skips: recentSkips(st, { now, days }),
    ups: upsRows(st).length,
    likes: vals.filter((r) => r.action === 'like').length,
    dislikes: vals.filter((r) => r.action === 'dislike').length,
    skipsTotal: vals.filter((r) => r.action === 'skip').length,
  }
}

/** 写一条。action ∈ like|dislike|skip|none（none=撤销） */
export function recordFeedback(file, { bvid, action, now = Date.now() }) {
  const a = String(action || '')
  if (!CHOICES.includes(a) && a !== CLEAR) {
    return { ok: false, error: 'action 只能是 like / dislike / skip / none' }
  }
  const b = String(bvid || '').trim()
  if (!/^BV[0-9A-Za-z]+$/.test(b)) {
    return { ok: false, error: 'bvid 不合法：' + (b || '(空)') }
  }
  appendRow(file, { ts: now, bvid: b, action: a })
  return { ok: true, bvid: b, action: a }
}
