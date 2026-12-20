/**
 * lib/login.mjs —— 扫码登录：纯 JS 走 passport 接口，二维码用本地 lib/qr.mjs 画（零第三方依赖）
 * ============================================================================
 * 为什么自己写而不是用 Python MCP 那个 `bili_login`：
 * 老实现把码存成 PNG 就返回，**字段全是空**（踩过一次）。
 * 实测跑通的路径：
 *   ① GET /x/passport-login/web/qrcode/generate?source=main-fe-header
 *        → data.url（二维码内容）+ data.qrcode_key（轮询钥匙）
 *   ② 手机扫 → GET /x/passport-login/web/qrcode/poll?qrcode_key=…
 *        data.code：86101 未扫 / 86090 已扫待确认 / 0 成功 / 86038 过期
 *   ③ ⭐ **凭证藏在轮询响应的 Set-Cookie 头里**。成功时 `data.url` 里那条
 *        是别的域的游戏票，别去那里找 SESSDATA。
 *   ④ 写成 MCP 认识的四个字段：sessdata / bili_jct / buvid3 / dedeuserid
 *
 * 和老实现的差别：不再 spawn Python 画码 —— 直接用本地 lib/qr.mjs 出 PNG，
 * 于是整条扫码链一个 Python 都不需要。venv 只在真正调 MCP 工具时才需要。
 * ============================================================================
 */
import { existsSync, mkdirSync, writeFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { qrPng, qrPngDataUrl } from './qr.mjs'

import { UA } from './wbi.mjs' // v0.5.0 UA 单点化（audit-bili-one #UA4）：唯一来源 lib/wbi.mjs:29
import { pickLoginCookies as pickCookies } from './cred.mjs' // 换血批次1：Set-Cookie 解析单点化（原本地 want 映射缺 buvid4）
const GEN = 'https://passport.bilibili.com/x/passport-login/web/qrcode/generate?source=main-fe-header'
const POLL = (k) =>
  'https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=' +
  encodeURIComponent(k) +
  '&source=main-fe-header'
const SPI = 'https://api.bilibili.com/x/frontend/finger/spi'

/** code → 状态。B站 这几条码是硬编码在 passport 里的，不会变。 */
const CODE_MAP = {
  86101: 'waiting', // 未扫码
  86090: 'scanned', // 已扫码，等手机上点确认
  0: 'ok',
  86038: 'expired',
}

// 本地 pickCookies 已删（换血批次1）：解析逻辑单点在 lib/cred.mjs pickLoginCookies
// （CRED_COOKIE_MAP 五键含 buvid4，比原四键映射多兜一张指纹）。

/** 缺 buvid3 时补一张"指纹"。非致命：拿不到就当空，接口大多还认。 */
async function ensureBuvid3(jar) {
  if (jar.buvid3) return jar
  try {
    const r = await fetch(SPI, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000) })
    const j = await r.json()
    if (j?.data?.b_3) jar.buvid3 = j.data.b_3
  } catch {
    /* 拿不到就算 */
  }
  return jar
}

/** ① 生成二维码：返回 { key, url } */
export async function loginStart() {
  const r = await fetch(GEN, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) })
  const j = await r.json()
  const data = j?.data
  if (!data?.qrcode_key || !data?.url) {
    throw new Error(`生成二维码失败：${j?.message || j?.code || '返回里没有 qrcode_key'}`)
  }
  return { key: data.qrcode_key, url: data.url }
}

/** ② 轮询一次：{ state: 'waiting'|'scanned'|'ok'|'expired'|'unknown', credential? } */
export async function loginPoll(key) {
  const res = await fetch(POLL(key), {
    headers: { 'User-Agent': UA },
    redirect: 'manual',
    signal: AbortSignal.timeout(15000),
  })
  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
  let body = {}
  try {
    body = await res.json()
  } catch {
    /* poll 有时返回空体，正常 */
  }
  const code = body?.data?.code
  if (code === 0) {
    const jar = await ensureBuvid3(pickCookies(setCookies))
    if (!jar.sessdata) {
      return {
        state: 'unknown',
        code,
        message: '登录成功了，但响应里没有 SESSDATA —— 把这次的结果记下来再排查',
      }
    }
    return { state: 'ok', code, credential: jar }
  }
  return { state: CODE_MAP[code] ?? 'unknown', code, message: body?.message || '' }
}

/** ③ 凭证落盘。这是账号的钥匙，权限压到 0600。 */
export function saveCredential(credFile, credential) {
  mkdirSync(join(credFile, '..'), { recursive: true })
  writeFileSync(
    credFile,
    JSON.stringify(
      {
        sessdata: credential.sessdata ?? '',
        bili_jct: credential.bili_jct ?? '',
        buvid3: credential.buvid3 || '',
        buvid4: credential.buvid4 || '', // 对齐 cred.mjs CRED_REQUIRED：缺 buvid4 会被 readCred 判 incomplete，登录白扫
        dedeuserid: credential.dedeuserid ?? '',
        refresh_token: credential.refresh_token ?? '', // 续期凭证（bili_cookie_refresh）
        dedeuseridMissing: !(credential.dedeuserid ?? ''), // R-04：缺主键标记，宿主端可见
      },
      null,
      2,
    ),
    { encoding: 'utf8', mode: 0o600 },
  )
  try {
    chmodSync(credFile, 0o600)
  } catch {
    /* Windows / 某些文件系统不支持，别把登录搞挂 */
  }
  return credFile
}

/** ④ 画二维码 PNG —— 本地 lib/qr.mjs（零第三方依赖），不再依赖 npm qrcode 或 Python。 */
export async function qrDataUrl(url) {
  return qrPngDataUrl(url, { width: 240, margin: 2, ecl: 'M' })
}

export async function renderQrPng(pngPath, url) {
  mkdirSync(join(pngPath, '..'), { recursive: true })
  writeFileSync(pngPath, qrPng(url, { width: 512, margin: 2, ecl: 'M' }))
  return existsSync(pngPath) ? pngPath : null
}
