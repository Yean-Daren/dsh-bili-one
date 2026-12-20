import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isAllowedAudioUrl, outboundAudioType, upstreamHeaders, pipeFetch } from '../lib/audio-proxy.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

class MockRes extends EventEmitter {
  constructor() { super(); this.status = 0; this.headers = {}; this.chunks = []; this.headersSent = false; this.writableEnded = false; this.destroyed = false; this.writeRet = true; this.writes = 0 }
  writeHead(s, h) { this.status = s; this.headers = h || {}; this.headersSent = true }
  write(c) { this.writes++; this.chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c))); return this.writeRet }
  end(c) { if (c !== undefined) this.write(c); this.writableEnded = true }
  destroy() { this.destroyed = true }
  body() { return Buffer.concat(this.chunks).toString() }
  json() { return JSON.parse(this.body()) }
}

function upRes(status, headers, chunks) {
  const hmap = {}; for (const [k, v] of Object.entries(headers || {})) hmap[k.toLowerCase()] = v
  return { ok: status >= 200 && status < 300, status, headers: { get: (k) => hmap[String(k).toLowerCase()] ?? null }, body: (async function* () { for (const c of chunks || []) yield Buffer.from(c) })() }
}

test('isAllowedAudioUrl 只认 B 站 CDN 的 https 域', () => {
  assert.equal(isAllowedAudioUrl('https://upos-sz-mirrorcos.bilivideo.com/a.m4s?x=1'), true)
  assert.equal(isAllowedAudioUrl('https://i0.hdslb.com/a'), true)
  assert.equal(isAllowedAudioUrl('https://upos-sz-mirrorakam.akamaized.net/x.m4s'), true)
  assert.equal(isAllowedAudioUrl('https://us.akamaized.net/x.m4s'), false)
  assert.equal(isAllowedAudioUrl('https://upos-evil.akamaized.net.evil.com/x'), false)
  assert.equal(isAllowedAudioUrl('https://akamaized.net/x.m4s'), false)
  assert.equal(isAllowedAudioUrl('https://example.com/a.m4s'), false)
  assert.equal(isAllowedAudioUrl('http://upos-sz-mirrorcos.bilivideo.com/a.m4s'), false)
  assert.equal(isAllowedAudioUrl('https://evilbilivideo.com/a'), false)
  assert.equal(isAllowedAudioUrl(''), false)
  assert.equal(isAllowedAudioUrl('not a url'), false)
})

test('outboundAudioType：audio/* 原样保留，其余强制 fallback', () => {
  assert.equal(outboundAudioType('audio/mp4'), 'audio/mp4')
  assert.equal(outboundAudioType('audio/x-m4a; charset=binary'), 'audio/x-m4a; charset=binary')
  assert.equal(outboundAudioType('application/octet-stream'), 'audio/mp4')
  assert.equal(outboundAudioType('application/octet-stream', 'audio/mpeg'), 'audio/mpeg')
  assert.equal(outboundAudioType(''), 'audio/mp4')
  assert.equal(outboundAudioType(null), 'audio/mp4')
})

test('upstreamHeaders：合法 Range 透传，非法丢弃', () => {
  const h = upstreamHeaders('bytes=0-1023')
  assert.equal(h.range, 'bytes=0-1023')
  assert.match(h['user-agent'], /Mozilla/)
  assert.equal(h.referer, 'https://www.bilibili.com/')
  assert.equal(upstreamHeaders('bytes=100-').range, 'bytes=100-')
  assert.equal(upstreamHeaders('bytes=-500').range, 'bytes=-500')
  assert.equal('range' in upstreamHeaders('bytes=abc-def'), false)
  assert.equal('range' in upstreamHeaders('items=0-1'), false)
  assert.equal('range' in upstreamHeaders(''), false)
  assert.equal('range' in upstreamHeaders(undefined), false)
})

test('pipeFetch：Range 透传给上游、206/Content-Range 透传、出站 content-type 强制 audio/*', async () => {
  const res = new MockRes()
  const req = new EventEmitter(); req.headers = { range: 'bytes=0-3' }
  let seenUrl = '', seenHeaders = null
  const fetchImpl = async (u, opts) => { seenUrl = u; seenHeaders = opts.headers; return upRes(206, { 'content-type': 'application/octet-stream', 'content-range': 'bytes 0-3/10', 'content-length': '4' }, ['abcd']) }
  const r = await pipeFetch('https://upos-sz-mirrorcos.bilivideo.com/x.m4s', req, res, { fetchImpl })
  assert.equal(r.ok, true); assert.equal(r.status, 206); assert.equal(r.bytes, 4)
  assert.equal(seenHeaders.range, 'bytes=0-3')
  assert.equal(res.status, 206)
  assert.equal(res.headers['content-type'], 'audio/mp4')
  assert.equal(res.headers['accept-ranges'], 'bytes')
  assert.equal(res.headers['content-range'], 'bytes 0-3/10')
  assert.equal(res.headers['content-length'], '4')
  assert.equal(res.body(), 'abcd')
})

