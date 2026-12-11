/**
 * lib/debrief.mjs —— 一次把一条视频看透，不用模型自己串五步
 * ============================================================================
 * 为什么要有这层：
 *   以前「看懂一条视频」要模型连着调 video_info → subtitle → danmaku → comments
 *   → watch，五次往返、五份 JSON、中间任何一步失败还得它自己重试。
 *   真实成本不是 token，是**模型会在第三步之后就忘了第一步拿到什么**。
 *   所以把编排放进代码：一次调用进去，一份合并结果出来。
 *
 * 三个能力：
 *   · cover(bvid)   封面落到本地，返回路径（图文模型要的是文件，不是 URL）
 *   · thread(bvid)  楼中楼。MCP 的 comments 只有一层，回复里再回复拿不到
 *   · debrief(bvid) 一条龙：概要 + 字幕 + 弹幕热区 + 热评 + 可选抽帧
 *
 * 设计铁律：
 *   ① 任何一步失败都不许把整件事弄失败。soft() 记下 why 继续走 ——
 *      「字幕没取到，但评论和封面都在」比「全挂」有用得多。
 *   ② 默认精简。字幕截断、弹幕只给热区、评论只给前 N 条，因为
 *      debrief 的目的是让人在两屏内决定「这条值不值得细看」。
 *      要全文就指定大的上限。
 *   ③ 不新写 HTTP。零件全是插件自己的：api（带 wbi 签名与风控退避）、
 *      reader（视频详情）、bili（MCP 门面）。
 * ============================================================================
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { UA } from './wbi.mjs' // v0.5.0 UA 单点化（audit-bili-one #UA4）：唯一来源 lib/wbi.mjs:29
import { asId, pickId } from './id.mjs' // 长 rpid/dynamic_id 一律字符串：20 位过 Number 静默丢精度
import { engagementPct } from './bili.mjs' // 吸收 dsh-bili-jar 占比挑片（absorb 批次②）
import { danmakuStats } from './dstats.mjs' // 吸收 dsh-bili-eyes 弹幕统计（absorb 批次⑤）

/** 把一步的失败收进 results.errors，不往上抛 */
async function soft(name, fn, errors) {
  try {
    return await fn()
  } catch (e) {
    errors.push({ step: name, why: e?.message ?? String(e) })
    return null
  }
}

/**
 * 从各种形状的 MCP 返回里刨出「一堆条目」。
 * MCP 的 data 有时是数组、有时包一层 {items|list|replies|elems}，这里都认。
 */
function extractList(v) {
  if (!v) return []
  if (Array.isArray(v)) return v
  const box = v.data ?? v.result ?? v
  if (Array.isArray(box)) return box
  for (const k of ['items', 'list', 'lists', 'replies', 'elems', 'comments', 'danmakus', 'danmaku', 'body']) {
    if (Array.isArray(box?.[k])) return box[k]
  }
  return []
}

/** 弹幕可能是 [{text,time}]，也可能是原始 XML 字符串 */
function normalizeDanmaku(v) {
  const arr = extractList(v)
  if (arr.length) {
    return arr
      .map((d) => ({
        t: Number(d?.time ?? d?.progress ?? d?.t ?? 0),
        text: String(d?.text ?? d?.content ?? d?.m ?? '').trim(),
      }))
      .filter((d) => d.text)
  }
  const raw = typeof v === 'string' ? v : (v?.data?.body ?? v?.body ?? '')
  if (typeof raw === 'string' && raw.includes('<d ')) {
    const out = []
    for (const m of raw.matchAll(/<d p="([^"]*)"[^>]*>([^<]*)<\/d>/g)) {
      const sec = Number(String(m[1]).split(',')[0]) || 0
      const text = String(m[2]).trim()
      if (text) out.push({ t: sec, text })
    }
    return out
  }
  return []
}

