/**
 * lib/net.mjs —— 网络底座：注入式 jget + 错误翻译（换血批次2）
 * ============================================================================
 * 底模：dsh-bili-watch/lib/bili-api.mjs（netCauseCode/friendlyNetError/
 *   biliCodeReason/jget 四件，逐字搬语义；headersFor/commentsHeaders 不搬——
 *   bili-one 的 Cookie 构建已单点在 lib/cred.mjs buildCookie，评论头无消费方）。
 *
 * 与 watch 版的差异：
 *   ① DEFAULT_HEADERS 的 UA 取自 lib/wbi.mjs（bili-one 的 UA 单点），REF 本地常量。
 *   ② jget 契约照搬：网络层抖动重试一次、412/200+HTML 抛中文风控、
 *      非 2xx 返回伪业务码 {code:-status}、-352 翻人话、非 JSON 返回 {code:-999}。
 *   ③ 本模块不知道 Cookie 从哪来 —— headers 由调用方给全（注入式），
 *      lib/cred.mjs 只提供 buildCookie(cred) 字符串，两不相干。
 *
 * 消费方：lib/bili.mjs getJson（唯一，见该文件 getJson 注释）。
 * ============================================================================
 */
import { UA } from './wbi.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 默认请求头 —— 刻意不空（watch 教训：headers={} 裸奔 = Node 默认 UA = 必 412）。 */
const DEFAULT_HEADERS = { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' }

/** 网络错误原因码：fetch 的 cause 里藏的 errno/code（ENOTFOUND/ECONNRESET…）。 */
export function netCauseCode(e) {
  const c = e?.cause
  return c?.code || c?.errno || (c ? String(c.message || c).slice(0, 80) : '')
}

/** 遍历 cause 链 + AggregateError.errors 收集全部错误对象（照搬 eyes src/net.js chainOf，v0.4.3 审计#8：
 *  旧实现只看一层 cause，Node 的 fetch failed 常套两层才到 errno）。 */
function chainOf(e) {
  const out = []
  const walk = (x) => {
    if (!x || typeof x !== 'object' || out.includes(x)) return
    out.push(x)
    if (x.cause) walk(x.cause)
    if (Array.isArray(x.errors)) for (const y of x.errors) walk(y)
  }
  walk(e)
  return out
}

/** 把 fetch failed / DNS / 拒连 / 重置 / 不可达 / 证书 / 超时翻成带净因分类的中文 Error
 *  （分类表对齐 eyes src/net.js explain + watch friendlyNetError 并集；签名不变，消费方零改动）。 */
export function friendlyNetError(e, url) {
  const chain = chainOf(e)
  const coded = chain.find((x) => typeof x.code === 'string' && x.code) ||
    chain.find((x) => typeof x.errno === 'string' && x.errno)
  const isTimeout = chain.some((x) => x.name === 'TimeoutError' || /ETIMEDOUT|UND_ERR_TIMEOUT|timed out|aborted due to timeout/i.test(String(x.message ?? '')))
  const msg = String((coded && (coded.code || coded.errno)) || e?.message || e)
  let kind = 'network'
  if (/ENOTFOUND|EAI_AGAIN/i.test(msg)) kind = 'dns'
  else if (/ECONNREFUSED/i.test(msg)) kind = 'refused'
  else if (/ECONNRESET|EPIPE/i.test(msg)) kind = 'reset'
  else if (/EHOSTUNREACH|ENETUNREACH|ENETDOWN/i.test(msg)) kind = 'unreach'
  else if (/^(CERT_|UNABLE_TO_|SELF_SIGNED|DEPTH_ZERO|ERR_TLS_|ERR_SSL_)/.test(msg)) kind = 'tls'
  else if (isTimeout) kind = 'timeout'
  const zh =
    kind === 'dns'
      ? '域名解析失败（DNS 不通）：检查网络连接后重试'
      : kind === 'refused'
        ? '连接被拒绝：目标没在监听或防火墙拦了，稍后重试'
        : kind === 'reset'
          ? '连接被重置（多半是网络抖动或被中间设备掐断）：稍后重试'
          : kind === 'unreach'
            ? '网络不可达：这台电脑现在可能没联网，检查网络后重试'
            : kind === 'tls'
              ? 'HTTPS 证书校验失败：多半是杀软的 HTTPS 扫描或代理替换了证书，把本程序加白名单'
              : kind === 'timeout'
                ? '连接超时：网络太慢或被限速，稍后重试'
                : '网络不通（fetch 失败）：检查网络连接后重试'
  const err = new Error(`网络错误：${zh}${url ? `（请求：${String(url).slice(0, 140)}）` : ''}`)
  err.cause = e
  err.netKind = kind
  return err
}

/** B 站业务码翻译：删除/私密/会员/转码四态人话，其余通用格式。 */
export function biliCodeReason(code, message) {
  const c = Number(code)
  const m = String(message || '')
  if (c === -101 || c === -111)
    return `需要登录（${c}）：该接口匿名不可用，请先跑 bili_login 扫码；公开数据（视频信息/搜索/热榜/弹幕）匿名也能取${m ? `（${m}）` : ''}` // 匿名模式指引（底模 dsh-bilibili 环境体检同款姿势）
  if (c === -404) return `视频不存在或已被 UP 删除（-404）：${m || '该视频已下架或 BV 号不对'}`
  if (c === -403) return `视频无访问权限（-403）：可能已设为私密/仅自己可见/仅好友可见${m ? `（${m}）` : ''}`
  if (c === -10403 || /会员|大会员/.test(m)) return `仅大会员可见（-10403）：该视频需要 B 站大会员才能播放${m ? `（${m}）` : ''}`
  if (c === -22007 || /转码|审核|处理中|上传中/.test(m)) return `视频正在转码/审核中，请稍后再试${m ? `（${m}）` : ''}`
  return `B 站返回错误码 ${c}：${m || '无 message'}`
}

/**
 * 发一次 GET，把「B 站各种非正常响应」翻成统一形状（watch jget 原味）。
 *
 * @param {string} url
 * @param {{headers?: object, timeoutMs?: number, onDiag?: (url: string, status: number, body: string) => void}} [opts]
 *   headers：调用方给全（UA/Cookie/Referer），本函数不做任何凭证拼装；
 *            传了就是整体替换（默认参数语义，watch C78 有意为之）。
 *   onDiag：失败现场回调（url/status/body 前 1000 字）；不传就是纯请求。
 * @returns 解析后的 JSON（200 + 合法 JSON，含业务码非 0 的原始体）
 * @throws 网络错误（friendlyNetError 包装）、HTTP 412、200+HTML 风控（均中文）
 */
// 请求节流（照搬 dsh-bili-whale tools/lib/bili-api.mjs:91/:160-161，v0.4.3 审计#7）：
// 全局门闩，保证相邻两次请求间隔 ≥300ms——匿名连发最容易触发 412 风控。
let lastReqAt = 0

export async function jget(url, { headers = DEFAULT_HEADERS, timeoutMs = 30000, onDiag } = {}) {
  // 只对网络层抖动重试一次（5xx 或 fetch 抛错；业务码 -352/-404 不重试）
  let r
  for (let attempt = 0; ; attempt++) {
    const waitMs = lastReqAt + 300 - Date.now()
    if (waitMs > 0) await sleep(waitMs)
    lastReqAt = Date.now()
    try {
      r = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) })
      if (!(r.status >= 500) || attempt >= 1) break
    } catch (e) {
      if (attempt >= 1) throw friendlyNetError(e, url)
    }
    await sleep(300 + Math.floor(Math.random() * 400))
  }
  const t = await r.text()
  if (onDiag) onDiag(url, r.status, t)
  // 412 是风控（匿名频繁拉接口被拦）：抛中文，让上层能拿到可读原因
  if (r.status === 412)
    throw new Error(`触发风控（HTTP 412）：B 站拦了当前请求，请稍后重试或登录后再跑。响应前 200 字：${t.slice(0, 200)}`)
  if (!r.ok) return { code: -r.status, message: `HTTP ${r.status}` }
  // 200 也可能是风控页（HTML 验证页 /「请求过于频繁」页），与 412 同一条处置路径
  const ctype = String(r.headers.get('content-type') || '').toLowerCase()
  if (ctype.includes('text/html')) {
    throw new Error(`触发风控（HTTP ${r.status} 返回 HTML 页面，不是接口 JSON）：B 站拦了当前请求，请稍后重试或登录后再跑。响应前 200 字：${t.slice(0, 200)}`)
  }
  try {
    const j = JSON.parse(t)
    // -352 是 B 站风控码：翻成人话，其余业务码原样交给调用方按 code!==0 降级
    if (j && j.code === -352) {
      j.message = `触发风控（code=-352）${j.message ? '：' + j.message : ''}，请稍后重试或登录后再跑`
    }
    return j
  } catch {
    // 200、不是 HTML、也不是 JSON：伪业务码带上 content-type 与开头，方便定位
    return { code: -999, message: `响应不是 JSON（content-type=${ctype || '无'}），前 120 字：${t.slice(0, 120)}` }
  }
}
