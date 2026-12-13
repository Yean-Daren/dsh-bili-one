import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { avToBv, bvToAv, parse, resolve, normalizeBvidSync } from '../lib/bvid.mjs'

test('av→BV 已知对照', () => {
  assert.equal(avToBv(170001), 'BV17x411w7KC')
  assert.equal(avToBv(2), 'BV1xx411c7mD')
  assert.equal(avToBv('170001'), 'BV17x411w7KC', '字符串也吃')
})

test('av↔BV 往返一致', () => {
  for (const a of [1, 2, 170001, 999999999999, 113333846521097]) {
    const bv = avToBv(a)
    assert.match(bv, /^BV[0-9A-Za-z]{10}$/)
    assert.equal(bvToAv(bv), String(a), `av${a} 往返`)
  }
})

test('av 非法输入返回 null', () => {
  assert.equal(avToBv(0), null)
  assert.equal(avToBv(-5), null)
  assert.equal(avToBv('abc'), null)
  assert.equal(avToBv(''), null)
  assert.equal(avToBv(2n ** 60n), null, '超 MAX_AID')
})

test('BV 非法输入返回 null', () => {
  assert.equal(bvToAv('BV17x411w7K'), null, '位数不够')
  assert.equal(bvToAv('BV17x411w7KCC'), null, '位数过多')
  assert.equal(bvToAv('AV17x411w7KC'), null, '前缀不对')
  assert.equal(bvToAv(''), null)
  assert.equal(bvToAv(null), null)
})

test('BV 含字母表外字符（I / O / 0）判非法', () => {
  // I O l 0 都不在 58 字符表里，不能被宽容成某个 av 号
  assert.equal(bvToAv('BV1Ix411c7mD'), null)
  assert.equal(bvToAv('BV1Ox411c7mD'), null)
  assert.equal(bvToAv('BV10x411c7mD'), null)
})

test('parse：BV 号（含带 p 参数的完整链接）', () => {
  assert.deepEqual(parse('BV17x411w7KC'), { kind: 'bv', bvid: 'BV17x411w7KC', raw: 'BV17x411w7KC' })
  const p = parse('https://www.bilibili.com/video/BV17x411w7KC/?p=2&spm_id_from=333')
  assert.equal(p.kind, 'bv')
  assert.equal(p.bvid, 'BV17x411w7KC')
})

test('parse：av 号与纯数字', () => {
  assert.equal(parse('av170001').kind, 'av')
  assert.equal(parse('av170001').aid, '170001')
  assert.equal(parse('https://www.bilibili.com/video/av170001').aid, '170001')
  assert.equal(parse('170001').kind, 'av', '纯数字按 av 认')
})

test('parse：b23 短链', () => {
  const p = parse('https://b23.tv/AbCdEf')
  assert.equal(p.kind, 'short')
  assert.equal(p.shortCode, 'AbCdEf')
  assert.equal(parse('b23.tv/xyz').kind, 'short', '不带协议也认')
})

test('parse：认不出的串', () => {
  assert.equal(parse('随便一句话').kind, null)
  assert.equal(parse('').kind, null)
  assert.equal(parse(null).kind, null)
})

test('resolve：BV 直通', async () => {
  const r = await resolve('https://www.bilibili.com/video/BV17x411w7KC')
  assert.equal(r.ok, true)
  assert.equal(r.bvid, 'BV17x411w7KC')
  assert.equal(r.via, 'direct')
})

test('resolve：av 转 BV', async () => {
  const r = await resolve('av170001')
  assert.equal(r.ok, true)
  assert.equal(r.bvid, 'BV17x411w7KC')
  assert.equal(r.via, 'av')
  assert.equal(r.aid, '170001')
})

test('resolve：认不出不抛异常，只回 note', async () => {
  const r = await resolve('这不是链接')
  assert.equal(r.ok, false)
  assert.match(r.note, /认不出/)
})

test('resolve：av 号非法', async () => {
  const r = await resolve('av0')
  assert.equal(r.ok, false)
  assert.match(r.note, /不合法/)
})

