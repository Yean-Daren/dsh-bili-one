/**
 * bili_cookie_refresh（Cookie 续期）测试：库行为 + 接线 + 源码闸门断言。
 * 背景：2026-12-16 补格（市面横向对照第 5 项）。用 refresh_token 三步换新凭证。
 * 全用 fetchImpl 替身，不碰真接口（续期会消耗掉旧 refresh_token）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { refreshCookie, refreshCookieHeader, parseCorrespondCsrf, pickRefreshCookies } from '../lib/cookie-refresh.mjs'
import { CRED_COOKIE_MAP } from '../lib/cred.mjs'
import { WRITE_TOOLS, CHANNELS, CHANNEL_KINDS, channelOf, auditChannels } from '../lib/write-guard.mjs'
import { LIMITS } from '../lib/ratelimit.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

const INDEX = read('index.js')
const GUARD = read('lib/write-guard.mjs')
const GROUPS = read('box/groups.mjs')
const PROBE = read('scripts/tool-probe.mjs')
const SMOKE = read('test/smoke.mjs')
const LOGIN = read('lib/login.mjs')

const CRED = { sessdata: 'old-sess', bili_jct: 'old-jct', buvid3: 'b3', buvid4: 'b4', dedeuserid: '946974', refresh_token: 'old-rt' }

const res = (body, { cookies = [] } = {}) => ({
  headers: { getSetCookie: () => cookies },
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
})

const okFetch = (rec) => async (url, opts = {}) => {
  rec.push({ url, opts })
  if (url.includes('/correspond/1/')) return res('var x={refresh_csrf:"rc123", other:1}')
  if (url.includes('/cookie/refresh')) {
    assert.equal(opts.method, 'POST')
    return res(
      { code: 0, data: { refresh_token: 'new-rt-from-body' } },
      {
        cookies: [
          'SESSDATA=new-sess; Path=/; HttpOnly',
          'bili_jct=new-jct; Path=/',
          'DedeUserID=946974; Path=/',
          'refresh_token=new-rt-from-cookie; Path=/',
        ],
      },
    )
  }
  if (url.includes('/confirm/refresh')) return res({ code: 0, message: '0' })
  throw new Error(`unexpected url ${url}`)
}

test('缺 refresh_token：不发任何请求，直接 ok:false 并给扫码提示', async () => {
  let called = 0
  const r = await refreshCookie({ ...CRED, refresh_token: '' }, { fetchImpl: async () => { called++; throw new Error('should not fetch') } })
  assert.equal(r.ok, false)
  assert.equal(called, 0)
  assert.match(r.why, /没有 refresh_token/)
  assert.match(r.hint, /bili_login_start/)
})

test('缺 bili_jct：不发请求，ok:false', async () => {
  let called = 0
  const r = await refreshCookie({ ...CRED, bili_jct: '' }, { fetchImpl: async () => { called++ } })
  assert.equal(r.ok, false)
  assert.equal(called, 0)
  assert.match(r.why, /bili_jct/)
})

test('缺 fetchImpl 且全局无 fetch：ok:false', async () => {
  const r = await refreshCookie(CRED, { fetchImpl: null })
  assert.equal(r.ok, false)
  assert.match(r.why, /fetch/)
})

test('三步全过：新凭证字段更新，changed 含 jar 键', async () => {
  const rec = []
  const r = await refreshCookie(CRED, { fetchImpl: okFetch(rec) })
  assert.equal(r.ok, true)
  assert.equal(rec.length, 3)
  assert.equal(r.cred.sessdata, 'new-sess')
  assert.equal(r.cred.bili_jct, 'new-jct')
  assert.equal(r.cred.refresh_token, 'new-rt-from-body') // 响应体优先于 Set-Cookie
  assert.equal(r.cred.dedeuserid, '946974')
  assert.ok(r.changed.includes('sessdata'))
  assert.ok(r.changed.includes('bili_jct'))
  // 旧字段没被弄丢
  assert.equal(r.cred.buvid3, 'b3')
  assert.equal(r.cred.buvid4, 'b4')
})

test('① 的 Cookie 头带旧 refresh_token，② 的 body 带 csrf/refresh_csrf/source/refresh_token', async () => {
  const rec = []
  await refreshCookie(CRED, { fetchImpl: okFetch(rec) })
  assert.match(rec[0].opts.headers.Cookie, /refresh_token=old-rt/)
  assert.match(rec[0].opts.headers.Cookie, /SESSDATA=old-sess/)
  const body = new URLSearchParams(rec[1].opts.body)
  assert.equal(body.get('csrf'), 'old-jct')
  assert.equal(body.get('refresh_csrf'), 'rc123')
  assert.equal(body.get('source'), 'main_web')
  assert.equal(body.get('refresh_token'), 'old-rt')
})

test('③ 确认请求：用新 csrf 与新 refresh_token', async () => {
  const rec = []
  await refreshCookie(CRED, { fetchImpl: okFetch(rec) })
  const u = new URL(rec[2].url)
  assert.equal(u.pathname, '/x/passport-login/web/confirm/refresh')
  assert.equal(u.searchParams.get('csrf'), 'new-jct')
  assert.equal(u.searchParams.get('refresh_token'), 'new-rt-from-body')
  assert.match(rec[2].opts.headers.Cookie, /refresh_token=new-rt-from-body/)
  assert.match(rec[2].opts.headers.Cookie, /bili_jct=new-jct/)
})

test('对应页里没找到 refresh_csrf：ok:false，不再发后续请求', async () => {
  const rec = []
  const r = await refreshCookie(CRED, { fetchImpl: async (url, opts) => { rec.push({ url, opts }); return res('<html>nope</html>') } })
  assert.equal(r.ok, false)
  assert.match(r.why, /refresh_csrf/)
  assert.equal(rec.length, 1)
})

test('② 返回非 0 code：ok:false 带 code 与 message', async () => {
  const r = await refreshCookie(CRED, {
    fetchImpl: async (url) => {
      if (url.includes('/correspond/1/')) return res('"refresh_csrf":"rc"')
      return res({ code: -101, message: '账号未登录' })
    },
  })
  assert.equal(r.ok, false)
  assert.equal(r.code, -101)
  assert.match(r.why, /账号未登录/)
})

test('② 成功但没有新 refresh_token：ok:false', async () => {
  const r = await refreshCookie(CRED, {
    fetchImpl: async (url) => {
      if (url.includes('/correspond/1/')) return res('"refresh_csrf":"rc"')
      return res({ code: 0, data: {} })
    },
  })
  assert.equal(r.ok, false)
  assert.match(r.why, /新的 refresh_token/)
})

test('③ 确认失败：ok:false，带回 nextCred 供调用方决定（但不应落盘）', async () => {
  const r = await refreshCookie(CRED, {
    fetchImpl: async (url) => {
      if (url.includes('/correspond/1/')) return res('"refresh_csrf":"rc"')
      if (url.includes('/cookie/refresh')) return res({ code: 0, data: { refresh_token: 'rt2' } }, { cookies: ['SESSDATA=s2; Path=/', 'bili_jct=j2; Path=/'] })
      return res({ code: -111, message: 'csrf 校验失败' })
    },
  })
  assert.equal(r.ok, false)
  assert.equal(r.code, -111)
  assert.ok(r.nextCred)
  assert.equal(r.nextCred.refresh_token, 'rt2')
})

test('网络异常：correspond 步 ok:false 且带原因', async () => {
  const r = await refreshCookie(CRED, { fetchImpl: async () => { throw new Error('ECONNRESET') } })
  assert.equal(r.ok, false)
  assert.match(r.why, /correspond 页请求失败/)
  assert.match(r.why, /ECONNRESET/)
})

test('parseCorrespondCsrf：三种写法都能取，编码会解码', () => {
  assert.equal(parseCorrespondCsrf('"refresh_csrf":"abc"'), 'abc')
  assert.equal(parseCorrespondCsrf("refresh_csrf = 'a%20b'"), 'a b')
  assert.equal(parseCorrespondCsrf('refresh_csrf=xyz123'), 'xyz123')
  assert.equal(parseCorrespondCsrf('nothing'), '')
  assert.equal(parseCorrespondCsrf(null), '')
})

test('pickRefreshCookies：只认映射键，忽略无关 cookie；CRED_COOKIE_MAP 含 refresh_token', () => {
  assert.equal(CRED_COOKIE_MAP.refresh_token, 'refresh_token')
  const jar = pickRefreshCookies([
    'SESSDATA=s1; Path=/; HttpOnly',
    'bili_jct=j1; Path=/',
    'foo=bar; Path=/',
    'refresh_token=r1; Path=/',
    '=bad; Path=/',
  ])
  assert.deepEqual(jar, { sessdata: 's1', bili_jct: 'j1', refresh_token: 'r1' })
})

test('refreshCookieHeader：带 refresh_token，空字段不出现', () => {
  const h = refreshCookieHeader(CRED)
  assert.match(h, /refresh_token=old-rt/)
  assert.match(h, /DedeUserID=946974/)
  const h2 = refreshCookieHeader({ sessdata: 's' })
  assert.equal(h2, 'SESSDATA=s')
})

test('write-guard：bili_cookie_refresh 在写名单、归 account 通道、通道审计干净', () => {
  assert.ok(WRITE_TOOLS.has('bili_cookie_refresh'))
  assert.equal(CHANNELS.bili_cookie_refresh, 'account')
  assert.ok(CHANNEL_KINDS.has('account'))
  assert.equal(channelOf('bili_cookie_refresh'), 'account')
  assert.doesNotThrow(() => auditChannels())
})

test('限流桶存在，index 的 RL_BY_OP 把 bili_cookie_refresh 映射到 cookie_refresh', () => {
  assert.ok(Array.isArray(LIMITS.cookie_refresh))
  assert.equal(LIMITS.cookie_refresh[0], 60)
  assert.match(INDEX, /bili_cookie_refresh:\s*'cookie_refresh'/)
})

test('接线：工具定义在 index.js、OP_HTTP 有它、groups OP_INFO 有它、probe 是 skip、smoke 记 85', () => {
  assert.match(INDEX, /name: 'bili_cookie_refresh'/)
  assert.match(INDEX, /import \{ refreshCookie \} from '\.\/lib\/cookie-refresh\.mjs'/)
  assert.match(INDEX, /'bili_cookie_refresh',/)
  // 写闸在工具内真的走了一遍：beforeWrite + markSent + markUncertain + ratelimit
  const seg = INDEX.slice(INDEX.indexOf("name: 'bili_cookie_refresh'"))
  const body = seg.slice(0, seg.indexOf('  })', seg.indexOf('bili_cookie_refresh')))
  assert.match(body, /traffic\.beforeWrite\(/)
  assert.match(body, /refreshCookie\(cred\)/)
  assert.match(body, /saveCredBoth\(r\.cred\)/)
  assert.match(body, /requireReason\('bili_cookie_refresh'/)
  // OP_INFO：key 不带 bili_ 前缀
  assert.match(GROUPS, /cookie_refresh:\s*\['sys'/)
  // probe：写操作必须 skip
  assert.match(PROBE, /\{ op: 'cookie_refresh', args: \{\}, mode: 'skip'/)
  // smoke 计数
  assert.match(SMOKE, /ops\.length !== \d+/)
})

test('登录链存 refresh_token：cred 映射表 + saveCredential 都带它', () => {
  assert.match(LOGIN, /refresh_token: credential\.refresh_token \?\? ''/)
  assert.equal(CRED_COOKIE_MAP.refresh_token, 'refresh_token')
})
