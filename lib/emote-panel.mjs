/**
 * lib/emote-panel.mjs —— 真实表情名册（补上 lib/emote.mjs 缺的那一半）
 * ============================================================================
 * 为什么需要：lib/emote.mjs 的 tidyEmotes 支持 allowed 白名单，但底模从来没搬
 * 「表情面板」——调用方拿不到真实表情名，只能全剥。全剥是安全侧（模型编的假
 * 表情码会让评论发送失败），代价是评论永远没有表情，而 dsh-bili-eyes 的评论
 * 契约要求能带表情。
 *
 * 本模块只做一件事：拿到「这个账号真正可用的表情名」，供 tidyEmotes 做白名单。
 * 三条来源，按可靠性排序：
 *   ① 本地缓存（emote-cache.json，默认 7 天）——不发请求
 *   ② 面板接口 GET /x/emote/user/panel/web?business=reply（需登录态）
 *   ③ 都没有 → 返回 names:null，调用方退回全剥（不编名单，宁可没有）
 *
 * 实测（2026-12-11，带登录凭据）：匿名返回 data.packages=null；登录态返回 4 个包、
 * 414 个表情，表情名在 data.packages[].emote[].text。
 * ============================================================================
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { getJson } from './bili.mjs'

export const PANEL_URL = 'https://api.bilibili.com/x/emote/user/panel/web?business=reply'
export const TTL_MS = 7 * 24 * 3600 * 1000

function readCache(file) {
  try {
    const o = JSON.parse(readFileSync(file, 'utf8'))
    if (!Array.isArray(o?.names) || !Number.isFinite(o?.at)) return null
    return { names: o.names.filter((x) => typeof x === 'string' && x), at: o.at }
  } catch { return null }
}

function writeCache(file, obj) {
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(obj), 'utf8')
    return true
  } catch { return false }
}

/**
 * 取真实表情名册。
 * @param {{cred?:object, cacheFile?:string, ttlMs?:number, now?:number, timeoutMs?:number}} [opts]
 * @returns {Promise<{ok:boolean, names:string[]|null, source:'cache'|'api'|'none', at?:number, why?:string, count?:number}>}
 *   names 为 null 表示「拿不到」，调用方应退回全剥；永不抛错。
 */
export async function emoteNames({ cred, cacheFile, ttlMs = TTL_MS, now = Date.now(), timeoutMs = 12000, fetchJson = getJson } = {}) {
  const hit = cacheFile ? readCache(cacheFile) : null
  if (hit && now - hit.at < ttlMs) {
    return { ok: true, names: hit.names, source: 'cache', at: hit.at, count: hit.names.length }
  }

  const r = await fetchJson(PANEL_URL, cred, timeoutMs)
  if (!r?.ok) return { ok: false, names: null, source: 'none', why: String(r?.why || '拉取表情面板失败') }

  const names = []
  for (const g of r.data?.packages || []) {
    for (const e of g?.emote || []) {
      const t = e?.text
      if (typeof t === 'string' && t) names.push(t)
    }
  }
  if (!names.length) return { ok: false, names: null, source: 'none', why: '面板未返回表情（可能未登录或接口变更）' }

  if (cacheFile) writeCache(cacheFile, { at: now, names })
  return { ok: true, names, source: 'api', at: now, count: names.length }
}

/** 只读缓存（同步、不发请求）；没有就返回 null。给不需要网络的路径用。 */
export function cachedEmoteNames(cacheFile, { ttlMs = TTL_MS, now = Date.now() } = {}) {
  const hit = cacheFile ? readCache(cacheFile) : null
  if (!hit) return null
  if (now - hit.at >= ttlMs) return null
  return hit.names
}