test('resolve：短链跟 302 拿到 BV', async () => {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(url)
    return {
      status: 302,
      headers: { get: (k) => (k.toLowerCase() === 'location' ? 'https://www.bilibili.com/video/BV17x411w7KC' : null) },
      url,
    }
  }
  const r = await resolve('https://b23.tv/AbCdEf', { fetchImpl })
  assert.equal(r.ok, true)
  assert.equal(r.bvid, 'BV17x411w7KC')
  assert.equal(r.via, 'short')
  assert.deepEqual(calls, ['https://b23.tv/AbCdEf'], '只跟一跳')
})

test('resolve：短链中间跳一次再出 BV', async () => {
  let n = 0
  const fetchImpl = async (url) => {
    n++
    const loc = n === 1 ? 'https://m.bilibili.com/video/BV17x411w7KC' : null
    return {
      status: loc ? 302 : 200,
      headers: { get: (k) => (k.toLowerCase() === 'location' ? loc : null) },
      url,
      text: async () => '',
    }
  }
  const r = await resolve('https://b23.tv/x1', { fetchImpl })
  assert.equal(r.ok, true, '第一跳 Location 里已含 BV，应直接返回')
  assert.equal(r.via, 'short')
})

test('resolve：短链成环', async () => {
  const fetchImpl = async (url) => ({
    status: 302,
    headers: { get: () => url }, // 原地打转
    url,
  })
  const r = await resolve('https://b23.tv/loop', { fetchImpl })
  assert.equal(r.ok, false)
  assert.match(r.note, /环/)
})

test('resolve：fetch 抛错降级为 note', async () => {
  const r = await resolve('https://b23.tv/boom', {
    fetchImpl: async () => {
      throw new Error('ECONNRESET')
    },
  })
  assert.equal(r.ok, false)
  assert.match(r.note, /ECONNRESET/)
})

test('resolve：没有 fetch 时不炸', async () => {
  const saved = globalThis.fetch
  try {
    globalThis.fetch = undefined
    const r = await resolve('https://b23.tv/abc', { fetchImpl: null })
    assert.equal(r.ok, false)
    assert.match(r.note, /fetch/)
  } finally {
    globalThis.fetch = saved
  }
})

test('resolve：302 不给 Location 时从响应体兜底', async () => {
  const fetchImpl = async (url) => ({
    status: 200,
    headers: { get: () => null },
    url,
    text: async () => '<link rel="canonical" href="https://www.bilibili.com/video/BV17x411w7KC">',
  })
  const r = await resolve('https://b23.tv/body1', { fetchImpl })
  assert.equal(r.ok, true)
  assert.equal(r.via, 'short-body')
})

test('normalizeBvidSync：能换就换、认不出原样返回', () => {
  assert.equal(normalizeBvidSync('av170001'), 'BV17x411w7KC')
  assert.equal(normalizeBvidSync('BV17x411w7KC'), 'BV17x411w7KC')
  assert.equal(normalizeBvidSync('一串怪东西'), '一串怪东西')
  assert.equal(normalizeBvidSync('https://b23.tv/abc'), 'https://b23.tv/abc', '短链同步换不了，原样给')
})

test('resolve：av 号与整条 av 链接都归一到 BV', async () => {
  const a = await resolve('av170001')
  assert.deepEqual({ ok: a.ok, bvid: a.bvid, aid: a.aid, via: a.via },  // aid 是字符串，别按数字比
    { ok: true, bvid: 'BV17x411w7KC', aid: '170001', via: 'av' })
  const b = await resolve('170001')
  assert.equal(b.bvid, 'BV17x411w7KC', '纯数字当 av 号')
  const c = await resolve('https://www.bilibili.com/video/av170001')
  assert.equal(c.bvid, 'BV17x411w7KC', '整条 av 链接')
  const d = await resolve('https://b23.tv/BV1GJ411x7h7')
  assert.equal(d.ok, true)
  assert.equal(d.bvid, 'BV1GJ411x7h7', 'b23 链接里带 BV 就直接认，不用联网')
})

