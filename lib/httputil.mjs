/**
 * bili-one · HTTP 通用件（从 index.js 原样下沉，v0.4.1）
 *
 * 为什么有这个文件：HTTP 层只有四件事是「插件无关」的——本机信任判定、
 * JSON 读写、路由包装。它们不认识 cfg/traffic/watch，谁要开 HTTP 都得用；
 * 业务路由（9 个端点）留在 index.js，编排谁调谁。
 * 原文出处：index.js:1789-1833（v0.4.0），搬迁零语义改动。
 */

/** JSON 响应：writeHead 一把梭，连接已断就吞掉（不该炸在 finally 里） */
export function json(res, code, body) {
  try {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(body))
  } catch {
    /* 连接已断 */
  }
}

/** 只认本机回环 + 本机同源（Host/Origin/Referer 校验，照搬 bili-scroll index.js:3396-3418 sameOriginOk，
 *  2026-12-04 v0.4.3 审计#2：光看 remoteAddress 时 DNS rebinding 的请求来源也是回环） */
export function isTrusted(req) {
  const ra = req.socket?.remoteAddress ?? ''
  if (ra !== '127.0.0.1' && ra !== '::1' && ra !== '::ffff:127.0.0.1') return false
  try {
    const host = String(req.headers.host || '')
    if (!host) return true // 没有 Host 头 = 不是浏览器/不是外来的 HTTP 请求
    if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host)) return false
    const pick = String(req.headers.origin || req.headers.referer || '')
    if (!pick) return true // 不是浏览器发的（本机脚本/宿主内部）
    try {
      const u = new URL(pick)
      const originAuthority = String(u.host || '').toLowerCase()
      const hostAuthority = String(host).toLowerCase()
      if (originAuthority && originAuthority === hostAuthority) return true
      // 端口也要比（scroll PR #94）：本机另一端口的页面也能驱动写接口
      const defaultPort = u.protocol === 'https:' ? '443' : '80'
      const withPort = (u.hostname + ':' + (u.port || defaultPort)).toLowerCase()
      return withPort === hostAuthority
    } catch {
      return false
    }
  } catch {
    return false
  }
}

/** 读请求体：64KB 上限，非 JSON 直接抛（route 统一转 500，不吞错） */
export async function readBody(req, limit = 64 * 1024) {
  const chunks = []
  let size = 0
  for await (const c of req) {
    size += c.length
    if (size > limit) throw new Error('请求体太大')
    chunks.push(c)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw) return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error('请求体不是 JSON')
  }
}

/** 统一路由：只认本机，异常一律 500 且带原文（不吞错） */
export function route(method, pathname, handler) {
  return async (req, res) => {
    if (!isTrusted(req)) return json(res, 403, { ok: false, error: '只允许本机访问' })
    if (req.method !== method) return json(res, 405, { ok: false, error: `只认 ${method}` })
    try {
      const body = method === 'POST' ? await readBody(req) : {}
      const out = await handler(body, req)
      json(res, 200, { ok: true, ...(out ?? {}) })
    } catch (e) {
      json(res, 500, { ok: false, error: e?.message ?? String(e) })
    }
  }
}
