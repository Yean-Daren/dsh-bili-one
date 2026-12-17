/**
 * lib/runlog.mjs —— 「本轮进度」runlog 阶段推断（吸收自 dsh-bili-pond index.js:3298-3311）。
 *
 * 只读、无网络：读 logs/runs.jsonl（errlog 的调用流水）尾部，按参考实现同序的六道正则推断
 * 当前正在做哪一步：发私信 > 发评论 > 写报告 > 转写 > 读字幕 > 检索 > ''。
 * 也可以给一个纯文本 run.log（每轮原始输出），有它时优先用它。
 *
 * 纪律：文件不存在/读不了 → 空列表（不抛）；坏行跳过；输出每行去 ANSI、截 300 字。
 */
import { existsSync, readFileSync } from 'node:fs'

const ANSI = /\u001b\[[0-9;]*m/g

/** 与参考实现同序的六道正则；命中哪个就是哪个阶段，都没中返回 ''。 */
export function inferStage(text) {
  const t = String(text ?? '')
  if (/bili_send_message|私信/.test(t)) return '发私信'
  if (/bili_reply|发布评论|发评论/.test(t)) return '发评论'
  if (/报告|digest\/|out\//.test(t)) return '写报告'
  if (/转写|whisper|asr/i.test(t)) return '转写'
  if (/bili_subtitle|字幕/.test(t)) return '读字幕'
  if (/bili_search|搜索/.test(t)) return '检索'
  return ''
}

/** 纯文本日志尾部：去 ANSI、去空行、每行截 300、只留最后 n 行（n 夹在 5..200）。 */
export function logTail(text, n = 30) {
  const k = Math.min(200, Math.max(5, Number(n) || 30))
  const lines = String(text ?? '').split('\n').filter((l) => l.trim())
  return lines.slice(-k).map((l) => l.replace(ANSI, '').trim().slice(0, 300))
}

/** runs.jsonl 文本 → 一组「时间 op 结果」文本行（坏行跳过）。 */
export function runsToLines(text) {
  const out = []
  for (const raw of String(text ?? '').split('\n')) {
    if (!raw.trim()) continue
    try {
      const r = JSON.parse(raw)
      out.push(`${r.when || ''} ${r.op || ''} ${r.ok === false ? 'FAIL ' + (r.code || '') : 'ok'}`.trim())
    } catch { /* 坏行跳过 */ }
  }
  return out
}

/** 读 runs.jsonl（不存在/读不了 = []）。 */
export function readRuns(file) {
  try {
    if (!file || !existsSync(file)) return []
    return runsToLines(readFileSync(file, 'utf8'))
  } catch { return [] }
}

/** 读纯文本 run.log（不存在/读不了 = []）。 */
export function readRunLog(file) {
  try {
    if (!file || !existsSync(file)) return []
    return logTail(readFileSync(file, 'utf8'), 200)
  } catch { return [] }
}

/** 取最近 n 行（优先 run.log 纯文本；没有就走 runs.jsonl）。 */
export function recentRunLines({ runFile = '', runsFile = '', n = 30 } = {}) {
  const textual = readRunLog(runFile)
  const k = Math.min(200, Math.max(5, Number(n) || 30))
  return (textual.length ? textual : readRuns(runsFile)).slice(-k)
}

/** 快照：{ ok, stage, lines, source } —— stage 用尾部 40 行推断（对齐参考实现）。 */
export function runLogSnapshot({ runFile = '', runsFile = '', n = 30 } = {}) {
  const lines = recentRunLines({ runFile, runsFile, n })
  const tail40 = recentRunLines({ runFile, runsFile, n: 40 }).join('\n')
  const textual = readRunLog(runFile)
  return { ok: true, stage: inferStage(tail40), lines, source: textual.length ? 'run.log' : 'runs.jsonl' }
}

/** 工厂：绑两个文件路径，返回 { snapshot(n) }。 */
export function makeRunLog({ runFile = '', runsFile = '' } = {}) {
  return {
    snapshot(n = 30) { return runLogSnapshot({ runFile, runsFile, n }) },
  }
}