test('pipeFetch：上游不足 200 → JSON 错误 + 不透传', async () => {
  const res = new MockRes()
  const req = new EventEmitter(); req.headers = {}
  const r = await pipeFetch('https://upos-sz-mirrorcos.bilivideo.com/x.m4s', req, res, { fetchImpl: async () => ({ ok: false, status: 500, headers: { get: () => null } }) })
  assert.equal(r.ok, false); assert.equal(r.status, 500)
  assert.equal(res.status, 500)
  assert.equal(res.json().ok, false)
  assert.match(res.json().error, /500/)
})
test('pipeFetch：非白名单 URL → 400 且不发起上游 fetch', async () => {
  const res = new MockRes()
  const req = new EventEmitter(); req.headers = {}
  let called = 0
  const r = await pipeFetch('https://evil.example.com/a.m4s', req, res, { fetchImpl: async () => { called++; return upRes(200, {}, ['x']) } })
  assert.equal(r.ok, false); assert.equal(r.status, 400); assert.equal(called, 0)
  assert.equal(res.status, 400); assert.match(res.json().error, /CDN/)
})

test('pipeFetch：客户端断开 → 立刻 abort 上游 fetch（双端 abort）', async () => {
  const res = new MockRes()
  const req = new EventEmitter(); req.headers = {}
  let aborted = false
  const fetchImpl = (u, opts) => new Promise((resolve, reject) => { opts.signal.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')) }) })
  const pr = pipeFetch('https://upos-sz-mirrorcos.bilivideo.com/x.m4s', req, res, { fetchImpl })
  await new Promise((r) => setImmediate(r))
  res.emit('close')
  const r = await pr
  assert.equal(aborted, true)
  assert.equal(r.ok, false)
})

test('pipeFetch：上游挂死超时 → 504 JSON（不写头后再炸）', async () => {
  const res = new MockRes()
  const req = new EventEmitter(); req.headers = {}
  const fetchImpl = (u, opts) => new Promise((resolve, reject) => { opts.signal.addEventListener('abort', () => reject(new Error('upstream timeout'))) })
  const r = await pipeFetch('https://upos-sz-mirrorcos.bilivideo.com/x.m4s', req, res, { fetchImpl, timeoutMs: 30 })
  assert.equal(r.ok, false); assert.equal(r.status, 504)
  assert.equal(res.status, 504)
  assert.match(res.json().error, /超时/)
})

test('pipeFetch：写端背压（write 返回 false）等 drain 再继续', async () => {
  const res = new MockRes()
  res.writeRet = false
  const req = new EventEmitter(); req.headers = {}
  const done = pipeFetch('https://upos-sz-mirrorcos.bilivideo.com/x.m4s', req, res, { fetchImpl: async () => upRes(200, { 'content-type': 'audio/mp4' }, ['aa', 'bb']) })
  await new Promise((r) => setImmediate(r))
  assert.equal(res.writes, 1)            // 第二块卡在背压
  res.writeRet = true
  res.emit('drain')
  await new Promise((r) => setImmediate(r))
  res.emit('drain')
  const r = await done
  assert.equal(r.ok, true); assert.equal(r.bytes, 4)
  assert.equal(res.body(), 'aabb')
})

test('接线：index.js import 了 pipeFetch 且挂了 GET /audio（静态钉死）', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(src, /import \{ pipeFetch as audioPipeFetch \} from '\.\/lib\/audio-proxy\.mjs'/)
  assert.match(src, /async function audioProxyFor\(req, res, url\)/)
  assert.match(src, /sub === '\/audio'\) return audioProxyFor\(req, res, url\)/)
  assert.match(src, /await audioPipeFetch\(u, req, res, \{ fallbackType: fb \}\)/)
  assert.match(src, /audioDirect\(bvid, quality, \{ cred: readCred\(\), api, linkCache: audioLinkCache \}\)/)
})
