/**
 * lib/bili.mjs —— 一个门面，管住下面三种能力
 * ============================================================================
 *   ① 只读直连：搜视频 / 看视频详情 / 看自己的动态        （原生 fetch，不需 venv）
 *   ② MCP 工具：评论、字幕、三连、发私信、发动态          （要 Python venv）
 *   ③ 画像记忆：由 memory.mjs 负责                        （纯 JS）
 *
 * 为什么要分两层：①② 里 ① 不该被 Python 环境绑架 —— 没装 venv 的时候
 * 「搜一下 DV14 那个视频」还得能用。调用顺序（R-22b 直连优先迁移之后的真实
 * 顺序，此前的「绝不走 MCP」表述已过时）：direct 先行 → direct 失败才回
 * MCP fallback；写操作（评论/私信/动态）始终走 MCP+写回授权闸。
 * ============================================================================
 */
import { McpClient, MCP_TOOL_ALLOWLIST } from './mcp.mjs'

import { UA } from './wbi.mjs' // v0.5.0 UA 单点化（audit-bili-one #UA4）：唯一来源 lib/wbi.mjs:29
import { buildCookie, readCred } from './cred.mjs' // 换血批次1：凭据单点 lib/cred.mjs（底模 dsh-bili-watch/lib/cred.mjs）
import { jget, biliCodeReason } from './net.mjs' // 换血批次2：网络底座（底模 dsh-bili-watch/lib/bili-api.mjs jget+错误翻译）
import { rankCdnUrls, deadlineFromUrl } from './link-cache.mjs' // 直链缓存+CDN 优选（矩阵 :327）

export { buildCookie } // 门面 API 保持：旧调用方 `import { buildCookie } from './bili.mjs'` 不断

export async function getJson(url, cred, timeoutMs = 12000, opts = {}) {
  // 换血批次2：本体换 lib/net.mjs jget（底模 dsh-bili-watch/lib/bili-api.mjs），签名保持。
  // 新能力：网络层抖动重试一次（5xx/ECONNRESET）；412 与 200+HTML 中文风控；
  //         -352 风控、-404/-403/-10403/-22007 业务码人话（biliCodeReason）。
  // 门面契约保持：{ok:true,data} | {ok:false,why,raw?}，不向调用方抛错。
  const headers = {
    'User-Agent': UA,
    ...(cred ? { Cookie: buildCookie(cred) } : {}),
    Referer: 'https://www.bilibili.com/',
  }
  try {
    const j = await jget(url, { headers, timeoutMs })
    // raw 模式：字幕正文（aisubtitle.hdslb.com）是裸对象、**没有 code 字段**——
    // `j.code !== 0` 会把 undefined 判成失败，bili_subtitle 因此恒报「B 站返回错误码 NaN」（2026-12-12 实测 BV1EPnG6DEJC 修正）。
    if (opts.raw && j && j.code === undefined) return { ok: true, data: j }
    if (j?.code !== 0) return { ok: false, why: biliCodeReason(j?.code, j?.message), raw: j }
    return { ok: true, data: j.data }
  } catch (e) {
    // jget 抛的已是中文（网络/风控）；兜一层防未知异常裸奔
    return { ok: false, why: e?.message ?? String(e) }
  }
}

// ---------------------------------------------------------------------------
// ① 只读直连
// ---------------------------------------------------------------------------

/**
 * 互动占比：赞/币/藏 ÷ 播放 ×100（两位小数）。底模 dsh-bili-jar/lib/pool.mjs:1190。
 * jar 用它做「赞币藏占比挑片」：币与藏是强意愿信号（真金白银/主动动作），赞是弱信号。
 * @param {object} [stat] videoInfo 返回的 stat（like/coin/favorite/view）
 * @returns {{like:number,coin:number,fav:number}} 百分比；无播放量时全 0
 */
export function engagementPct(stat) {
  const s = stat || {}
  const play = Number(s.view) || 0
  const pct = (n) => (play > 0 ? Number(((Number(n) || 0) / play * 100).toFixed(2)) : 0)
  return { like: pct(s.like), coin: pct(s.coin), fav: pct(s.favorite) }
}