test('接线：box/registry.mjs 真的在入参第一跳归一 bvid', () => {
  const reg = readFileSync(new URL('../box/registry.mjs', import.meta.url), 'utf8')
  assert.ok(reg.includes("import { resolve as resolveBvid } from '../lib/bvid.mjs'"),
    'registry 必须 import lib/bvid.mjs 的 resolve')
  assert.ok(reg.includes('await resolveBvid(payload.bvid)'),
    'registry 必须在 execute 里真的调它 —— 只 import 不调等于死代码')
})

test('短链跟跳：跳到站外域名就停，不替别人发请求', async () => {
  const fetchImpl = async () => ({
    status: 302,
    url: 'https://b23.tv/evil1',
    headers: { get: (k) => (k.toLowerCase() === 'location' ? 'https://evil.example/payload' : null) },
    text: async () => '',
  })
  const r = await resolve('https://b23.tv/evil1', { fetchImpl })
  assert.equal(r.ok, false, '站外跳转必须拒绝，不能跟过去')
  assert.ok(String(r.note).includes('站外域名'), `note 要说清是站外：${r.note}`)
  assert.equal(r.hopBlocked, 'evil.example')
})

test('短链跟跳：后缀伪造域名（bilibili.com.evil.example）也拦', async () => {
  const fetchImpl = async () => ({
    status: 302,
    url: 'https://b23.tv/evil2',
    headers: { get: (k) => (k.toLowerCase() === 'location' ? 'https://bilibili.com.evil.example/x' : null) },
    text: async () => '',
  })
  const r = await resolve('https://b23.tv/evil2', { fetchImpl })
  assert.equal(r.ok, false, 'endsWith(".bilibili.com") 不能放过 bilibili.com.evil.example')
  assert.equal(r.hopBlocked, 'bilibili.com.evil.example')
})

test('短链跟跳：正常的 bilibili 子域照旧放行', async () => {
  const fetchImpl = async () => ({
    status: 302,
    url: 'https://b23.tv/ok1',
    headers: { get: (k) => (k.toLowerCase() === 'location' ? 'https://m.bilibili.com/video/BV1GJ411x7h7' : null) },
    text: async () => '',
  })
  const r = await resolve('https://b23.tv/ok1', { fetchImpl })
  assert.equal(r.ok, true)
  assert.equal(r.bvid, 'BV1GJ411x7h7')
  assert.equal(r.via, 'short')
})

test('短链跟跳：acg.tv 是 B 站官方短链域，必须放行', async () => {
  // glm 复核挑出来的：白名单原来只有 b23.tv / bili2233.cn / bili22.cn / bili23.cn，
  // 漏了 acg.tv —— 官方分享/合作链接大量用它，漏了等于把真短链当站外拒掉。
  const fetchImpl = async () => ({
    status: 302,
    url: 'https://b23.tv/okacg',
    headers: { get: (k) => (k.toLowerCase() === 'location' ? 'https://acg.tv/abc123' : null) },
    text: async () => '',
  })
  const r = await resolve('https://b23.tv/okacg', { fetchImpl })
  assert.notEqual(r.hopBlocked, 'acg.tv', 'acg.tv 不能被判成站外域名')
})

test('短链跟跳：acg.tv 的子域同样放行，但 acg.tv 的仿冒域不放行', async () => {
  const okSub = async () => ({
    status: 302,
    url: 'https://b23.tv/okacg2',
    headers: { get: (k) => (k.toLowerCase() === 'location' ? 'https://m.acg.tv/abc' : null) },
    text: async () => '',
  })
  const r1 = await resolve('https://b23.tv/okacg2', { fetchImpl: okSub })
  assert.notEqual(r1.hopBlocked, 'm.acg.tv', '子域应放行')

  const fake = async () => ({
    status: 302,
    url: 'https://b23.tv/badacg',
    headers: { get: (k) => (k.toLowerCase() === 'location' ? 'https://evilacg.tv/abc' : null) },
    text: async () => '',
  })
  const r2 = await resolve('https://b23.tv/badacg', { fetchImpl: fake })
  assert.equal(r2.ok, false, 'evilacg.tv 是仿冒域，必须拒')
  assert.equal(r2.hopBlocked, 'evilacg.tv')
})
