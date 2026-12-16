/**
 * lib/cookie-refresh.mjs —— Cookie 续期（refresh_token 换一份新的 SESSDATA / bili_jct）
 * ============================================================================
 * 为什么有它：SESSDATA 有寿命（约 180 天，活跃会续），过期后所有登录态接口一夜
 * 变匿名。B 站给了 refresh_token 续期协议，不用让人再扫一次码：
 *
 *   ① GET  https://www.bilibili.com/correspond/1/{refresh_token}
 *           → HTML 里带 refresh_csrf
 *   ② POST https://api.bilibili.com/x/passport-login/web/cookie/refresh
 *           body: csrf=bili_jct, refresh_csrf, source=main_web, refresh_token
 *           → data.refresh_token（新）+ Set-Cookie：SESSDATA / bili_jct /
 *             DedeUserID / refresh_token
 *   ③ GET  https://api.bilibili.com/x/passport-login/web/confirm/refresh
 *           ?csrf=<新 bili_jct>&refresh_token=<新 refresh_token>
 *           → code 0 才算续期完成
 *
 * 注入式：fetchImpl 可换（测试替身），默认 globalThis.fetch。不读写盘——
 * 落盘交给调用方（bili_cookie_refresh 用 saveCredBoth，权限与登录一致）。
 * 缺 refresh_token 时**不发任何请求**，直接回 ok:false（别去碰接口白挨风控）。
 */
import { UA } from './wbi.mjs'
import { CRED_COOKIE_MAP } from './cred.mjs'

const API = 'https://api.bilibili.com'
const CORRESPOND = (rt) => `https://www.bilibili.com/correspond/1/${encodeURIComponent(rt)}`

/** Set-Cookie 名 → jar 键（在 base 映射上补 refresh_token）。 */
const COOKIE_MAP = { ...CRED_COOKIE_MAP, refresh_token: 'refresh_token' }

/** 续期要带的 Cookie 头：比 buildCookie 多一个 refresh_token（buildCookie 刻意不带它）。 */
export function refreshCookieHeader(cred) {
  const p = []
  if (cred?.sessdata) p.push(`SESSDATA=${cred.sessdata}`)
  if (cred?.bili_jct) p.push(`bili_jct=${cred.bili_jct}`)
  if (cred?.buvid3) p.push(`buvid3=${cred.buvid3}`)
  if (cred?.buvid4) p.push(`buvid4=${cred.buvid4}`)
  if (cred?.dedeuserid) p.push(`DedeUserID=${cred.dedeuserid}`)
  if (cred?.refresh_token) p.push(`refresh_token=${cred.refresh_token}`)
  return p.join('; ')
}

/**
 * 从对应页 HTML 取 refresh_csrf。
 * 页面把值放在 JS 里，形如 `refresh_csrf = "..."` 或 `"refresh_csrf":"..."`。
 * @returns {string} 空串 = 没找到（token 失效 / 页面改版）
 */
export function parseCorrespondCsrf(html) {
  const s = String(html ?? '')
  const m =
    s.match(/"refresh_csrf"\s*:\s*"([^"]+)"/) ||
    s.match(/refresh_csrf\s*[=:]\s*['"]([^'"]+)['"]/) ||
    s.match(/refresh_csrf[=:]([A-Za-z0-9%._~-]+)/)
  if (!m) return ''
  try {
    return decodeURIComponent(m[1])
  } catch {
    return m[1]
  }
}

/** Set-Cookie 头列表 → jar 字段（只认 COOKIE_MAP 里的键，值保持服务器原样编码）。 */
export function pickRefreshCookies(list) {
  const jar = {}
  for (const raw of list ?? []) {
    const first = String(raw).split(';')[0] || ''
    const i = first.indexOf('=')
    if (i <= 0) continue
    const k = first.slice(0, i).trim()
    const v = first.slice(i + 1).trim()
    if (COOKIE_MAP[k] && v) jar[COOKIE_MAP[k]] = v
  }
  return jar
}

function getSetCookie(res) {
  const h = res?.headers
  if (!h) return []
  if (typeof h.getSetCookie === 'function') return h.getSetCookie()
  if (typeof h.get === 'function') {
    const one = h.get('set-cookie')
    return one ? [one] : []
  }
  return Array.isArray(h['set-cookie']) ? h['set-cookie'] : []
}

