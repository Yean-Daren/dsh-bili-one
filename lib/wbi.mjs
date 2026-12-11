/**
 * lib/wbi.mjs —— 带签名的 GET，外加三层保护：缓存 / 熔断 / 串行节流
 * ============================================================================
 * 从老插件 `tools/lib/bili-api.mjs`（230 行）提炼。这套东西是踩过 412 的产物，
 * 三条都不能省：
 *
 *   ① **WBI 签名**：B站 从 2023 起给大部分 web 接口加了 w_rid。
 *      姿势是固定的 —— 先 GET /x/web-interface/nav 拿 wbi_img 里的两个 URL，
 *      取 basename 去扩展名（两段拼接后正好 64 位），用 64 元素置换表重排，
 *      截前 32 位当 key，再把参数按 key 排序拼 query，末尾 md5(query + key)。
 *      少了这一步，签名的接口一律 -352。
 *   ② **串行 + 最小间隔**：并发打同一个号必被限流。全局一条队列，间隔 300ms。
 *   ③ **熔断**：撞到 -412/-352/-799/-509 就封一阵，指数退避封顶 30 分钟，
 *      封的时候只允许读 7 天内的旧缓存。
 *
 * 缓存只给两个最贵也最稳的接口：视频详情、用户信息（TTL 24h），nav 单独 10 分钟。
 * ============================================================================
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { dirname } from 'node:path'

const MD5_MIXIN = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41,
  13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34,
  44, 52,
]

export const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const BASE = 'https://api.bilibili.com'
const CACHEABLE = new Set([
  '/x/web-interface/view',
  '/x/web-interface/wbi/view',
  '/x/space/acc/info',
  '/x/space/wbi/acc/info',
])
const NAV_TTL_MS = 10 * 60_000
const CACHE_TTL_MS = 24 * 3600_000
const CACHE_MAX = 400
const BAN_CODES = new Set([-412, -352, -799, -509, -10403])
/** 需要签名、要改写成 wbi 版本的路径 */
const SIGNED_PATHS = [
  '/x/web-interface/view',
  '/x/web-interface/view/conclusion', // AI 视频总结（底模 eyes src/bili-api.js:294，要登录+签名）
  '/x/space/acc/info',
  '/x/web-interface/search/type',
  '/x/player/playurl',
  '/x/player/v2',
  '/x/space/wbi/arc/search', // 2026-12-09 大肥鱼刀单 m09896：bili_uservideos 直连投稿列表
]

// ---------------------------------------------------------------------------
// WBI 签名
// ---------------------------------------------------------------------------

/** 从 wbi_img.img_url / sub_url 里各取一段 basename，拼成 64 位原始 key */
function keyOf(u) {
  const base = String(u || '').split('/').pop() || ''
  return base.split('.')[0] || ''
}

/**
 * 生成签名 query。
 * @param {Record<string,any>} params 业务参数（不含 wts/w_rid）
 * @param {{img_url:string,sub_url:string}} images nav 接口返回的 wbi_img
 * @param {number} at 时间戳毫秒
 */
export function signWbi(params, images, at = Date.now()) {
  const raw = keyOf(images?.img_url) + keyOf(images?.sub_url)
  if (raw.length < 64) throw new Error('wbi key 长度不对，nav 返回可能变了')
  const key = MD5_MIXIN.map((i) => raw[i]).join('').slice(0, 32)
  const values = { ...params, wts: Math.floor(at / 1000) }
  const query = Object.keys(values)
    .sort()
    .map(
      (k) =>
        `${encodeURIComponent(k)}=${encodeURIComponent(
          String(values[k] ?? '').replace(/[!'()*]/g, ''),
        )}`,
    )
    .join('&')
  const wRid = createHash('md5').update(query + key).digest('hex')
  return `${query}&w_rid=${wRid}`
}

// ---------------------------------------------------------------------------
// 客户端
// ---------------------------------------------------------------------------

