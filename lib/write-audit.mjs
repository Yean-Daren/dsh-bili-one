/**
 * write-audit.mjs —— 写操作审计账本：谁、何时、对什么、做了什么、后来核验到没有。
 *
 * 为什么存在：`logs/runs.jsonl` 只记「调用过一次」，记不了「这次写到底落没落地」。
 * B 站返回 code=0 不等于内容真在（评论区延迟、风控静默丢弃都见过）；
 * 反过来删掉了也可能还在缓存里。所以写操作要留着一条能事后回读对照的痕。
 *
 * 落点：`<dir>/writes.jsonl`，一行一条 append-only。
 * 两种行：
 *   {"kind":"write", "id":"…", "at":"…", "op":"bili_reply", "target":"BV…", "requestId":"…",
 *    "argsHash":"…", "ok":true, "why":null}
 *   {"kind":"verify","id":"…", "at":"…", "found":true, "note":"rpid 命中"}
 *
 * 上限：文件超过 max 行时重写成「尾部一半」，用 atomic 覆盖（避免写到一半崩掉留半截 JSON）。
 * 坏行一律跳过（手工编辑/断电都可能留半行），不抛、不挡主流程。
 */
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'

export const AUDIT_VERSION = 1
export const DEFAULT_MAX = 2000
export const FILE_NAME = 'writes.jsonl'

export const fileOf = (dir) => join(dir, FILE_NAME)

/** 同一组参数 → 同一个哈希。用于「这条写是不是那次重试」，与 idempotency 的 hashArgs 语义一致但独立实现（不互相绑死）。 */
export function argsHashOf(args) {
  let body
  try {
    body = JSON.stringify(args ?? {})
  } catch {
    body = String(args)
  }
  return createHash('sha256').update(body).digest('hex').slice(0, 16)
}

function readLines(file) {
  if (!existsSync(file)) return []
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    return []
  }
  const out = []
  for (const line of raw.split('\n')) {
    const t = line.trim()
    if (!t) continue
    try {
      const v = JSON.parse(t)
      if (v && typeof v === 'object' && typeof v.kind === 'string') out.push(v)
    } catch {
      /* 坏行跳过——账本不能因为一行坏了就整体失效 */
    }
  }
  return out
}

function appendLines(file, entries) {
  mkdirSync(dirname(file), { recursive: true })
  const body = entries.map((e) => JSON.stringify(e)).join('\n') + '\n'
  // append 模式是原子追加；不存在时自动创建
  writeFileSync(file, body, { encoding: 'utf8', flag: 'a' })
}

/** 超上限就滚动：保留尾部一半（近的比远的值钱），atomic 覆盖。 */
function maybeRoll(file, max) {
  const lines = readLines(file)
  if (lines.length <= max) return { rolled: false, kept: lines.length }
  const keep = Math.max(1, Math.floor(max / 2))
  const tail = lines.slice(-keep)
  const tmp = file + '.' + randomUUID() + '.tmp'
  writeFileSync(tmp, tail.map((e) => JSON.stringify(e)).join('\n') + '\n', { encoding: 'utf8' })
  renameSync(tmp, file)
  return { rolled: true, kept: keep, dropped: lines.length - keep }
}

/**
 * 记一条写操作。
 * @returns {{ok:boolean, id:string|null, at:string, why?:string}}
 *   —— 返回 ok:false 表示「没记上」，调用方**不许**因此改变原结果（账本挂了不能吃掉业务结果）。
 */
export function record(dir, { op, target, requestId = null, argsHash = null, ok = true, why = null, now = new Date() } = {}) {
  const at = now.toISOString()
  if (!op || typeof op !== 'string') return { ok: false, id: null, at, why: 'record: 缺 op' }
  const id = randomUUID()
  const entry = {
    kind: 'write',
    v: AUDIT_VERSION,
    id,
    at,
    op: String(op),
    target: target == null ? null : String(target),
    requestId: requestId == null ? null : String(requestId),
    argsHash: argsHash == null ? null : String(argsHash),
    ok: Boolean(ok),
    why: why == null ? null : String(why),
  }
  try {
    const file = fileOf(dir)
    appendLines(file, [entry])
    const rolled = maybeRoll(file, DEFAULT_MAX)
    return { ok: true, id, at, ...(rolled.rolled ? { rolled: rolled.kept, dropped: rolled.dropped } : {}) }
  } catch (e) {
    return { ok: false, id: null, at, why: `record 写盘失败：${e?.message ?? e}` }
  }
}

/** 事后核验打点：告诉账本「这条我去看过，结果是这样」。 */
export function markVerified(dir, id, { found = null, note = null, now = new Date() } = {}) {
  const at = now.toISOString()
  if (!id) return { ok: false, why: 'markVerified: 缺 id' }
  try {
    appendLines(fileOf(dir), [{ kind: 'verify', v: AUDIT_VERSION, id: String(id), at, found, note: note == null ? null : String(note) }])
    return { ok: true, at }
  } catch (e) {
    return { ok: false, why: `markVerified 写盘失败：${e?.message ?? e}` }
  }
}

/**
 * 捞出「说了 ok，但没人回读确认」的写操作。
 * @param {{withinMs?:number, now?:Date, limit?:number}} opt
 *   withinMs 只回看这个时间窗内（默认 24h；太老的复核没意义，B 站早清了）。
 */
export function pending(dir, { withinMs = 24 * 3600 * 1000, now = new Date(), limit = 50 } = {}) {
  const lines = readLines(fileOf(dir))
  const verified = new Set()
  for (const l of lines) if (l.kind === 'verify' && l.id) verified.add(String(l.id))
  const since = now.getTime() - Math.max(0, withinMs)
  const out = []
  for (const l of lines) {
    if (l.kind !== 'write') continue
    if (!l.ok) continue
    if (verified.has(String(l.id))) continue
    const t = Date.parse(l.at)
    if (Number.isFinite(t) && t < since) continue
    out.push(l)
  }
  out.sort((a, b) => String(b.at).localeCompare(String(a.at)))
  return out.slice(0, Math.max(0, limit))
}

/** 统计：总写入 / 已验证 / 待复核 / 按 op 分布 / 失败数。 */
export function stats(dir) {
  const lines = readLines(fileOf(dir))
  const verified = new Set()
  const writes = []
  for (const l of lines) {
    if (l.kind === 'verify' && l.id) verified.add(String(l.id))
    else if (l.kind === 'write') writes.push(l)
  }
  const byOp = {}
  let failed = 0
  for (const w of writes) {
    byOp[w.op] = (byOp[w.op] ?? 0) + 1
    if (!w.ok) failed++
  }
  const verifiedCount = writes.filter((w) => verified.has(String(w.id))).length
  return {
    total: writes.length,
    verified: verifiedCount,
    pending: writes.filter((w) => w.ok && !verified.has(String(w.id))).length,
    failed,
    byOp,
  }
}

/** 最近 N 条（含 verify 行），给「我最近写了什么」这类回看用。 */
export function tail(dir, n = 20) {
  const lines = readLines(fileOf(dir))
  return lines.slice(-Math.max(1, n))
}
