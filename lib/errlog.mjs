// lib/errlog.mjs —— 错误快照与调用日志（2026-12-11 大肥鱼施工单 1）
// ============================================================================
// 病根：op 失败只往返回值里塞一句 message，跑完就没了——排查全靠重跑现场。
// 这里落两份文件：
//   <dir>/last-error.json   最近一次失败的完整快照（args 脱敏）
//   <dir>/runs.jsonl        每次调用一行 {when,op,ok,elapsedMs,code}，500 行滚动
//
// 铁律三条：
//   1. **写盘失败绝不抛**——日志是附属品，主流程不能因为日志挂掉；
//   2. 路径只从参数来（makeErrLog({dir})），本模块不读任何环境变量；
//   3. 脱敏先行——args 里任何 token/cookie/session（不分大小写、不限层级）
//      一律替换成 '***'，快照可以给别人看。
// ============================================================================

import { appendFileSync, writeFileSync, readFileSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const MAX_RUNS = 500

/**
 * 键名命中即脱敏（不分大小写）。
 * 初版只有 token/cookie/session，验收时发现 B 站真实凭证键名一个都不含这三个词根
 * （SESSDATA / bili_jct / DedeUserID / access_key / buvid3），等于没脱 —— 补全。
 */
const SENSITIVE = /token|cookie|session|sessdata|jct|dedeuserid|access_?key|csrf|buvid|password|secret|refresh/i

/** 深遍历脱敏：返回新结构，不改动入参。 */
export function redact(value) {
  if (Array.isArray(value)) return value.map(redact)
  if (value && typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE.test(k) ? '***' : redact(v)
    }
    return out
  }
  return value
}

/** 从任意抛出的东西里抠出 {code, message, stack}——err 可能是 Error/字符串/普通对象。 */
function describe(err) {
  if (err instanceof Error) {
    return { code: err.code ?? '', message: err.message ?? String(err), stack: err.stack ?? '' }
  }
  if (typeof err === 'string') return { code: '', message: err, stack: '' }
  if (err && typeof err === 'object') {
    return { code: err.code ?? '', message: err.message ?? JSON.stringify(err), stack: err.stack ?? '' }
  }
  return { code: '', message: String(err), stack: '' }
}

/**
 * 工厂：dir 必由调用方给出（数据目录/logs）。不传 dir 时四个函数退化为
 * 全部 no-op（返回 null/[]），同样绝不抛——调用方没接线也不伤主流程。
 */
export function makeErrLog({ dir } = {}) {
  const errFile = dir ? join(dir, 'last-error.json') : null
  const runsFile = dir ? join(dir, 'runs.jsonl') : null

  /** 确保目录存在；失败返回 false（调用方静默放弃本次写盘）。 */
  function ensureDir() {
    if (!dir) return false
    try {
      mkdirSync(dir, { recursive: true })
      return true
    } catch {
      return false
    }
  }

  /** 记一次调用（成功失败都记）。ok=true 时 err 参数忽略。 */
  function recordRun(entry = {}) {
    try {
      if (!runsFile || !ensureDir()) return
      const line = JSON.stringify({
        when: entry.when ?? new Date().toISOString(),
        op: entry.op ?? '',
        ok: entry.ok === true,
        elapsedMs: entry.elapsedMs ?? null,
        code: entry.code ?? '',
      }) + '\n'
      appendFileSync(runsFile, line, 'utf8')
      // 滚动截断：行数超过 MAX_RUNS 时只留最近 MAX_RUNS 行（单进程同步写，无交错窗口）。
      const raw = readFileSync(runsFile, 'utf8')
      const lines = raw.split('\n')
      const count = lines.length - (raw.endsWith('\n') ? 1 : 0)
      if (count > MAX_RUNS) {
        writeFileSync(runsFile, lines.slice(count - MAX_RUNS).join('\n'), 'utf8')
      }
    } catch {
      /* 铁律 1：日志挂掉不伤主流程 */
    }
  }

  /** 记最近一次失败快照（args 会整体脱敏）。 */
  function recordError(err, ctx = {}) {
    try {
      if (!errFile || !ensureDir()) return
      const { code, message, stack } = describe(err)
      const body = JSON.stringify({
        when: new Date().toISOString(),
        op: ctx.op ?? '',
        args: redact(ctx.args ?? null),
        code,
        message,
        hint: ctx.hint ?? '',
        elapsedMs: ctx.elapsedMs ?? null,
        stack,
      }, null, 2)
      // 先写同目录临时文件再 rename：断电/崩溃只会留下旧版或新版，不会留半个 JSON。
      const tmp = `${errFile}.tmp.${process.pid}`
      writeFileSync(tmp, body, 'utf8')
      try { renameSync(tmp, errFile) } catch (e) { rmSync(tmp, { force: true }); throw e }
    } catch {
      /* 铁律 1 */
    }
  }

  /** 读最近一次失败快照；不存在/坏 JSON → null。 */
  function readLastError() {
    try {
      if (!errFile) return null
      return JSON.parse(readFileSync(errFile, 'utf8'))
    } catch {
      return null
    }
  }

  /** 读最近 limit 条调用记录（新→旧）；不存在/坏 JSON → []。 */
  function readRuns(limit = 50) {
    try {
      if (!runsFile) return []
      const lines = readFileSync(runsFile, 'utf8').split('\n').filter(Boolean)
      return lines.slice(-Math.max(1, limit)).reverse().map((l) => JSON.parse(l))
    } catch {
      return []
    }
  }

  return { recordRun, recordError, readLastError, readRuns }
}
