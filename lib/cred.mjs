/**
 * lib/cred.mjs —— 凭据单点（换血批次1，底模：dsh-bili-watch/lib/cred.mjs）
 * ============================================================================
 * 换血缘由（audit-bili-one + 主人换血指令 2026-12-03）：凭据知识原来散在三处——
 *   ① lib/bili.mjs buildCookie 字段清单硬编码
 *   ② lib/bili.mjs loadCred 裸 JSON.parse，坏凭证与未登录混为一谈静默返回 null
 *   ③ lib/login.mjs pickCookies 又一份 want 映射（还缺 buvid4）
 * 照 bili-watch 的规矩收进本文件：**lib 只做行为并返回结构化结果，文案归调用方。**
 *
 * 判据与拼装分离：
 *   - CRED_REQUIRED = 能发「登录态请求」必须齐的字段（少一个都可能让接口静默返回
 *     空数据，比匿名更难排查——bili-watch A-4/W-28 的教训）。
 *   - CRED_COOKIE_MAP = Set-Cookie 名 → jar 键 的映射，比判据宽松（dedeuserid 只
 *     进 Cookie 不进判据）。
 * ============================================================================
 */
import { appendDeviceToCookie, loadDevice } from './device.mjs'
import { readFileSync } from 'node:fs'

/** 一份「能拿去发登录态请求」的凭证必须齐的字段。 */
export const CRED_REQUIRED = ['sessdata', 'bili_jct', 'buvid3', 'buvid4']

/** Set-Cookie 名 → jar 键。pickLoginCookies 与 buildCookie 共用这一张表。 */
export const CRED_COOKIE_MAP = {
  SESSDATA: 'sessdata',
  bili_jct: 'bili_jct',
  DedeUserID: 'dedeuserid',
  buvid3: 'buvid3',
  buvid4: 'buvid4',
  refresh_token: 'refresh_token', // 续期（bili_cookie_refresh）；不进 CRED_REQUIRED
}

/** 缺哪些必填字段（空数组 = 齐全）。不判断文件、不读盘，纯判据。 */
export function missingCredFields(obj) {
  return CRED_REQUIRED.filter((k) => !obj?.[k])
}

/**
 * 读一份凭证并校验。**不打印任何东西**——文案由调用方决定（bili-watch 纪律）。
 * @param {string} path
 * @returns {{ ok: true, value: object } | { ok: false, why: 'enoent'|'unreadable'|'bad-json'|'incomplete', missing?: string[], message?: string }}
 */
export function readCred(path) {
  let raw
  try {
    raw = readFileSync(path, 'utf8')
  } catch (e) {
    return { ok: false, why: e?.code === 'ENOENT' ? 'enoent' : 'unreadable', message: String(e?.message || e) }
  }
  let j
  try {
    j = JSON.parse(raw)
  } catch (e) {
    return { ok: false, why: 'bad-json', message: String(e?.message || e) }
  }
  const missing = missingCredFields(j)
  if (missing.length) return { ok: false, why: 'incomplete', missing, value: j }
  return { ok: true, value: j }
}

/**
 * Set-Cookie 头列表 → 凭证 jar（轮询登录响应用）。
 * 每条只取 `k=v` 第一段，Path/Expires 等后缀丢弃。
 * @param {string[]} list
 * @returns {Record<string, string>}
 */
export function pickLoginCookies(list) {
  const jar = {}
  for (const raw of list ?? []) {
    const first = String(raw).split(';')[0] || ''
    const i = first.indexOf('=')
    if (i <= 0) continue
    const k = first.slice(0, i).trim()
    const v = first.slice(i + 1).trim()
    if (CRED_COOKIE_MAP[k] && v) jar[CRED_COOKIE_MAP[k]] = v
  }
  return jar
}

/**
 * 从凭证对象拼 Cookie 头。缺失字段就少拼一个，不报错（匿名降级请求）。
 * @param {object|null} cred
 * @returns {string}
 */
// 设备缓存（2026-12-09 大肥鱼风格项 m09760：声明提到使用处之前，模块加载期即初始化）
let _dev = null
let _devAt = 0

export function buildCookie(cred) {
  const p = []
  if (cred?.sessdata) p.push(`SESSDATA=${cred.sessdata}`)
  if (cred?.bili_jct) p.push(`bili_jct=${cred.bili_jct}`)
  if (cred?.buvid3) p.push(`buvid3=${cred.buvid3}`)
  if (cred?.buvid4) p.push(`buvid4=${cred.buvid4}`)
  if (cred?.dedeuserid) p.push(`DedeUserID=${cred.dedeuserid}`)
  const base = p.join('; ')
  if (!base) return base
  /* P12 刀1 接线（审核 2026-12-05）：有凭据的请求补设备键（buvid3/buvid4/b_nut/_uuid/bili_ticket，
     appendDeviceToCookie 自带「缺什么补什么」语义，凭据里已有的键不覆盖）。
     memo 600s：buildCookie 每请求走，不能每次读盘。 */
  if (Date.now() - _devAt > 600_000) { _dev = loadDevice(); _devAt = Date.now() }
  return appendDeviceToCookie(base, _dev)
}
