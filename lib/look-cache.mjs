// lib/look-cache.mjs —— 看视频（bili_watch）结果缓存（矩阵 :183）
// 参照 src/look.js:125~134：sha1 做 key + 24 小时 TTL；独立于 api-cache.json（另一套）。
// key = sha1(规范化参数 JSON)；落盘 = <dir>/<sha1>.json，内容 { at, key, value }。
// 只缓存「成功的看片结果」；过期/坏文件当 miss（绝不把半截数据喂回去）。
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

export const LOOK_TTL_MS = 24 * 3600 * 1000
export const LOOK_CACHE_VERSION = 1

/** 规范化参数 → sha1 十六进制 key（参数顺序无关；缺省值固定下来，避免 undefined/'' 两种 key） */
export function lookCacheKey(input = {}) {
  const norm = {
    v: LOOK_CACHE_VERSION,
    bvid: String(input.bvid ?? '').trim(),
    frames: Number(input.frames) || 0,
    strategy: String(input.strategy ?? 'compact').trim() || 'compact',
    detail: String(input.detail ?? 'low').trim() || 'low',
    height: Number(input.height) || 0,
    maxSheets: Number(input.maxSheets) || 0,
  }
  const keys = Object.keys(norm).sort()
  const ordered = {}
  for (const k of keys) ordered[k] = norm[k]
  return createHash('sha1').update(JSON.stringify(ordered)).digest('hex')
}

export function makeLookCache({ dir, ttlMs = LOOK_TTL_MS, now = () => Date.now() } = {}) {
  if (!dir) throw new Error('look-cache: dir required')
  const fileOf = (key) => join(dir, `${String(key).replace(/[^0-9a-f]/gi, '')}.json`)

  function get(key) {
    if (!key) return null
    try {
      const j = JSON.parse(readFileSync(fileOf(key), 'utf8'))
      if (!j || typeof j !== 'object' || typeof j.at !== 'number') return null
      if (!Number.isFinite(j.at)) return null
      if (j.key && j.key !== key) return null
      if (now() - j.at > ttlMs || j.at > now() + 60_000) return null
      return { at: j.at, value: j.value }
    } catch {
      return null
    }
  }

  function put(key, value) {
    if (!key) return false
    try {
      mkdirSync(dir, { recursive: true })
      writeFileSync(fileOf(key), JSON.stringify({ at: now(), key, value }))
      return true
    } catch {
      return false
    }
  }

  function prune() {
    let removed = 0
    try {
      for (const f of readdirSync(dir)) {
        if (!/^[0-9a-f]{40}\.json$/i.test(f)) continue
        const p = join(dir, f)
        try {
          const j = JSON.parse(readFileSync(p, 'utf8'))
          if (!j || typeof j.at !== 'number' || now() - j.at > ttlMs) { unlinkSync(p); removed++ }
        } catch {
          try { unlinkSync(p); removed++ } catch {}
        }
      }
    } catch {}
    return removed
  }

  function size() {
    try { return readdirSync(dir).filter((f) => /^[0-9a-f]{40}\.json$/i.test(f)).length } catch { return 0 }
  }

  return { get, put, prune, size, fileOf }
}
