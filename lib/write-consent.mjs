/**
 * lib/write-consent.mjs —— 人类授权写入 · 双层门控（矩阵 :359）
 *
 * 参考：dsh-bili-humanism/lib/writer.mjs:26-106（grant()）。
 * 为什么是「两层」：
 *   第一层 配置布尔：设置页里那三个写回开关（enableLikeWrites /
 *     enableFavoriteWrites / enableCoinWrites / enableHistoryWrites）必须为 true；
 *   第二层 授权文件：writePolicyPath 指向人签的 JSON 授权书 ——
 *     version 1 / enabled / handoverConfirmed / accountId / id / expiresAt 未过期 /
 *     p[kind].enabled / maxWrites 1..100 / allReadings 或 videos 列表；
 *     coins 还要求 maxPerVideo ∈ {1,2} 且 maxCoins 1..200。
 *
 * 接入策略（opt-in）：writePolicyPath 为空 = 这一层没启用（老行为不变，其余闸照旧）。
 * 一旦填了路径，就 fail-closed：读不到 / 写坏了 / 过期了，一律拒。
 */
import { readFileSync } from 'node:fs'

/** kind → 第一层配置布尔 */
export const SWITCHES = {
  history: 'enableHistoryWrites',
  favorites: 'enableFavoriteWrites',
  likes: 'enableLikeWrites',
  coins: 'enableCoinWrites',
}

export const CONSENT_KINDS = Object.keys(SWITCHES)

const MAX_POLICY_BYTES = 65536
const ID_RE = /^[a-zA-Z0-9_-]{1,80}$/
const BVID_RE = /^BV[0-9A-Za-z]{10}$/

/** 纯数字字符串且落在安全整数内（accountId 必须是字符串数字，不接受 number） */
export function numeric(v) {
  return typeof v === 'string' && /^[1-9][0-9]{0,15}$/.test(v) && Number.isSafeInteger(Number(v))
}

const deny = (why) => ({ ok: false, why })
const invalid = () => deny('WRITE_POLICY_INVALID')

/**
 * 读授权文件：≤64KB、能 JSON.parse、是对象。任何一步失败都是 WRITE_POLICY_INVALID。
 * @returns {{ ok: true, policy: object } | { ok: false, why: string }}
 */
export function readPolicy(path) {
  if (!path || typeof path !== 'string') return invalid()
  let buf
  try {
    buf = readFileSync(path)
  } catch {
    return invalid()
  }
  if (buf.length > MAX_POLICY_BYTES) return invalid()
  let p
  try {
    p = JSON.parse(buf.toString('utf8'))
  } catch {
    return invalid()
  }
  if (!p || typeof p !== 'object' || Array.isArray(p)) return invalid()
  return { ok: true, policy: p }
}

/**
 * 两层都验：配置布尔 + 授权文件。
 * @param {object} cfg           归一化后的设置（含开关与 writePolicyPath）
 * @param {'history'|'favorites'|'likes'|'coins'} kind
 * @param {{ now?: number }} [opts]  now 缺省 Date.now()（测试可注入）
 * @returns {{ ok: true, policy: object } | { ok: false, why: string }}
 */
export function grant(cfg, kind, opts = {}) {
  const now = Number.isFinite(opts.now) ? opts.now : Date.now()
  if (!Object.hasOwn(SWITCHES, kind)) return deny('WRITE_SCOPE_DENIED')
  if (!cfg || cfg[SWITCHES[kind]] !== true) return deny('WRITE_DISABLED')

  const pr = readPolicy(cfg.writePolicyPath)
  if (!pr.ok) return invalid()
  const p = pr.policy

  if (p.version !== 1 || p.enabled !== true || p.handoverConfirmed !== true) return invalid()
  if (!numeric(p.accountId)) return invalid()
  if (typeof p.id !== 'string' || !ID_RE.test(p.id)) return invalid()
  const exp = typeof p.expiresAt === 'string' ? Date.parse(p.expiresAt) : NaN
  if (!Number.isFinite(exp)) return invalid()
  if (exp <= now) return deny('WRITE_GRANT_EXPIRED')

  const scope = p[kind]
  if (!scope || typeof scope !== 'object' || scope.enabled !== true) return deny('WRITE_SCOPE_DENIED')
  if (!Number.isInteger(scope.maxWrites) || scope.maxWrites < 1 || scope.maxWrites > 100) return invalid()

  const videosOk =
    Array.isArray(p.videos) &&
    p.videos.length > 0 &&
    p.videos.length <= 100 &&
    p.videos.every((v) => typeof v === 'string' && BVID_RE.test(v))
  if (p.allReadings !== true && !videosOk) return invalid()

  if (kind === 'coins') {
    const c = p.coins
    const coinsOk =
      c &&
      [1, 2].includes(c.maxPerVideo) &&
      Number.isInteger(c.maxCoins) &&
      c.maxCoins >= 1 &&
      c.maxCoins <= 200
    if (!coinsOk) return invalid()
  }

  return { ok: true, policy: p }
}

/**
 * 接入点用的门：writePolicyPath 没填 = 跳过（skipped:true）；填了就等同 grant()。
 * @returns {{ ok: true, skipped?: boolean, policy?: object } | { ok: false, why: string }}
 */
export function gate(cfg, kind, opts = {}) {
  if (!cfg || !String(cfg.writePolicyPath || '').trim()) return { ok: true, skipped: true }
  return grant(cfg, kind, opts)
}

/** 工具动作名 → 授权 kind（三连的 like/fav/coin 一一对到 likes/favorites/coins） */
export const KIND_OF_ACTION = { like: 'likes', fav: 'favorites', coin: 'coins', history: 'history' }
