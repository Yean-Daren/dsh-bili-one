// 视频号归一：av 号 ↔ BV 号互换、b23.tv 短链跟跳、任意串里抽号。
//
// 为什么要有这一层（矩阵 §5.2 P1「b23 短链 / av 号归一」）：
//   模型拿到的是人给的链接，形态五花八门 —— `BV1xx411c7mD`、`av170001`、
//   `https://www.bilibili.com/video/BV1xx411c7mD?p=2`、`https://b23.tv/AbCdEf`。
//   下游每个工具都按自己的正则去抓，抓不到的报「要给 bvid」，用户看到的像是工具坏了。
//   归一放在入参第一跳：一次解析，后面全用 BV 号。
//
// 三个坑，写在这儿免得以后有人「优化」掉：
//   1. b23.tv 短链**必须真跟一次 302** 才拿得到号，正则再好也抽不出来。所以 resolve 是 async，
//      且网络失败要能降级（返回原串 + note），不能把整条调用炸掉。
//   2. av↔BV 不是简单的进制转换：官方算法里 MAX_AID 按位或、再 XOR、再换位（第 3↔9、4↔7 位）。
//      抄错一位，转出来的 BV 号看起来像真的，但请求会 404 —— 比报错更难查。
//   3. BV 号固定 12 位、字母表 58 个字符，`I`/`l`/`O`/`0` 这类形近字符不在表里；
//      校验时表外字符直接判非法，别宽容。

const XOR_CODE = 23442827791579n
const MAX_AID = 1n << 51n
const BASE = 58n
const ALPHABET = 'FcwAPNKTMug3GV5Lj7EJnHpWsx4tb8haYeviqBz6rkCy12mUSDQX9RdoZf'
const BV_LEN = 12

const BV_RE = /BV([0-9A-Za-z]{10})/i
const AV_RE = /\bav(\d{1,19})\b/i

/** av 号（数字或字符串）→ BV 号。非法输入返回 null。 */
export function avToBv(aid) {
  let n
  try {
    n = BigInt(String(aid).trim())
  } catch {
    return null
  }
  if (n <= 0n || n >= MAX_AID) return null
  const bytes = ['B', 'V', '1', '0', '0', '0', '0', '0', '0', '0', '0', '0']
  let idx = BV_LEN - 1
  let tmp = (MAX_AID | n) ^ XOR_CODE
  while (tmp > 0n) {
    bytes[idx] = ALPHABET[Number(tmp % BASE)]
    tmp = tmp / BASE
    idx--
  }
  // 官方换位：第 3 位与第 9 位、第 4 位与第 7 位对调（0 基下标）
  ;[bytes[3], bytes[9]] = [bytes[9], bytes[3]]
  ;[bytes[4], bytes[7]] = [bytes[7], bytes[4]]
  return bytes.join('')
}

/** BV 号 → av 号（数字字符串）。非法输入返回 null。 */
export function bvToAv(bv) {
  const m = /^BV([0-9A-Za-z]{10})$/i.exec(String(bv || '').trim())
  if (!m) return null
  // 捕获组已经是 BV 后面的 10 位（含首位 '1'），别再补一个 —— 补了就变成 13 个字符，
  // 换位下标全部错位，结果是「看起来像 av 号」的 15 位天文数字。
  const bytes = ['B', 'V', ...m[1].split('')]
  ;[bytes[3], bytes[9]] = [bytes[9], bytes[3]]
  ;[bytes[4], bytes[7]] = [bytes[7], bytes[4]]
  let tmp = 0n
  for (let i = 3; i < BV_LEN; i++) {
    const v = ALPHABET.indexOf(bytes[i])
    if (v < 0) return null // 表外字符：不是合法 BV
    tmp = tmp * BASE + BigInt(v)
  }
  // 正向是 (MAX_AID | n) ^ XOR_CODE，反向必须先 XOR 回来再取低 51 位；
  // 顺序反过来（先 & 再 ^）得到的是 15 位天文数字，看着像 av 号但全是错的。
  tmp ^= XOR_CODE
  const aid = tmp & (MAX_AID - 1n)
  return String(aid)
}

/**
 * 从任意串里认号，不联网。
 * 返回 { kind: 'bv'|'av'|'short'|null, bvid?, aid?, shortCode?, raw }
 * —— short 表示「像 b23.tv 短链但还没跟跳」，交给 resolve 处理。
 */
export function parse(input) {
  const raw = String(input ?? '').trim()
  if (!raw) return { kind: null, raw }

  const bv = BV_RE.exec(raw)
  if (bv) return { kind: 'bv', bvid: 'BV' + bv[1], raw }

  // 短链先判：b23.tv/xxxx 里通常不含 BV；但若含了，上面的 BV 分支已经先接走
  const short = /(?:^|\/\/|\.)b23\.tv\/([0-9A-Za-z]+)/i.exec(raw)
  if (short) return { kind: 'short', shortCode: short[1], raw }

  const av = AV_RE.exec(raw)
  if (av) return { kind: 'av', aid: av[1], raw }

  // 纯数字也当 av（用户常直接贴 170001）
  if (/^\d{1,19}$/.test(raw)) return { kind: 'av', aid: raw, raw }

  return { kind: null, raw }
}

