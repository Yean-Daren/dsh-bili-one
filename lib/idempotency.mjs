/**
 * lib/idempotency.mjs —— 写操作幂等层（P0-b，2026-12-11 施工单 16）
 * ============================================================================
 * 思路参照 dsh-openbiliclaw live.js 的「小窗口 dedupe 防重连双发」
 * （lib/types/client/live.js:4 "a small dedupe window so a reconnect burst
 * does not double-fire"），但把窗口从「内存几秒」扩成「落盘 24 小时」：
 * 调用方传稳定幂等键 requestId，服务端 24h 内同键直接返回首次结果、
 * 不重复执行 —— 重试/超时重发不再产生第二条评论。
 *
 * 用法：
 *   const res = await withIdempotency(store, args.requestId, async () => {
 *     ... 真正的写操作 ...
 *     return { ok: true, rpid }
 *   })
 *   // 重放时 res.idempotentReplay === true
 *
 * 键为空/undefined 时**不幂等**，直接执行（向后兼容老调用方）。
 * ============================================================================
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'

const WINDOW_MS = 24 * 60 * 60 * 1000 // 24h（施工单定值）
const MAX_KEYS = 10000 // 大肥鱼 2026-12-11 漏洞2：2000×24h 会互相打架（超量淘最旧→早期键 24h 保护提前失效）。提到 10000；persist 先删过期再查容量，过期优先。

/** 内存态：Map<requestId, {at, result}>。 */
const mem = new Map()

let loadedFile = null

/** 把落盘文件读进内存（懒加载一次；坏文件当空处理并留日志）。 */
function hydrate(file, log) {
  if (loadedFile === file) return
  loadedFile = file
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    const now = Date.now()
    for (const [k, v] of Object.entries(raw ?? {})) {
      if (typeof v?.at === 'number' && now - v.at < WINDOW_MS) mem.set(k, v)
    }
  } catch (e) {
    if (e?.code !== 'ENOENT') log?.(`幂等表读取失败（当空处理）：${e?.message ?? e}`)
  }
}

/** 淘汰过期键与超容量最旧键，然后原子落盘。失败只留日志不抛（幂等层不能挡写）。 */
function persist(file, log) {
  try {
    const now = Date.now()
    for (const [k, v] of mem) if (now - v.at >= WINDOW_MS) mem.delete(k)
    while (mem.size > MAX_KEYS) {
      const oldest = [...mem.entries()].sort((a, b) => a[1].at - b[1].at)[0]
      mem.delete(oldest[0])
    }
    if (!file) return
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(Object.fromEntries(mem)), 'utf8')
  } catch (e) {
    log?.(`幂等表落盘失败（仅内存生效）：${e?.message ?? e}`)
  }
}

/**
 * 幂等包裹。key 为空 → 直接执行不记表。
 * 返回值恒为 fn 的结果；重放时附加 idempotentReplay: true（浅拷贝，不污染缓存）。
 */
export async function withIdempotency(store, key, fn) {
  const log = store?.log
  const file = store?.file
  if (file) hydrate(file, log)
  if (!key) return fn()

  const hit = mem.get(key)
  if (hit && Date.now() - hit.at < WINDOW_MS) {
    log?.(`幂等命中：requestId=${key}（${Math.round((Date.now() - hit.at) / 1000)}s 前执行过），返回首次结果`)
    const r = hit.result
    return typeof r === 'object' && r !== null ? { ...r, idempotentReplay: true } : r
  }

  const result = await fn()
  mem.set(key, { at: Date.now(), result })
  persist(file, log)
  return result
}

/** 测试/运维用：清空内存态（不删落盘文件）。 */
export function _resetIdempotency() {
  mem.clear()
  loadedFile = null
}

/** 默认落盘位置（index.js 传 dataDir 时拼 join(dataDir,'idempotency.json')）。 */
export function defaultStore(dataDir, log) {
  return { file: dataDir ? join(dataDir, 'idempotency.json') : null, log }
}

// ---------------------------------------------------------------------------
// 幂等键派生（2026-12-11 补充）
//
// 原先 index.js 用「全参数哈希」当键。问题是参数里混着一堆**不影响发出去是什么**的
// 元字段：护栏理由 reason、人格选择 personaSentence/personaCandidateId、force 开关。
// 模型重试时这些自由文本几乎必然换一种措辞 —— 键就变了，幂等失效，于是「同一句话
// 连发两遍」。2026-12-11 实测 bili_check 假阴性时一并确认了这条路径。
//
// 所以派生前先把元字段剔掉：键只由「这次到底要对外做什么」决定。
// ---------------------------------------------------------------------------

/** 不参与键的元字段（顶层与嵌套同名一律剔除）。 */
export const META_ARGS = new Set([
  'requestId', // 幂等键本身，单独参与
  'reason', // 护栏用的「为什么」，不进请求体
  'force', // 只影响本地闸，不影响请求
  'personaCandidateId', // 人格选择结果不回传 B 站
  'personaSentence',
  '_untrusted', // taint 标记
  '_why',
])

/** 参数规范化 + 哈希：键排序、剔元字段、16 位摘要。同参数恒同键。 */
export function hashArgs(v) {
  const s = JSON.stringify(v, (_k, val) => {
    if (!val || typeof val !== 'object' || Array.isArray(val)) return val
    return Object.fromEntries(
      Object.entries(val)
        .filter(([k]) => !META_ARGS.has(k))
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    )
  })
  return createHash('sha256').update(s ?? '').digest('hex').slice(0, 16)
}
