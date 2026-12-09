// 设备标识（吸收自 dsh-bili-eyes src/device.js，2026-12-05 P12 刀1）：
// 浏览器访问 B站总会带 buvid3/buvid4/b_nut/_uuid，登录后还有 bili_ticket。
// 扫码登录只拿账号 cookie——缺设备标识的请求像「没有设备的客户端」，写操作容易被风控成「仅自己可见」。
// 这里生成一套固定设备标识持久化（dataDir/device.json，0600，凭据同款纪律），每次请求都带同一套；
// bili_ticket 有效期 3 天，剩不到 1 天就换新。
// 与底模的差异：bili-one 无 client 对象——请求用注入的 fetchFn（node fetch+UA），Cookie 合并在字符串层做。
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { resolveDataDir } from './paths.mjs'

// 2026-12-09 大肥鱼审出（m09760）：常量在模块加载时求值，配置热改 dataDir 后会落旧目录——
// 改成惰性函数，每次读/存都按当前配置取。旧常量名保留一个废弃别名以防外部 import。
export function deviceFile() { return path.join(resolveDataDir(), 'device.json') }
const DEVICE_KEYS = ['buvid3', 'buvid4', 'b_nut', '_uuid', 'bili_ticket', 'bili_ticket_expires']
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

export function loadDevice(file = deviceFile()) {
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'))
    return Object.fromEntries(DEVICE_KEYS.filter((k) => d[k]).map((k) => [k, String(d[k])]))
  } catch { return {} }
}

function saveDevice(d, file = deviceFile()) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(d, null, 1), { mode: 0o600 })
    fs.renameSync(tmp, file)
  } catch { /* 存不下来下次再生成，不影响这次请求（底模同款尽力而为） */ }
}

/** 网页端 _uuid 的格式：大写 UUID + 时间戳后 5 位 + "infoc"（eyes device.js:29 同款） */
export function makeUuid(now = Date.now()) {
  return `${crypto.randomUUID().toUpperCase()}${String(now % 100000).padStart(5, '0')}infoc`
}

/** bili_ticket 签名：HMAC-SHA256(key="XgwSnGZ1p", "ts"+秒级时间戳)（bilibili-API-collect 约定，eyes device.js:34 同款） */
export function ticketSign(ts) {
  return crypto.createHmac('sha256', 'XgwSnGZ1p').update(`ts${ts}`).digest('hex')
}

/** 把设备键追加进 Cookie 字符串（cred.mjs buildCookie 的输出）；已存在的键不覆盖。 */
export function appendDeviceToCookie(cookieStr, device = loadDevice()) {
  const have = new Set(cookieStr.split(';').map((p) => p.trim().split('=')[0]).filter(Boolean))
  const add = ['buvid3', 'buvid4', 'b_nut', '_uuid', 'bili_ticket']
    .filter((k) => device[k] && !have.has(k))
    .map((k) => `${k}=${device[k]}`)
  return add.length ? `${cookieStr}; ${add.join('; ')}` : cookieStr
}

/**
 * 补齐设备标识并持久化：缺 buvid 就去 /x/frontend/finger/spi 要一对，
 * 缺 _uuid/b_nut 就本地生成，登录了且 bili_ticket 剩余 <1 天就换新。
 * 全部尽力而为：任何一步失败只跳过该步，不影响调用方继续。
 * 返回最终 device 对象（可能只落了部分字段）。
 */
export async function ensureDevice({ cred, fetchFn = fetch, file = deviceFile(), now = Date.now(), onLog = () => {} } = {}) {
  const d = loadDevice(file)
  let changed = false

  if (!d.buvid3 || !d.buvid4) {
    try {
      const r = await fetchFn('https://api.bilibili.com/x/frontend/finger/spi', {
        headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' },
      })
      const j = await r.json()
      if (j?.data?.b_3) { d.buvid3 = j.data.b_3; d.buvid4 = j.data.b_4 ?? ''; changed = true }
    } catch { /* 拿不到就先不带 */ }
  }

  if (!d.b_nut) { d.b_nut = String(Math.floor(now / 1000)); changed = true }
  if (!d._uuid) { d._uuid = makeUuid(now); changed = true }

  const csrf = cred?.bili_jct
  if (csrf && (!d.bili_ticket || Number(d.bili_ticket_expires || 0) * 1000 - now < 86400_000)) {
    try {
      const ts = Math.floor(now / 1000)
      const url = `https://api.bilibili.com/bapis/bilibili.api.ticket.v1.Ticket/GenWebTicket?key_id=ec02&hexsign=${ticketSign(ts)}&context%5Bts%5D=${ts}&csrf=${csrf}`
      const r = await fetchFn(url, {
        method: 'POST',
        headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/', Cookie: `bili_jct=${csrf}` },
      })
      const j = await r.json()
      const t = j?.data
      if (t?.ticket) {
        d.bili_ticket = t.ticket
        d.bili_ticket_expires = String(Number(t.created_at || ts) + Number(t.ttl || 259200))
        changed = true
      }
    } catch { /* 拿不到 ticket 也能发，只是更像机器（底模同款） */ }
  }

  if (changed) {
    saveDevice(d, file)
    onLog(`device: 设备标识已更新（${Object.keys(d).join(', ')}）`)
  }
  return d
}