const mmss = (s) => {
  const n = Math.max(0, Number(s) || 0)
  return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(Math.floor(n % 60)).padStart(2, '0')}`
}

/**
 * 弹幕热区：按 bucket 秒切片，数每片里有多少条，取最密的几片。
 * 比「原样列前一百条弹幕」有用 —— 人想知道的是「哪一段最热闹」。
 */
function danmakuHeat(list, { bucket = 30, top = 5 } = {}) {
  if (!list.length) return []
  const bins = new Map()
  for (const d of list) {
    const i = Math.floor(d.t / bucket)
    const b = bins.get(i) ?? { i, n: 0, samples: [] }
    b.n++
    if (b.samples.length < 3) b.samples.push(d.text)
    bins.set(i, b)
  }
  return [...bins.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, top)
    .map((b) => ({
      from: mmss(b.i * bucket),
      to: mmss((b.i + 1) * bucket),
      count: b.n,
      samples: b.samples,
    }))
    .sort((a, b) => a.from.localeCompare(b.from))
}

export function createDebrief({ api, reader, call, paths, log = () => {} }) {
  const coversDir = join(paths.dir, 'covers')

  /**
   * 封面落盘。同一 bvid 只下一次（图床没有变化，重复下纯属浪费）。
   * 返回绝对路径 —— 图文模型要的是文件，不是 URL。
   */
  async function cover(bvid, cred, { force = false } = {}) {
    const info = await reader.video(bvid, cred)
    if (!info.ok) return { ok: false, why: info.why }
    const url = info.data?.pic
    if (!url) return { ok: false, why: '这条视频没有封面字段' }

    if (!existsSync(coversDir)) mkdirSync(coversDir, { recursive: true })
    const name = `${createHash('sha1').update(url).digest('hex').slice(0, 12)}-${bvid}.jpg`
    const file = join(coversDir, name)

    if (!force && existsSync(file)) {
      return { ok: true, path: file, url, bvid, cached: true, bytes: statSync(file).size }
    }

    // B站 图床有防盗链：不带 Referer 会 403
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' },
      signal: AbortSignal.timeout(20_000),
    })
    if (!res.ok) return { ok: false, why: `封面下载失败 HTTP ${res.status}`, url }
    const buf = Buffer.from(await res.arrayBuffer())
    writeFileSync(file, buf)
    log(`封面已落盘 ${name}（${buf.length} 字节）`)
    return { ok: true, path: file, url, bvid, bytes: buf.length, cached: false }
  }

  /**
   * 楼中楼。MCP 的 bili_comments 只给顶层，这里补上「回复里再回复」。
   * 不传 rpid 就取热评第一条作为根 —— 最常见的用法是「看看楼里在吵什么」。
   */
  async function thread(bvid, cred, { rpid = 0, ps = 20, pn = 1 } = {}) {
    const info = await reader.video(bvid, cred)
    if (!info.ok) return { ok: false, why: info.why }
    const aid = info.data.aid
    if (!aid) return { ok: false, why: '拿不到 aid' }

    // 长 rpid 20 位起，过 Number 会丢精度 → 一律字符串（lib/id.mjs）。
    let root = asId(rpid)
    if (root === '0') root = ''
    let rootInfo = null
    if (!root) {
      const top = await call('bili_comments', { bvid: String(bvid), num: 1 })
      const first = extractList(top)[0]
      root = pickId(first)
      if (root === '0') root = ''
      rootInfo = first
        ? {
            user: first?.member?.uname ?? first?.user ?? '',
            content: String(first?.content?.message ?? first?.message ?? '').slice(0, 400),
            like: first?.like ?? 0,
          }
        : null
      if (!root) return { ok: false, why: '这条视频没有评论，没法顺着看楼' }
    }

    const d = await api.get('/x/v2/reply/reply', { type: 1, oid: aid, root, pn, ps }, cred)
    const plain = (r) => ({
      user: r?.member?.uname ?? r?.user ?? '',
      mid: r?.mid ?? r?.member?.mid ?? 0,
      content: String(r?.content?.message ?? r?.message ?? '').slice(0, 600),
      like: r?.like ?? 0,
      ctime: r?.ctime ?? 0,
      rpid: pickId(r),
      // 楼中楼里还有人回他的话，把它带上（只带一层，避免递归爆掉）
      to: (r?.replies ?? []).slice(0, 3).map((x) => ({
        user: x?.member?.uname ?? '',
        content: String(x?.content?.message ?? '').slice(0, 200),
      })),
    })

    const list = extractList(d).map(plain)
    return {
      ok: true,
      bvid,
      aid,
      root,
      rootInfo,
      total: list.length,
      replies: list,
    }
  }

  /**
   * 一条龙。顺序是刻意的：先概要（便宜、必成），再字幕（贵、可能没有），
   * 弹幕和评论并行拿，抽帧最后（最贵，可关）。
   */
  async function debrief(bvid, cred, opts = {}) {
    const {
      top = 8, // 热评前几条
      bucket = 30, // 弹幕切片秒数
      heatTop = 5, // 弹幕热区取几片
      subtitleChars = 4000, // 字幕截断
      frames = 0, // 0 = 不抽帧（抽帧最贵，默认关）
      maxSeconds = 0, // >0 时超长的片子不抽帧（从 humanism 吸收的看片时长上限）
      danmaku = true,
    } = opts

    const errors = []
    const out = { ok: true, bvid: String(bvid), errors }

    const info = await soft('video', () => reader.video(bvid, cred), errors)
    if (!info?.ok) {
      errors.push({ step: 'video', why: info?.why ?? '取不到视频详情' })
      return { ok: false, why: info?.why ?? '取不到视频详情', bvid, errors }
    }
    const v = info.data
    out.video = {
      bvid: v.bvid,
      aid: v.aid,
      title: v.title,
      up: v.owner?.name,
      upMid: v.owner?.mid,
      duration: v.duration,
      durationText: mmss(v.duration),
      pubdate: v.pubdate,
      desc: String(v.desc ?? '').slice(0, 1200),
      stat: v.stat,
      pct: engagementPct(v.stat), // jar 占比：挑片时看币/藏率（强意愿）再决定三连
      pic: v.pic,
      pages: v.pages?.length > 1 ? v.pages : undefined,
    }

    // 字幕与弹幕：MCP 不在就跳过，不报错（这正是 soft 的用途）
    const [sub, dm] = await Promise.all([
      soft('subtitle', () => call('bili_subtitle', { bvid: String(bvid) }), errors),
      danmaku ? soft('danmaku', () => call('bili_danmaku', { bvid: String(bvid) }), errors) : null,
    ])

    if (sub) {
      const raw =
        typeof sub === 'string'
          ? sub
          : (sub?.text ?? sub?.body ?? sub?.data?.text ?? sub?.data?.body
             ?? sub?.subtitle ?? sub?.data?.subtitle ?? '')
      const text = typeof raw === 'string' ? raw : JSON.stringify(raw)
      const lines = text.split('\n').map((s) => s.trim()).filter(Boolean)
      out.subtitle = {
        chars: text.length,
        truncated: text.length > subtitleChars,
        text: text.slice(0, subtitleChars),
        lines: lines.length,
      }
    }

    if (dm) {
      const list = normalizeDanmaku(dm)
      const ds = danmakuStats(list, { duration: v.duration }) // 高频词+密度峰（底模 eyes danmaku.js，absorb 批次⑤）
      out.danmaku = {
        total: Number(dm?.count ?? list.length) || list.length,
        heat: danmakuHeat(list, { bucket, top: heatTop }),
        top: ds.top,
        peaks: ds.peaks,
      }
    }

    // AI 视频总结：UP 生成的官方摘要（要登录；没生成时返 null，不占 errors）
    const ai = await soft('ai', () => reader.aiSummary(bvid, v.pages?.[0]?.cid, v.owner?.mid, cred), errors)
    if (ai?.data) out.ai = ai.data

    // 热评
    const cm = await soft('comments', () => call('bili_comments', { bvid: String(bvid), num: top }), errors)
    if (cm) {
      out.comments = extractList(cm)
        .slice(0, top)
        .map((c) => ({
          user: c?.user ?? c?.member?.uname ?? '',
          content: String(
            typeof c?.content === 'string' ? c.content : (c?.content?.message ?? c?.message ?? ''),
          ).slice(0, 300),
          like: c?.like ?? 0,
          replyCount: c?.reply_count ?? c?.rcount ?? c?.reply ?? 0,
          rpid: pickId(c),
          topReplies: Array.isArray(c?.top_replies)
            ? c.top_replies.slice(0, 2).map((r) => ({ user: r?.user ?? '', content: String(r?.content ?? '').slice(0, 160), like: r?.like ?? 0 }))
            : undefined,
        }))
    }

    // 抽帧最后做：要下文件，慢，而且 token 大头在这里
    // 看片时长上限（设置页 maxMediaSeconds）：超长的片子不下载、不抽帧，直接说清楚。
    const durSec = Number(info?.duration) || 0
    if (frames > 0 && maxSeconds > 0 && durSec > maxSeconds) {
      out.frames = { skipped: true, why: `片子 ${durSec}s 超过看片时长上限 ${maxSeconds}s，没抽帧` }
    } else if (frames > 0) {
      const w = await soft('watch', async () => {
        const { watch: watchVideo } = await import('./watch.mjs')
        return watchVideo(String(bvid), {
          dir: join(paths.dir, 'media'),
          frames,
          log,
        })
      }, errors)
      if (w) out.frames = w
    }

    out.ok = errors.length === 0 ? true : true // 部分失败仍然算拿到了东西
    out.partial = errors.length > 0
    return out
  }

  return { cover, thread, debrief }
}