/**
 * 挑片权重分：coin×2 + fav×2 + like×1（底模 dsh-bili-jar/index.js:1171 同款）。
 * 配合 engagementPct 用：分数高 = 观众看完还愿意付出，适合优先三连/推荐。
 * @param {{like:number,coin:number,fav:number}} pct engagementPct 的返回
 * @returns {number}
 */
export function engagementScore(pct) {
  const p = pct || {}
  return (p.coin || 0) * 2 + (p.fav || 0) * 2 + (p.like || 0)
}

/**
 * 看一个视频：bv 号 → 标题/简介/UP/播放/时长/分P。
 * @returns {{ok:true,data:object}|{ok:false,why:string}}
 */
export function videoInfo(bvid, cred) {
  return getJson(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`, cred)
}

/** 看一个人：mid → 昵称/签名/粉丝/关注 */
export function userInfo(mid, cred) {
  return getJson(`https://api.bilibili.com/x/space/acc/info?mid=${encodeURIComponent(mid)}`, cred)
}

/** 自己空间动态（不需要 wbi 的那条老接口，够用） */
export function myDynamics(hostMid, cred, offset = '') {
  const q = new URLSearchParams({ host_mid: String(hostMid), timezone_offset: '-480', features: 'itemOpusStyle' })
  if (offset) q.set('offset', offset)
  // api.polymer.bilibili.com 本机已 NXDOMAIN（2026-12-14 实测），web-dynamic 同路径挂在 api.bilibili.com 上（带 cookie 实测 code 0）。
  return getJson(`https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/space?${q}`, cred)
}

/** 动态流瘦身：原始 12 条 ≈ 62KB，压成模型吃得下的形状（字段名照 B 站原样，不造词）。 */
export function slimDynamics(data) {
  const items = (data?.items ?? []).map((it) => {
    const md = it?.modules ?? {}
    const ma = md.module_author ?? {}
    const mo = md.module_dynamic ?? {}
    const major = mo.major ?? {}
    const out = {
      id: String(it?.id_str ?? it?.id ?? ''),
      type: String(it?.type ?? ''),
      author: { mid: String(ma.mid ?? ''), name: String(ma.name ?? '') },
      pub_ts: Number(ma.pub_ts ?? 0),
      pub_time: String(ma.pub_time ?? ''),
    }
    const opus = major.opus ?? null
    const text = (String(mo.desc?.text ?? '') || String(opus?.summary?.text ?? '')).trim()
    if (text) out.text = text
    if (major.type) out.major = String(major.type)
    if (opus) {
      const ot = String(opus.title ?? '').trim()
      if (ot) out.title = ot
      const opics = (opus.pics ?? []).map((x) => x?.url).filter(Boolean)
      if (opics.length) out.pics = opics
    }
    const ar = major.archive
    if (ar) {
      out.archive = {
        bvid: String(ar.bvid ?? ''), aid: String(ar.aid ?? ''),
        title: String(ar.title ?? ''), desc: String(ar.desc ?? ''),
        duration: String(ar.duration_text ?? ''),
      }
    }
    const pics = (major.draw?.items ?? []).map((x) => x?.src).filter(Boolean)
    if (pics.length) out.pics = pics
    const st = md.module_stat ?? {}
    out.stat = {
      like: Number(st.like?.count ?? 0),
      comment: Number(st.comment?.count ?? 0),
      forward: Number(st.forward?.count ?? 0),
    }
    return out
  })
  return { items, has_more: Boolean(data?.has_more), offset: String(data?.offset ?? ''), total: Number(data?.total ?? items.length) }
}

/** 专栏单篇：cv 号 → 标题/作者/统计/正文（content 为纯文本，实测 2362 字）。 */
export function articleDirect(id, cred) {
  const cv = String(id ?? '').replace(/^cv/i, '').trim()
  return getJson(`https://api.bilibili.com/x/article/view?id=${encodeURIComponent(cv)}`, cred)
}

/** 专栏列表：某个 UP 发过的文章（不需要 wbi）。 */
export function articleListDirect(mid, cred, pn = 1, ps = 10) {
  const q = new URLSearchParams({ mid: String(mid), pn: String(pn), ps: String(ps) })
  return getJson(`https://api.bilibili.com/x/space/article?${q}`, cred)
}

/** 专栏瘦身：把 view 返回的大对象压成模型吃得下的形状（正文 content 原样保留）。 */
export function slimArticle(data) {
  return {
    id: Number(data?.id ?? 0),
    title: String(data?.title ?? ''),
    summary: String(data?.summary ?? ''),
    author: { mid: String(data?.author?.mid ?? ''), name: String(data?.author?.name ?? '') },
    stats: {
      view: Number(data?.stats?.view ?? 0),
      like: Number(data?.stats?.like ?? 0),
      reply: Number(data?.stats?.reply ?? 0),
      favorite: Number(data?.stats?.favorite ?? 0),
      coin: Number(data?.stats?.coin ?? 0),
      share: Number(data?.stats?.share ?? 0),
      dislike: Number(data?.stats?.dislike ?? 0),
      dynamic: Number(data?.stats?.dynamic ?? 0),
    },
    publish_time: Number(data?.publish_time ?? 0),
    content: String(data?.content ?? ''),
  }
}

/** 专栏列表条目瘦身。 */
export function slimArticleList(data) {
  const items = (data?.articles ?? []).map((a) => ({
    id: Number(a?.id ?? 0),
    title: String(a?.title ?? ''),
    summary: String(a?.summary ?? ''),
    author: { mid: String(a?.author?.mid ?? ''), name: String(a?.author?.name ?? '') },
    publish_time: Number(a?.publish_time ?? 0),
    stats: { view: Number(a?.stats?.view ?? 0), like: Number(a?.stats?.like ?? 0), reply: Number(a?.stats?.reply ?? 0) },
  }))
  return { articles: items, count: Number(data?.count ?? items.length), pn: Number(data?.pn ?? 1), ps: Number(data?.ps ?? items.length) }
}

/**
 * 搜索视频。这条要走 web-interface/wbi 签名才稳，所以优先借 MCP 的
 * bili_search；MCP 不可用时退回这条「不签名」的旧接口（命中率差、但没有硬依赖）。
 */
// 2026-12-10 大肥鱼拍板（m09929）：调用方传入 api（index.js 的 createApi 实例）时走签名 GET
// （SIGNED_PATHS 含 search/type），via:'signed'；签名层抛错再落裸 getJson 兜底——多路不丢。
export async function searchVideos(keyword, { cred, num = 10, order = 'totalrank', type = 'video', mcp, api } = {}) {
  if (mcp) {
    const r = await mcp.call('bili_search', { keyword, num, order, type })
    if (r?.ok !== false && (r?.data || r?.items || Array.isArray(r))) return { ok: true, via: 'mcp', data: r }
  }
  if (api?.get) {
    try {
      const d = await api.get('/x/web-interface/search/type', { search_type: type, keyword, page: '1', order: String(order || 'totalrank') }, cred)
      const hits = Array.isArray(d?.result) ? d.result : []
      if (hits.length) return { ok: true, via: 'signed', data: d }
      // 签名路也吃到空 result（间歇风控）：sleep 800-2000ms 重试一次
      await new Promise((res) => setTimeout(res, 800 + Math.random() * 1200))
      const d2 = await api.get('/x/web-interface/search/type', { search_type: type, keyword, page: '1', order: String(order || 'totalrank') }, cred)
      if (Array.isArray(d2?.result) && d2.result.length) return { ok: true, via: 'signed', data: d2, retried: true }
      return { ok: false, via: 'signed', why: `搜「${keyword}」返回空（风控）`, retried: true }
    } catch {
      /* 签名层失败（熔断/nav 失败等）落裸 getJson 兜底 */
    }
  }
  const q = new URLSearchParams({ keyword, search_type: type, page: '1', order: String(order || 'totalrank') })
  const r = await getJson(`https://api.bilibili.com/x/web-interface/search/type?${q}`, cred)
  if (!r.ok) return { ...r, via: 'direct' }
  // 2026-12-09 大肥鱼刀单 m09896：无 Cookie 时 B 站间歇风控（200+空 result，实测三次两空一满）。
  // 只重试一次 + 800-2000ms 抖动；还空就如实返回 retried:true，不无限重试把风控坐实。
  const hits0 = Array.isArray(r.data?.result) ? r.data.result : []
  if (!hits0.length) {
    await new Promise((res) => setTimeout(res, 800 + Math.random() * 1200))
    const r2 = await getJson(`https://api.bilibili.com/x/web-interface/search/type?${q}`, cred)
    if (r2.ok && Array.isArray(r2.data?.result) && r2.data.result.length) {
      return { ok: true, via: 'direct', data: r2.data, retried: true }
    }
    return { ok: false, via: 'direct', why: `搜「${keyword}」返回空（风控）`, retried: true }
  }
  return { ok: true, via: 'direct', data: r.data }
}

// ---------------------------------------------------------------------------
// ② MCP 门面
// ---------------------------------------------------------------------------

export const ALLOWED_TOOLS = [...MCP_TOOL_ALLOWLIST]

/**
 * 评论直连（多路 fallback 的真本体）。MCP 的 bili_comments 挂掉时走这条。
 * /x/v2/reply 要 aid 不是 bvid，所以 bvid 先 view 解析一次（纯数字则当 aid 用）。
 */
export async function commentsDirect(bvid, cred, { ps = 20, pn = 1, sort = 2 } = {}) {
  const id = String(bvid || '').trim()
  if (!id) return { ok: false, why: '缺 bvid' }
  // psWant 是「想要多少条」，上限 100（reply/main 每页 20，最多翻 5 页）。
  // 老 /x/v2/reply 有 20 条硬限（超了回 -400 ps out of bounds），那条路单独夹。
  const psWant = Math.min(100, Math.max(1, parseInt(ps, 10) || 20))
  let aid = 0
  if (/^\d+$/.test(id)) aid = Number(id)
  else {
    const vi = await videoInfo(id, cred)
    if (!vi.ok || !vi.data?.aid) return { ok: false, why: `拿不到 aid：${vi.why || 'view 无 aid'}` }
    aid = vi.data.aid
  }
  // 2026-12-12 实测（m05740）：老接口 /x/v2/reply 现在只回 3 条（B 站降级），
  // 新版 /x/v2/reply/main（mode=3 热门）同一视频回 20 条。主路走 main，老接口只当回退。
  // main 的分页是 cursor（next），不是 pn —— 只有 pn=1 走它，翻页仍交给老接口。
  // main 的 cursor 分页：一页 20 条，next 串起来能把 ps 撑到 100（上限 5 页）。
  // 20 条热门评论主题各说各的，凑不出分歧轴 —— 要真出轴必须多拿几页。
  if (pn <= 1) {
    // 实测（m05777）：next 是**页码**不是偏移——next=0,2,3,4,5 各给 18~20 条、rpid 不重复。
    // 所以翻页直接按页码递增，别信 cursor.next（那里是「第2页」的页码 2，读它会死循环）。
    // sort=1（或 'new'）走 mode=2 按时间（投稿轮询守卫要「最新」那 20 条）；默认 mode=3 热门。
    const mainMode = (sort === 1 || sort === 'new') ? '2' : '3'
    const pages = Math.min(5, Math.max(1, Math.ceil(psWant / 20)))
    const all = []
    let total = 0
    for (let i = 0; i < pages; i++) {
      const q = new URLSearchParams({ oid: String(aid), type: '1', mode: mainMode, ps: '20', next: i === 0 ? '0' : String(i + 1) })
      const m = await getJson(`https://api.bilibili.com/x/v2/reply/main?${q}`, cred)
      if (!m.ok) break
      const got = m.data?.replies || []
      total = m.data?.cursor?.all_count ?? m.data?.page?.count ?? total
      all.push(...got)
      if (!got.length || m.data?.cursor?.is_end || all.length >= psWant) break
      await new Promise(r => setTimeout(r, 220))
    }
    if (all.length) return { ok: true, via: 'direct', data: { bvid: id, aid, count: total || all.length, comments: all.slice(0, psWant) } }
  }
  const q = new URLSearchParams({ oid: String(aid), type: '1', ps: String(Math.min(20, psWant)), pn: String(pn), sort: String(sort) })
  const r = await getJson(`https://api.bilibili.com/x/v2/reply?${q}`, cred)
  if (!r.ok) return r
  const d = r.data || {}
  return { ok: true, via: 'direct', data: { bvid: id, aid, count: d.page?.count ?? 0, comments: d.replies || [] } }
}

/**
 * 评论状态查询（发言可见性核查，矩阵 :352；参考 dsh-bili-eyes bili-api.js commentState）：
 * 用本账号自己的视角查 /x/v2/reply/detail：0 = 正常公开；17 = 仅自己可见（风控 / 审核中）。
 * 楼中楼要给 root（它所在的那一楼）——主评论 root 缺省即 rpid 本身，只查一页。
 * 返回 {ok:true, state:number|null, rpid, aid}；查不到 state=null（可能被删）。
 */
export async function commentState(bvid, rpid, { root = 0, type = 1, cred, get = getJson } = {}) {
  const id = String(bvid ?? '').trim()
  const want = String(rpid ?? '').trim()
  if (!id || !want) return { ok: false, why: '缺视频 id 或 rpid' }
  let aid = 0
  if (/^\d+$/.test(id)) aid = Number(id)
  else {
    const vi = await videoInfo(id, cred)
    if (!vi?.ok || !vi?.data?.aid) return { ok: false, why: `拿不到 aid：${vi?.why || 'view 无 aid'}` }
    aid = Number(vi.data.aid)
  }
  const isRoot = !root || String(root) === '0' || String(root) === want
  const pages = isRoot ? 1 : 3
  for (let pn = 1; pn <= pages; pn += 1) {
    const q = new URLSearchParams({ type: String(type), oid: String(aid), root: isRoot ? want : String(root), ps: '20', pn: String(pn) })
    const r = await get(`https://api.bilibili.com/x/v2/reply/detail?${q}`, cred)
    if (!r.ok) return { ok: false, why: r.why, raw: r.raw }
    const d = r.data || {}
    if (isRoot) {
      if (d.root) return { ok: true, state: Number(d.root.state), rpid: want, aid }
      return { ok: true, state: null, rpid: want, aid }
    }
    const hit = [...(d.root?.replies ?? []), ...(d.replies ?? [])].find((x) => String(x?.rpid) === want)
    if (hit) return { ok: true, state: Number(hit.state), rpid: want, aid }
    if (!(d.replies ?? []).length) break
  }
  return { ok: true, state: null, rpid: want, aid }
}

/**
 * 音频流直连（G11 电台缺口，大肥鱼刀单 2026-12-10）：bili_audio(bvid, quality) 的真本体。
 * 取流走 playurl fnval=16 dash 分支（playurl 是 wbi 端点，显式 signed:true——history.mjs:11 同款纪律）。
 * 音质映射对齐 vendor bilibili-api Qualities 真值：30216=64K / 30232=132K / 30280=192K。
 * （刀单原稿 132k→30280 / 192k→30232 与 vendor 枚举相反；128k 不是 B 站音质档，默认落 132k——回执已声明）
 * 只读 op：返回 url 交给调用方播放，bili-one 不碰媒体元素、不进 GUARD_OPS。
 */
export const AUDIO_QUALITY_IDS = { '64k': 30216, '132k': 30232, '192k': 30280 }

export async function audioDirect(bvid, quality = '132k', { cred, api, linkCache } = {}) {
  const id = String(bvid || '').trim()
  const qid = AUDIO_QUALITY_IDS[quality] ?? AUDIO_QUALITY_IDS['132k']
  const cacheKey = `${id}|${qid}`
  // 直链缓存（TTL 30 分钟 + deadline 约束）：命中就不打 playurl（省 wbi 签名与风控额度）
  if (linkCache) {
    const hit = linkCache.get(cacheKey)
    if (hit?.url) return { ok: true, via: 'direct', cached: true, data: { ...hit.data, urls: hit.urls || [hit.url] } }
  }
  const vi = await videoInfo(id, cred)
  if (!vi.ok) return vi
  const aid = Number(vi.data?.aid || 0)
  const cid = Number(vi.data?.cid || vi.data?.pages?.[0]?.cid || 0)
  if (!aid || !cid) return { ok: false, why: '拿不到 aid/cid' }
  const path = `x/player/playurl?bvid=${encodeURIComponent(id)}&aid=${aid}&cid=${cid}&fnval=16&fnver=0`
  // playurl 是 wbi 端点：优先走签名 GET（api.get，SIGNED_PATHS 显式加 player/playurl 或 fallback 无签名），
  // 签名层抛错落裸 getJson 兜底——searchVideos :93 同款多路纪律。
  let r = null
  if (api?.get) {
    try { r = await api.get(path, { signed: true }); } catch {}
    if (!r?.ok) { try { r = await api.get(path); } catch {} }
  }
  if (!r?.ok) r = await getJson(`https://api.bilibili.com/${path}`, cred)
  if (!r.ok) return r
  const body = r.data
  // playurl 匿名/带凭证实测（2026-12-10 BV1PUWX69EDC）：返回体扁平 {from,result,dash:{video,audio}}，无 {code,data} 外壳——
  // dash 直接读 body.dash（body.data?.dash 兜底双形状）；code 仅在存在且非 0 时报错。
  if (body?.code !== undefined && Number(body.code) !== 0) return { ok: false, why: `playurl code=${body.code} ${body.message || ''}` }
  const dash = body?.dash || body?.data?.dash
  const arr = Array.isArray(dash?.audio) ? dash.audio : (Array.isArray(body?.audio) ? body.audio : (Array.isArray(body?.data?.audio) ? body.data.audio : []))
  const pick = arr.find((a) => Number(a.id) === qid) || arr.sort((a, b) => Number(b.id) - Number(a.id))[0]
  if (!pick?.baseUrl) return { ok: false, why: 'dash 无音频轨' }
  // dash 模式单轨不带 size/duration 字段（实测 BV1PUWX69EDC）——用 bandwidth×时长 / dash.duration 兜底
  const dashDuration = Number(dash?.duration || 0)
  const size = Number(pick.size || 0) || Math.round(((Number(pick.bandwidth || 0)) * dashDuration) / 8)
  const duration = Number(pick.duration || 0) || dashDuration
  // CDN 优选：baseUrl + backupUrl 去重，非 mcdn 在前、mcdn 垫底兜底（矩阵 :327）
  const urls = rankCdnUrls(pick.baseUrl, pick.backupUrl)
  const url = urls[0] || pick.baseUrl
  const dlMs = deadlineFromUrl(url)
  const expireAt = dlMs ? new Date(dlMs).toISOString() : null
  const data = { bvid: id, quality: String(pick.id), url, urls, mime: pick.mimeType || 'audio/mp4', size, duration, title: vi.data?.title || '', author: vi.data?.owner?.name || '', expireAt }
  if (linkCache) linkCache.put(cacheKey, { url, urls, data, expireAtMs: dlMs })
  return { ok: true, via: 'direct', data }
}

/**
 * 字幕直连（多路 fallback 的真本体）。MCP 的 bili_subtitle 挂掉时走这条。
 * /x/player/wbi/v2 给 tracks，再下 subtitle_url 的 JSON。
 */
export async function subtitleDirect(bvid, cid, cred) {
  const id = String(bvid || '').trim()
  if (!id) return { ok: false, why: '缺 bvid' }
  let c = Number(cid) || 0
  if (!c) {
    const vi = await videoInfo(id, cred)
    if (vi.ok) c = Number(vi.data?.cid || vi.data?.pages?.[0]?.cid || 0)
  }
  if (!c) return { ok: false, why: '拿不到 cid' }
  const r = await getJson(`https://api.bilibili.com/x/player/wbi/v2?bvid=${encodeURIComponent(id)}&cid=${c}`, cred)
  if (!r.ok) return r
  const subs = r.data?.subtitle?.subtitles || []
  if (!subs.length) return { ok: true, via: 'direct', data: { bvid: id, cid: c, language: '', text: '', segments: [] } }
  const pick = subs.find((s) => /zh/i.test(String(s.lan || ''))) || subs[0]
  const u = pick?.subtitle_url
  if (!u) return { ok: false, why: '字幕轨没有 url' }
  const full = u.startsWith('//') ? 'https:' + u : u
  // 字幕正文裸拉（raw=true）：响应体形如 {type:"AIsubtitle",lang,version,body:[{from,to,sid,content}]}，
  // 没有 {code,data} 外壳；body 既可能在顶层也可能在 data 里，双形状兜底。
  const jr = await getJson(full, cred, 12000, { raw: true })
  if (!jr.ok) return jr
  const segs = jr.data?.body ?? jr.data?.data?.body ?? []
  const text = segs.map((x) => String(x.content || '')).join(String.fromCharCode(10))
  return { ok: true, via: 'direct', data: { bvid: id, cid: c, language: pick.lan, text, segments: segs } }
}

// 注意：这里**不能**是 async。applyInner 是同步函数，`const bili = createBili(...)` 拿到的是
// Promise 而不是门面对象 —— 结果 bili.videoInfo 是 undefined，调用静默抛错被 catch 吞掉。
// 2026-12-08 3100 实测：bili_subtitle 的 v.dur 恒空、bili_ocr 的自动选帧永不触发，根因都是这一行。
// 内部没有任何 await（mcpReady 是返回对象上的成员，不是这里执行的），去掉 async 即可。
export function createBili({ pythonPath, homeDir, credFile }) {
  const mcp = new McpClient({ pythonPath, homeDir })

  /** MCP 是否就绪（venv + mcp_server.py 都在） */
  async function mcpReady() {
    try {
      await mcp.ensure()
      return true
    } catch {
      return false
    }
  }

  function loadCred() {
    // 换血批次1：改走 readCred 结构化校验（原裸 JSON.parse 把坏凭证与未登录混为一谈）。
    // 门面签名保持「null 或对象」；坏凭证/残缺时打一行 warn 区分，不静默。
    const r = readCred(credFile)
    if (r.ok) return r.value
    if (r.why === 'enoent') return null // 未登录：正常态，安静
    console.error(`[bili-one] 凭证读取失败（${r.why}${r.missing ? '，缺 ' + r.missing.join('/') : ''}）：${r.message || ''}——按匿名请求继续`)
    return null
  }

  return {
    // 只读
    videoInfo: (bvid) => videoInfo(bvid, loadCred()),
    userInfo: (mid) => userInfo(mid, loadCred()),
    myDynamics: (mid, offset) => myDynamics(mid, loadCred(), offset),
    article: (id) => articleDirect(id, loadCred()),
    articleList: (mid, pn, ps) => articleListDirect(mid, loadCred(), pn, ps),
    search: (kw, opts) => searchVideos(kw, { cred: loadCred(), mcp, ...opts }),

    // MCP
    mcp,
    mcpReady,
    call: (name, args) => mcp.call(name, args),

    // 高层动作（都是 MCP 工具的一层薄封装，参数收敛成好用的形状）
    comments: (bvid, num = 20) => mcp.call('bili_comments', { bvid, num }),
    subtitle: (bvid) => mcp.call('bili_subtitle', { bvid }),
    reply: (args) => mcp.call('bili_reply', args),
    triple: (bvid, mode, coinNum) => mcp.call('bili_triple', { bvid, mode, coinNum }),
    sendMessage: (uid, text) => mcp.call('bili_send_message', { uid, text }),
    sendDynamic: (text, images, topicId) => mcp.call('bili_send_dynamic', { text, images, topicId }),
    whoami: () => mcp.call('bili_check_credential', {}),
  }
}