export function createApi({ cacheFile, banFile, log = () => {} } = {}) {
  let cache = readJson(cacheFile, { items: {}, nav: null, navAt: 0 })
  let ban = readJson(banFile, { streak: 0, until: 0, at: 0 })
  let chain = Promise.resolve()
  let lastAt = 0

  function readJson(f, dflt) {
    try {
      if (!existsSync(f)) return dflt
      const v = JSON.parse(readFileSync(f, 'utf8'))
      return v && typeof v === 'object' ? v : dflt
    } catch {
      return dflt
    }
  }

  function writeJson(f, v) {
    try {
      mkdirSync(dirname(f), { recursive: true })
      const tmp = `${f}.tmp`
      writeFileSync(tmp, JSON.stringify(v), 'utf8')
      renameSync(tmp, f)
    } catch {
      /* 缓存写不进去不该影响主流程 */
    }
  }

  /** 全局串行 + 间隔：B站 的号经不起并发 */
  function enqueue(fn) {
    const run = chain.then(async () => {
      const gap = 300 - (Date.now() - lastAt)
      if (gap > 0) await new Promise((r) => setTimeout(r, gap))
      try {
        return await fn()
      } finally {
        lastAt = Date.now()
      }
    })
    // 一条挂了不能卡死后面所有请求
    chain = run.catch(() => {})
    return run
  }

  function banLeft() {
    return Math.max(0, (ban?.until ?? 0) - Date.now())
  }

  function hitBan(signalCode) {
    ban.streak = (ban.streak || 0) + 1
    const mins = Math.min(30, 5 * 2 ** (ban.streak - 1))
    ban.until = Date.now() + mins * 60_000
    ban.at = Date.now()
    writeJson(banFile, ban)
    log(`撞风控（${signalCode}），退避 ${mins} 分钟`)
  }

  /** 取 wbi_img。10 分钟内复用，不然每个请求都多打一次 nav。 */
  async function wbiImages(cred) {
    if (cache.nav && Date.now() - cache.navAt < NAV_TTL_MS) return cache.nav
    const r = await rawGet(`${BASE}/x/web-interface/nav`, {}, cred, false)
    // rawGet 已经把外层 data 拆掉了，nav 的 wbi_img 就挂在返回对象的顶层；
    // 这里两种形状都认，免得哪天 rawGet 改成返回整包又炸一次。
    const img = r?.wbi_img ?? r?.data?.wbi_img
    if (img?.img_url && img?.sub_url) {
      cache.nav = img
      cache.navAt = Date.now()
      writeJson(cacheFile, cache)
      return img
    }
    throw new Error('nav 里拿不到 wbi_img（可能没登录）')
  }

  function cacheKey(path, params, cookie) {
    const clean = Object.keys(params)
      .filter((k) => !['wts', 'w_rid'].includes(k))
      .sort()
      .map((k) => `${k}=${params[k]}`)
      .join('&')
    return createHash('sha256').update(`${path}?${clean}|${cookie || ''}`).digest('hex').slice(0, 24)
  }

  /** 熔断期只吃旧缓存（7 天）；正常期命中 TTL 内的缓存 */
  function readCache(ck, path, allowCache) {
    const hit = cache.items[ck]
    if (banLeft() > 0 && allowCache && hit) {
      const age = Date.now() - (hit.at ?? 0)
      if (age < 7 * 24 * 3600_000) return { hit: true, data: hit.data }
    }
    if (allowCache && CACHEABLE.has(path) && hit) {
      const age = Date.now() - (hit.at ?? 0)
      if (age < CACHE_TTL_MS) return { hit: true, data: hit.data }
    }
    return { hit: false }
  }

  /** 存一块（带 LRU 淘汰） */
  function putCache(ck, data) {
    const keys = Object.keys(cache.items)
    if (keys.length >= CACHE_MAX) {
      keys
        .sort((a, b) => (cache.items[a]?.at ?? 0) - (cache.items[b]?.at ?? 0))
        .slice(0, keys.length - CACHE_MAX + 1)
        .forEach((k) => delete cache.items[k])
    }
    cache.items[ck] = { at: Date.now(), data }
    writeJson(cacheFile, cache)
  }

  async function rawGet(url, params, cred, allowCache = true) {
    const path = new URL(url).pathname
    const ck = cacheKey(path, params, cred?.sessdata)

    // 熔断期只吃旧缓存
    {
      const r = readCache(ck, path, allowCache)
      if (r.hit) return r.data
    }
    if (banLeft() > 0) {
      const left = Math.ceil(banLeft() / 60000)
      throw new Error(`正在退避（还剩约 ${left} 分钟），且没有可用缓存`)
    }
    if (allowCache && CACHEABLE.has(path)) {
      const hit = cache.items[ck]
      if (hit && Date.now() - (hit.at ?? 0) < CACHE_TTL_MS) return hit.data
    }

    return enqueue(async () => {
      const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v ?? '')]))
      const res = await fetch(`${url}?${q}`, {
        headers: headers(cred),
        signal: AbortSignal.timeout(30_000),
      })
      if (res.status === 412 || res.status === 429) {
        hitBan(`HTTP ${res.status}`)
        throw new Error(`B站 限流（HTTP ${res.status}），已退避`)
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const text = await res.text()
      let j
      try {
        j = JSON.parse(text)
      } catch {
        throw new Error(`非 JSON 响应（HTTP ${res.status}），可能被风控或接口改了`)
      }
      if (j?.code !== 0) {
        if (BAN_CODES.has(j.code)) hitBan(j.code)
        const hint = { '-101': 'SESSDATA 失效了', '-352': '风控', '-799': '太频繁', 12015: '要验证码' }[j.code]
        throw new Error(`code=${j.code}${hint ? ` ${hint}` : ''}${j.message ? `（${j.message}）` : ''}`)
      }
      if (allowCache && CACHEABLE.has(path)) putCache(ck, j.data)
      return j.data
    })
  }

  function headers(cred) {
    const ck = []
    if (cred?.sessdata) ck.push(`SESSDATA=${cred.sessdata}`)
    if (cred?.bili_jct) ck.push(`bili_jct=${cred.bili_jct}`)
    if (cred?.buvid3) ck.push(`buvid3=${cred.buvid3}`)
    if (cred?.dedeuserid) ck.push(`DedeUserID=${cred.dedeuserid}`)
    return {
      'user-agent': UA,
      referer: 'https://www.bilibili.com/',
      ...(ck.length ? { cookie: ck.join('; ') } : {}),
    }
  }

  /**
   * 统一 GET。该签名的自动签名，该缓存的自动缓存。
   * @returns {Promise<any>} 接口的 data 部分
   */
  async function get(path, params = {}, cred = null, { signed } = {}) {
    const wantSign = signed ?? SIGNED_PATHS.some((p) => path === p || path.startsWith(p + '/'))
    if (!wantSign) return rawGet(BASE + path, params, cred)

    const images = await wbiImages(cred)
    // 视频详情/用户信息 有独立的 wbi 路径
    const signedPath = path
      .replace(/^\/x\/web-interface\/view$/, '/x/web-interface/wbi/view')
      .replace(/^\/x\/space\/acc\/info$/, '/x/space/wbi/acc/info')
      .replace(/^\/x\/web-interface\/search\/type$/, '/x/web-interface/wbi/search/type')

    // 缓存键用「签名前」的 path + 原始 params（wts/w_rid 已被 cacheKey 过滤）
    const ck = cacheKey(path, params, cred?.sessdata)
    {
      const r = readCache(ck, path, true)
      if (r.hit) return r.data
    }
    if (banLeft() > 0) {
      const left = Math.ceil(banLeft() / 60000)
      throw new Error(`正在退避（还剩约 ${left} 分钟），且没有可用缓存`)
    }

    const q = signWbi(params, images)
    // 带签名的走一次"已完成签名"的 GET，不再套 URLSearchParams
    return enqueue(async () => {
      const res = await fetch(`${BASE}${signedPath}?${q}`, {
        headers: headers(cred),
        signal: AbortSignal.timeout(30_000),
      })
      if (res.status === 412 || res.status === 429) {
        hitBan(`HTTP ${res.status}`)
        throw new Error(`B站 限流（HTTP ${res.status}），已退避`)
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      let j
      try {
        j = await res.json()
      } catch {
        throw new Error(`非 JSON 响应（HTTP ${res.status}），可能被风控或接口改了`)
      }
      if (j?.code !== 0) {
        if (BAN_CODES.has(j.code)) hitBan(j.code)
        throw new Error(`code=${j.code}${j.message ? `（${j.message}）` : ''}`)
      }
      if (CACHEABLE.has(path)) putCache(ck, j.data)
      return j.data
    })
  }

  function status() {
    return {
      coolingFor: Math.ceil(banLeft() / 1000),
      streak: ban?.streak ?? 0,
      cacheItems: Object.keys(cache.items).length,
      navAt: cache.navAt || 0,
    }
  }

  return { get, rawGet, status }
}