/**
 * 走完整三步续期。成功返回 { ok:true, cred: 新凭证对象, changed:[字段] }。
 * 失败返回 { ok:false, why, code? }；第二步成功但第三步失败时带回 nextCred（调用方别落盘）。
 */
export async function refreshCookie(cred, { fetchImpl = globalThis.fetch, timeoutMs = 15000 } = {}) {
  const f = fetchImpl
  if (typeof f !== 'function') return { ok: false, why: '没有可用的 fetch' }
  if (!cred?.refresh_token) {
    return {
      ok: false,
      why: '凭据里没有 refresh_token，续期无从谈起',
      hint: '重新扫码登录一次（bili_login_start / bili_login_poll）；登录响应带 refresh_token 时会被存下',
    }
  }
  if (!cred?.bili_jct) return { ok: false, why: '凭据缺 bili_jct（csrf），无法续期' }

  // ① correspond 页 → refresh_csrf
  let html = ''
  try {
    const r1 = await f(CORRESPOND(cred.refresh_token), {
      headers: { 'User-Agent': UA, Cookie: refreshCookieHeader(cred) },
      signal: AbortSignal.timeout(timeoutMs),
    })
    html = await r1.text()
  } catch (e) {
    return { ok: false, why: 'correspond 页请求失败：' + String(e?.message ?? e) }
  }
  const refreshCsrf = parseCorrespondCsrf(html)
  if (!refreshCsrf) {
    return { ok: false, why: 'correspond 页里没找到 refresh_csrf（refresh_token 失效或页面改版）' }
  }

  // ② POST cookie/refresh
  let j2 = null
  let jar = {}
  try {
    const body = new URLSearchParams({
      csrf: cred.bili_jct,
      refresh_csrf: refreshCsrf,
      source: 'main_web',
      refresh_token: cred.refresh_token,
    }).toString()
    const r2 = await f(API + '/x/passport-login/web/cookie/refresh', {
      method: 'POST',
      headers: {
        'User-Agent': UA,
        Cookie: refreshCookieHeader(cred),
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: 'https://www.bilibili.com/',
      },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    })
    jar = pickRefreshCookies(getSetCookie(r2))
    try {
      j2 = await r2.json()
    } catch {
      j2 = null
    }
  } catch (e) {
    return { ok: false, why: '刷新请求失败：' + String(e?.message ?? e) }
  }
  if (!j2) return { ok: false, why: '刷新响应不是 JSON（可能被风控页拦截）' }
  if (j2.code !== 0) {
    return { ok: false, code: j2.code, why: j2.message || `刷新失败 code=${j2.code}`, raw: j2 }
  }
  const newRefresh = j2?.data?.refresh_token || jar.refresh_token || ''
  if (!newRefresh) {
    return { ok: false, why: '刷新响应里没有新的 refresh_token（无法确认续期结果）', raw: j2 }
  }
  const nextCred = { ...cred, ...jar, refresh_token: newRefresh }

  // ③ 确认。老 token 会立刻失效——不确认等于白换一次，还可能把两边都弄坏。
  let j3 = null
  try {
    const qs = new URLSearchParams({ csrf: nextCred.bili_jct || cred.bili_jct, refresh_token: newRefresh })
    const r3 = await f(API + '/x/passport-login/web/confirm/refresh?' + qs.toString(), {
      headers: { 'User-Agent': UA, Cookie: refreshCookieHeader(nextCred) },
      signal: AbortSignal.timeout(timeoutMs),
    })
    try {
      j3 = await r3.json()
    } catch {
      j3 = null
    }
  } catch (e) {
    return { ok: false, why: '确认请求失败：' + String(e?.message ?? e), nextCred }
  }
  if (!j3) return { ok: false, why: '确认响应不是 JSON', nextCred }
  if (j3.code !== 0) {
    return { ok: false, code: j3.code, why: j3.message || `确认失败 code=${j3.code}`, raw: j3, nextCred }
  }
  return { ok: true, cred: nextCred, changed: Object.keys(jar), newRefreshToken: newRefresh }
}
