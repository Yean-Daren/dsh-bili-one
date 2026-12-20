// 音频代理 pipeFetch（矩阵 :325）——Range 透传 + 双端 abort + 强制 content-type。
//
// 场景：浏览器 / 外部播放器用 <audio src="/api/bili-one/audio?bvid=..."> 拉音频。
// 直接把 B 站 dash 音轨的直链丢给 <audio> 有两个老坑：
//   1) CDN 回的 content-type 常是 application/octet-stream —— <audio> 认出不来，不播也不 seek；
//   2) 直链带 deadline、且暴露客户端 IP 给 CDN。
// 本模块只做「代理一层」：把客户端的 Range 原样带给上游，上游 200/206 的字节流直通回响应体
// （不落盘、不整段缓冲），出站 content-type 一律强制成 audio/*。
// 双端 abort：客户端断开连接立刻掐上游 fetch（AbortController）；上游超时/报错则断响应端。
// 只在 B 站 CDN 白名单域内取流（https）——不做开放代理。

export const AUDIO_UPSTREAM_DOMAINS = ['bilivideo.com', 'hdslb.com', 'bilibili.com']
// Akamai 只收 B 站自己的 upos-* 镜像域（整个 akamaized.net 含其他客户子域，按 glm 审阅意见收紧）
const AKAMAI_HOST_RE = /^upos-[a-z0-9-]+\.akamaized\.net$/
export const AUDIO_DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'

/** 音频代理只认 B 站 CDN 的 https 直链：防被当开放代理（SSRF）使 */
export function isAllowedAudioUrl(raw) {
  try {
    const u = new URL(String(raw || ''))
    if (u.protocol !== 'https:') return false
    const host = u.hostname.toLowerCase()
    if (AKAMAI_HOST_RE.test(host)) return true
    return AUDIO_UPSTREAM_DOMAINS.some((d) => host === d || host.endsWith('.' + d))
  } catch {
    return false
  }
}

/** 出站 content-type：上游已是 audio/* 就原样保留（含参数）；其余（octet-stream/json/空）强制 fallback */
export function outboundAudioType(upstreamType, fallback = 'audio/mp4') {
  const raw = String(upstreamType || '').trim()
  const main = raw.split(';')[0].trim().toLowerCase()
  if (main.startsWith('audio/')) return raw
  return fallback
}

/** 带给上游的请求头：Range 只透传合法形态（bytes=a-b / bytes=a- / bytes=-n），其余丢弃 */
export function upstreamHeaders(clientRange, { ua = AUDIO_DEFAULT_UA, referer = 'https://www.bilibili.com/' } = {}) {
  const h = { 'user-agent': ua, referer }
  const r = typeof clientRange === 'string' ? clientRange.trim() : ''
  if (/^bytes=\d*-\d*$/.test(r) && /\d/.test(r)) h.range = r
  return h
}

function headerOf(headers, name) {
  if (!headers) return ''
  if (typeof headers.get === 'function') return headers.get(name) ?? ''
  const k = Object.keys(headers).find((x) => x.toLowerCase() === name)
  return k ? headers[k] : ''
}

function writeJson(res, status, obj) {
  try {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(obj))
  } catch {}
}

/**
 * 代理一个音频直链到 HTTP 响应。
 * opts.fetchImpl 可注入（测试用）；timeoutMs<=0 关超时。
 * 返回 { ok, status, bytes, why? }。响应头已由本函数写——调用方不要重复 writeHead。
 */
export async function pipeFetch(url, req, res, { fetchImpl = fetch, fallbackType = 'audio/mp4', ua = AUDIO_DEFAULT_UA, referer = 'https://www.bilibili.com/', timeoutMs = 20000 } = {}) {
  if (!isAllowedAudioUrl(url)) {
    writeJson(res, 400, { ok: false, error: '音频代理只认 B 站 CDN 的 https 直链' })
    return { ok: false, status: 400, bytes: 0, why: '音频代理只认 B 站 CDN 的 https 直链' }
  }
  const ac = new AbortController()
  let timedOut = false
  const timer = timeoutMs > 0 ? setTimeout(() => { timedOut = true; try { ac.abort(new Error('upstream timeout')) } catch { ac.abort() } }, timeoutMs) : null
  if (timer && typeof timer.unref === 'function') timer.unref()
  // 双端 abort：客户端提前断开（req/res close 且响应未写完）→ 立刻掐上游 fetch
  const onClientClose = () => { if (!res.writableEnded) { try { ac.abort(new Error('client closed')) } catch { ac.abort() } } }
  if (typeof req?.once === 'function') req.once('close', onClientClose)
  if (typeof res?.once === 'function') res.once('close', onClientClose)
  let bytes = 0
  try {
    const range = headerOf(req?.headers, 'range')
    const up = await fetchImpl(url, { headers: upstreamHeaders(range, { ua, referer }), signal: ac.signal })
    if (!up || !up.ok) {
      const st = up?.status || 502
      writeJson(res, st, { ok: false, error: `上游音频源 ${st}` })
      return { ok: false, status: st, bytes: 0, why: `上游音频源 ${st}` }
    }
    const ct = outboundAudioType(headerOf(up.headers, 'content-type'), fallbackType)
    const out = { 'content-type': ct, 'accept-ranges': 'bytes', 'cache-control': 'no-store' }
    const cl = headerOf(up.headers, 'content-length')
    if (cl) out['content-length'] = cl
    const cr = headerOf(up.headers, 'content-range')
    if (cr) out['content-range'] = cr
    res.writeHead(up.status || 200, out)
    const body = up.body
    if (body && typeof body[Symbol.asyncIterator] === 'function') {
      for await (const chunk of body) {
        bytes += chunk.length ?? chunk.byteLength ?? 0
        if (res.write(chunk) === false) await new Promise((r) => { res.once('drain', r); res.once('close', r) })
        if (res.destroyed) break
      }
    } else if (body) {
      const buf = Buffer.from(body)
      bytes = buf.length
      res.write(buf)
    }
    if (!res.writableEnded) res.end()
    return { ok: true, status: up.status || 200, bytes }
  } catch (e) {
    const why = timedOut ? `上游超时（${timeoutMs}ms）` : (e?.message ?? String(e))
    if (!res.headersSent) writeJson(res, timedOut ? 504 : 502, { ok: false, error: why })
    else if (!res.writableEnded && typeof res.destroy === 'function') { try { res.destroy(e) } catch {} }
    return { ok: false, status: timedOut ? 504 : 502, bytes, why }
  } finally {
    if (timer) clearTimeout(timer)
    if (typeof req?.off === 'function') req.off('close', onClientClose)
    if (typeof res?.off === 'function') res.off('close', onClientClose)
  }
}