// ---------------------------------------------------------------------------
// 高层读取：都带兜底，出错不炸主流程
// ---------------------------------------------------------------------------

export function createReader(api) {
  return {
    /** 视频详情。失败返回 { ok:false, why } */
    async video(bvid, cred) {
      try {
        const d = await api.get('/x/web-interface/view', { bvid }, cred)
        return {
          ok: true,
          data: {
            bvid: d.bvid,
            aid: d.aid,
            title: d.title,
            desc: d.desc,
            duration: d.duration,
            pubdate: d.pubdate,
            owner: { mid: d.owner?.mid, name: d.owner?.name, face: d.owner?.face },
            stat: {
              view: d.stat?.view ?? 0,
              like: d.stat?.like ?? 0,
              coin: d.stat?.coin ?? 0,
              favorite: d.stat?.favorite ?? 0,
              reply: d.stat?.reply ?? 0,
              danmaku: d.stat?.danmaku ?? 0,
            },
            pic: d.pic,
            pages: (d.pages ?? []).map((p) => ({ cid: p.cid, page: p.page, part: p.part })),
          },
        }
      } catch (e) {
        return { ok: false, why: e?.message ?? String(e) }
      }
    },

    /** UP 主投稿列表（wbi 签名）。2026-12-09 大肥鱼刀单 m09896：bili_uservideos 直连，不再只靠 MCP。 */
    async userVideos(mid, { pn = 1, ps = 30, order, keyword } = {}, cred) {
      try {
        // order：pubdate=最新 / click=播放 / stow=收藏；keyword：只找标题里带这个词的。
        // 盲测抓出：直连兜底路以前把这两个丢了 —— MCP 路能筛、直连路不能，同一动作两种结果。
        const q = { mid, pn, ps }
        if (order) q.order = String(order)
        if (keyword) q.keyword = String(keyword)
        const d = await api.get('/x/space/wbi/arc/search', q, cred)
        const lb = d?.list ?? {}
        return {
          ok: true,
          data: {
            mid,
            total: lb.tlist ? undefined : (d?.page?.count ?? 0),
            count: d?.page?.count ?? 0,
            vlist: (lb.vlist ?? []).map((v) => ({
              bvid: v.bvid, title: v.title, description: v.description,
              created: v.created, length: v.length, play: v.play,
              review: v.review ?? 0, mid: v.mid, aid: v.aid,
            })),
          },
        }
      } catch (e) {
        return { ok: false, why: e?.message ?? String(e) }
      }
    },

    /** AI 视频总结（要登录+wbi 签名）。UP 没生成总结时返 { ok:true, data:null }。底模 eyes src/bili-api.js:293-301 */
    async aiSummary(bvid, cid, upMid, cred) {
      try {
        const d = await api.get('/x/web-interface/view/conclusion/get', { bvid, cid, up_mid: upMid }, cred)
        const mr = d?.model_result
        if (!mr?.summary) return { ok: true, data: null }
        return {
          ok: true,
          data: {
            summary: mr.summary,
            outline: (mr.outline ?? []).map((o) => ({
              title: o.title,
              timestamp: o.timestamp,
              part: (o.part ?? []).map((p) => ({ content: p.content, timestamp: p.timestamp })),
            })),
          },
        }
      } catch (e) {
        return { ok: false, why: e?.message ?? String(e) }
      }
    },

    /** 视频评论（直连路，不需要 MCP/venv）。aid 由 video() 的 data.aid 拿。
     *  接口 /x/v2/reply 不强制 wbi 签名；未登录也能读，只是可能少几条。 */
    async comments(aid, cred, { sort = 2, pn = 1, ps = 20 } = {}) {
      try {
        const d = await api.get('/x/v2/reply', { type: 1, oid: aid, sort, pn, ps }, cred)
        const replies = Array.isArray(d?.replies) ? d.replies : []
        return {
          ok: true,
          data: {
            aid,
            count: d?.page?.acount ?? replies.length,
            comments: replies.map((c) => ({
              rpid: c.rpid,
              mid: c.mid,
              name: c.member?.uname ?? '',
              avatar: c.member?.avatar ?? '',
              text: c.content?.message ?? '',
              like: c.like ?? 0,
              replies: c.rcount ?? 0,
              ctime: c.ctime ?? 0,
            })),
          },
        }
      } catch (e) {
        return { ok: false, why: e?.message ?? String(e) }
      }
    },

    /** 弹幕（直连路，不需要 MCP/venv）。comment.bilibili.com/{cid}.xml 是明文 XML，
     *  cid 由 video() 的 data.pages[].cid 拿。num 上限由调用方控。 */
    async danmaku(cid, num = 100) {
      try {
        const res = await fetch(`https://comment.bilibili.com/${cid}.xml`, {
          headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com' },
        })
        if (!res.ok) return { ok: false, why: `HTTP ${res.status}` }
        const xml = await res.text()
        const out = []
        const re = /<d p="([^"]+)">([\s\S]*?)<\/d>/g
        let m
        const unescape = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
        while ((m = re.exec(xml)) && out.length < num) {
          const p = m[1].split(',')
          out.push({
            time: Number(p[0]) || 0,
            mode: Number(p[1]) || 1,
            size: Number(p[2]) || 25,
            color: Number(p[3]) || 16777215,
            user: p[6] ?? '',
            text: unescape(m[2]),
          })
        }
        return { ok: true, data: { cid, count: out.length, danmaku: out } }
      } catch (e) {
        return { ok: false, why: e?.message ?? String(e) }
      }
    },

    /** AI 字幕（直连路，不需要 MCP/venv）。需要登录 cookie —— 未登录时 subtitles 为空数组，
     *  这不是错，只是 B 站不给。cid 由 video() 的 data.pages[].cid 拿。 */
    async subtitle(bvid, cid, cred) {
      try {
        const d = await api.get('/x/player/v2', { bvid, cid }, cred)
        const subs = d?.subtitle?.subtitles ?? []
        if (!subs.length) return { ok: true, data: null, why: '这条视频没有可用字幕（未登录时 B 站一律不给）' }
        const pick = subs.find((s) => String(s.lan ?? '').startsWith('ai-zh')) ?? subs[0]
        const url = pick?.subtitle_url
        if (!url) return { ok: true, data: null, why: '字幕条目没有 subtitle_url' }
        const abs = url.startsWith('//') ? `https:${url}` : url
        const res = await fetch(abs, { headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com' } })
        if (!res.ok) return { ok: false, why: `字幕文件 HTTP ${res.status}` }
        const j = await res.json()
        const body = (j?.body ?? []).map((x) => ({ from: x.from, to: x.to, text: x.content }))
        return {
          ok: true,
          data: { language: pick.lan, languageDoc: pick.lan_doc, segments: body, text: body.map((x) => x.text).join(' ') },
        }
      } catch (e) {
        return { ok: false, why: e?.message ?? String(e) }
      }
    },

    async user(mid, cred) {      try {
        const d = await api.get('/x/space/acc/info', { mid }, cred)
        return { ok: true, data: { mid: d.mid, name: d.name, sign: d.sign, face: d.face, level: d.level } }
      } catch (e) {
        return { ok: false, why: e?.message ?? String(e) }
      }
    },

    /** 自己空间的动态（老接口，不需要签名） */
    async myDynamics(mid, cred, offset = '') {
      try {
        const params = { host_mid: mid, timezone_offset: -480, features: 'itemOpusStyle' }
        if (offset) params.offset = offset
        const d = await api.rawGet('https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/space', params, cred, false)
        return { ok: true, data: d }
      } catch (e) {
        return { ok: false, why: e?.message ?? String(e) }
      }
    },
  }
}