/**
 * 归一成 BV 号。短链会真跟一次跳转（最多 3 跳，防环）。
 *
 * @param {string} input
 * @param {{ fetchImpl?: Function, timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: boolean, bvid?: string, aid?: string, via?: string, note?: string, raw: string }>}
 *   ok=false 时不抛异常：调用方拿到 note 自己决定怎么回话（工具层一律回「认不出这个号」而不是崩）。
 */
/**
 * 短链跟跳只允许落在 B 站自己的域名族里。
 * 为什么：b23.tv 的 Location 理论上可以被指到任意地址（短链被滥用/被投毒时），
 * 盲跟就是一次「替别人打内网/打恶意站」的 SSRF + 开放跳转。每跳都校验，不是只校验第一跳。
 */
const SHORT_HOP_HOSTS = [
  'b23.tv', 'bili2233.cn', 'bili22.cn', 'bili23.cn',
  // acg.tv：B 站官方短链域，官方分享/合作链接大量用它。漏了它等于把真短链
  // 当站外拒掉 —— glm 复核时挑出来的（2026-12-13）。
  'acg.tv',
  'bilibili.com', 'bilibili.tv', 'bilivideo.com',
]
function hostOf(u) {
  try { return new URL(u).hostname.toLowerCase() } catch { return '' }
}
function hopAllowed(u) {
  const h = hostOf(u)
  if (!h) return false
  return SHORT_HOP_HOSTS.some((d) => h === d || h.endsWith('.' + d))
}

export async function resolve(input, opts = {}) {
  const p = parse(input)
  if (p.kind === 'bv') return { ok: true, bvid: p.bvid, via: 'direct', raw: p.raw }
  if (p.kind === 'av') {
    const bvid = avToBv(p.aid)
    if (!bvid) return { ok: false, note: `av 号不合法：${p.aid}`, raw: p.raw }
    return { ok: true, bvid, aid: String(p.aid), via: 'av', raw: p.raw }
  }
  if (p.kind !== 'short') return { ok: false, note: '认不出 BV / av / b23 短链', raw: p.raw }

  const fetchImpl = opts.fetchImpl || globalThis.fetch
  if (typeof fetchImpl !== 'function') return { ok: false, note: '环境没有 fetch，短链跟不了', raw: p.raw }

  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 6000
  let url = `https://b23.tv/${p.shortCode}`
  const seen = new Set()
  for (let hop = 0; hop < 3; hop++) {
    if (seen.has(url)) return { ok: false, note: '短链跳转成环', raw: p.raw }
    seen.add(url)
    let res
    try {
      const ac = typeof AbortController === 'function' ? new AbortController() : null
      const timer = ac ? setTimeout(() => ac.abort(), timeoutMs) : null
      try {
        // redirect:'manual' 拿 Location 自己走，比跟随省一次整页下载
        res = await fetchImpl(url, { method: 'GET', redirect: 'manual', signal: ac?.signal })
      } finally {
        if (timer) clearTimeout(timer)
      }
    } catch (e) {
      return { ok: false, note: `短链跟跳失败：${e?.message || e}`, raw: p.raw }
    }

    // 手动模式下 3xx 的 Location 只在 headers 里
    const loc = res?.headers?.get?.('location')
    if (loc) {
      const hit = BV_RE.exec(loc)
      if (hit) return { ok: true, bvid: 'BV' + hit[1], via: 'short', raw: p.raw }
      const next = loc.startsWith('http') ? loc : new URL(loc, url).toString()
      // 每跳都校验：跳到站外就停，不替别人发请求
      if (!hopAllowed(next)) {
        return { ok: false, note: `短链跳到站外域名（不跟）：${hostOf(next) || next}`, raw: p.raw, hopBlocked: hostOf(next) }
      }
      url = next
      continue
    }
    // 有些实现会自己跟完（redirect:'manual' 不生效时），兜底从最终 URL 抽
    const finalUrl = res?.url || ''
    const hit2 = BV_RE.exec(finalUrl)
    if (hit2) return { ok: true, bvid: 'BV' + hit2[1], via: 'short', raw: p.raw }
    // 最后一招：响应体里找（b23 落地页 HTML 含 canonical）
    try {
      const text = typeof res?.text === 'function' ? await res.text() : ''
      const hit3 = BV_RE.exec(String(text || ''))
      if (hit3) return { ok: true, bvid: 'BV' + hit3[1], via: 'short-body', raw: p.raw }
    } catch {
      /* 读体失败就算了，下面统一报 */
    }
    return { ok: false, note: `短链没跟到 BV（HTTP ${res?.status ?? '?'}）`, raw: p.raw }
  }
  return { ok: false, note: '短链跳转超过 3 跳，放弃', raw: p.raw }
}

/** 只做「能认出就换、认不出就原样返回」的轻量版，给不需要联网的落点用。 */
export function normalizeBvidSync(input) {
  const p = parse(input)
  if (p.kind === 'bv') return p.bvid
  if (p.kind === 'av') return avToBv(p.aid) || String(input ?? '').trim()
  return String(input ?? '').trim()
}
