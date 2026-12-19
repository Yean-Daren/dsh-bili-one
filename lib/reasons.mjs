/**
 * lib/reasons.mjs —— 「为什么推这条」：一句话理由 + 展开长理由（矩阵 :268 / :269）
 * ============================================================================
 * 吸收自 dsh-bili-jar lib/reasons.mjs + lib/llm.mjs / index.js 的 /explain：
 *
 *   · 一句话理由：40–70 字，优先直连 DeepSeek（OpenAI 兼容 /chat/completions，
 *     `apiKey/apiBase/apiModel` 来自设置），失败或无 key 回落宿主 ctx.llm。
 *   · 长理由：/explain?bvid= 展开 100–160 字；全部走宿主默认路由也可（ctx.llm）。
 *   · 缓存：reasons.json 按 at 新到旧保留 800 条；`force=1` 绕过缓存重写。
 *   · 批量补：GET /explain 不带 bvid 时遍历当前片单，最多生成 6 条一句话理由。
 *
 * 纯逻辑 + 注入 I/O：fetch / 宿主 LLM / 片单读取都可注入，测试不碰网络也不碰文件。
 */
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { dirname } from 'node:path'

/** 缓存上限（与 jar 一致：按 at 新到旧留 800 条） */
export const MAX_ENTRIES = 800
/** 一句话理由 / 长理由的字符上限（与 jar 的 slice(0,160) 对齐） */
export const SHORT_MAX = 160
export const LONG_MAX = 260
/** 一句话理由 / 长理由的输出预算（思考模型会吃掉一半，别给太小） */
export const SHORT_TOKENS = 1200
export const LONG_TOKENS = 1600
export const TIMEOUT_MS = 45000
/** 批量补理由一次最多生成几条（防止一屏全是调用） */
export const BATCH_MAX = 6

export const DEFAULT_BASE = 'https://api.deepseek.com'
export const DEFAULT_MODEL = 'deepseek-chat'

export const DEFAULT_REASON_STYLE = '像一个了解他口味的朋友在推荐。'

export function normalizeBase(base) {
  const b = (String(base || '').trim() || DEFAULT_BASE).replace(/\/+$/, '')
  return b.endsWith('/v1') ? b : b + '/v1'
}

/** 去掉模型可能带出来的引号 / 首尾空白，并截到上限 */
export function cleanReason(text, max = SHORT_MAX) {
  return String(text ?? '')
    .trim()
    .replace(/^["「『“”'']+|["」』“”'']+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

function pct(x) {
  const n = Number(x)
  if (!Number.isFinite(n)) return '?'
  return Math.round(n * 1000) / 10
}

/**
 * 把一条推荐项折成事实行（标题/UP/时长/分区/tag/数据/命中轴）。
 * 字段全兼容：缺的就不写，不编造。
 */
export function factLines(item = {}) {
  const durMin = Math.max(1, Math.round((Number(item.duration) || 0) / 60))
  const tags = Array.isArray(item.tags) ? item.tags : []
  const lines = [
    `标题：${item.title || '（无标题）'}`,
    `UP：${item.author || item.uname || '未知'}`,
    `时长：${durMin} 分钟`,
    `分区：${item.typeName || item.tname || '未知'}`,
    `tag：${tags.length ? tags.join('、') : '（无）'}`,
    `数据：播放 ${item.play ?? '?'}，点赞率 ${item.pct?.like != null ? pct(item.pct.like) : '?'}%，投币率 ${item.pct?.coin != null ? pct(item.pct.coin) : '?'}%，收藏率 ${item.pct?.fav != null ? pct(item.pct.fav) : '?'}%`,
    `命中的兴趣轴：${item.axis || ''}${item.sub ? ' · ' + item.sub : ''}`,
  ]
  return lines
}

export function styleLine(style) {
  return style ? `语气与风格：${String(style).slice(0, 1500)}` : '语气与风格：' + DEFAULT_REASON_STYLE
}

/** 一句话理由的提示词（system + user） */
export function buildShortPrompt(item = {}, style = '') {
  const system = [
    '你在替一个人写「这条视频为什么值得看」的一句话推荐语。',
    '只输出这一句话本身，不要引号、不要解释、不要复述标题。',
    '长度 40–70 字，口语，具体（说清它讲了什么、适合什么时候看），不要用「这条视频」「本期」开头。',
    styleLine(style),
  ].join('\n')
  return { system, user: factLines(item).join('\n') }
}

/** 长理由的提示词（/explain） */
export function buildLongPrompt(item = {}, style = '') {
  const system = [
    '你在替一个人解释「为什么把这条视频挑给他」。',
    '写 100–160 字的一段话：它讲了什么、对你有什么价值、适合什么时候看、有什么坑要提醒。',
    '具体、不吹、不用感叹号；不要复述标题；不要用「这条视频」开头。',
    styleLine(style),
  ].join('\n')
  const lines = [...factLines(item)]
  if (item.why) lines.push(`一句话理由：${item.why}`)
  return { system, user: lines.join('\n') }
}

/**
 * 直连 DeepSeek（OpenAI 兼容）。思考默认关掉（写推荐语用不着思维链，
 * 也躲开「思考吃光 max_tokens 导致空响应」）。
 * @returns {Promise<{ok:boolean,text:string,error?:string,finish?:string,usage?:object}>}
 */
export async function deepseekChat({ base, key, model, system, user, maxTokens = SHORT_TOKENS, timeoutMs = TIMEOUT_MS, noThink = true, fetchImpl } = {}) {
  if (!key) return { ok: false, text: '', error: '没配 apiKey' }
  const f = fetchImpl || fetch
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), Number(timeoutMs) || TIMEOUT_MS)
  try {
    const body = {
      model: model || DEFAULT_MODEL,
      messages: [
        { role: 'system', content: String(system || '') },
        { role: 'user', content: String(user || '') },
      ],
      max_tokens: Number(maxTokens) || SHORT_TOKENS,
      temperature: 0.7,
    }
    if (noThink) body.thinking = { type: 'disabled' }
    const r = await f(normalizeBase(base) + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
      signal: ac.signal,
    })
    let j = null
    try { j = await r.json() } catch { j = null }
    if (!r.ok) return { ok: false, text: '', error: `DeepSeek HTTP ${r.status}${j?.error?.message ? '：' + j.error.message : ''}` }
    const choice = j?.choices?.[0]
    const text = choice?.message?.content
    const finish = choice?.finish_reason
    if (!text) return { ok: false, text: '', error: `DeepSeek 空响应（finish_reason=${finish || '?'}）`, finish }
    return { ok: true, text, finish, usage: j?.usage || null }
  } catch (e) {
    return { ok: false, text: '', error: 'DeepSeek 请求失败：' + (e?.name === 'AbortError' ? '超时' : e?.message ?? String(e)) }
  } finally {
    clearTimeout(timer)
  }
}

/** 读缓存：坏文件/不存在 → {}；不是对象 → {} */
export function loadReasonStore(file) {
  try {
    const j = JSON.parse(readFileSync(file, 'utf8'))
    return j && typeof j === 'object' && !Array.isArray(j) ? j : {}
  } catch { return {} }
}

/** 裁剪：按 at 新到旧保留 maxEntries 条 */
export function trimReasonStore(store, maxEntries = MAX_ENTRIES) {
  const keys = Object.keys(store)
  if (keys.length <= maxEntries) return store
  const sorted = keys.sort((a, b) => (Number(store[b]?.at) || 0) - (Number(store[a]?.at) || 0))
  const out = {}
  for (const k of sorted.slice(0, maxEntries)) out[k] = store[k]
  return out
}

export function saveReasonStore(file, store, maxEntries = MAX_ENTRIES) {
  if (!file) return false
  try {
    mkdirSync(dirname(file), { recursive: true })
    const trimmed = trimReasonStore(store, maxEntries)
    const tmp = file + '.tmp-' + process.pid
    writeFileSync(tmp, JSON.stringify(trimmed), 'utf8')
    renameSync(tmp, file)
    return true
  } catch { return false }
}

/**
 * 理由存储 + 生成器（注入 I/O）。
 * @param {object} opts
 * @param {string} opts.file            reasons.json 路径
 * @param {() => object} [opts.cfgGet] 读设置（apiKey/apiBase/apiModel/reasonStyle/explainOn）
 * @param {object} [opts.api]           { key, base, model } 覆盖设置里的直连参数
 * @param {(req) => Promise<{ok,text,error}>} [opts.directCall] 直连（默认 deepseekChat）
 * @param {(req) => Promise<string>} [opts.hostCall] 宿主 llm 回落（返回文本；失败 throw 或返回 ''）
 * @param {() => object|null} [opts.readFeed] 读当前片单缓存 { result: { videos } } 或 result
 * @param {number} [opts.maxEntries]
 * @param {() => number} [opts.now]
 */
export function makeReasons({
  file,
  cfgGet = () => ({}),
  api = null,
  directCall = deepseekChat,
  hostCall = null,
  readFeed = null,
  maxEntries = MAX_ENTRIES,
  now = () => Date.now(),
  onUsage = null,
} = {}) {
  let store = loadReasonStore(file)
  let busy = null
  let lastError = ''

  const save = () => saveReasonStore(file, store, maxEntries)

  const apiOf = () => {
    const c = cfgGet() || {}
    return {
      key: String((api && api.key) ?? c.apiKey ?? process.env.DEEPSEEK_API_KEY ?? '').trim(),
      base: String((api && api.base) ?? c.apiBase ?? DEFAULT_BASE).trim() || DEFAULT_BASE,
      model: String((api && api.model) ?? c.apiModel ?? DEFAULT_MODEL).trim() || DEFAULT_MODEL,
    }
  }

  /** 调一次 LLM：直连优先 → 宿主回落。返回 {ok,text,via} */
  async function call({ system, user, maxTokens }) {
    const a = apiOf()
    if (a.key) {
      const r = await directCall({ ...a, system, user, maxTokens, timeoutMs: TIMEOUT_MS })
      if (r && r.ok && String(r.text || '').trim()) {
        try { onUsage && onUsage({ kind: 'reason', via: 'direct', model: a.model, usage: r.usage || null }) } catch { /* 记账失败不影响 */ }
        return { ok: true, text: String(r.text), via: 'direct' }
      }
      lastError = 'direct: ' + ((r && r.error) || '空响应')
    }
    if (typeof hostCall === 'function') {
      try {
        const t = await hostCall({ system, user, maxTokens })
        if (t && String(t).trim()) {
          try { onUsage && onUsage({ kind: 'reason', via: 'host', model: 'host', usage: null }) } catch { /* ignore */ }
          return { ok: true, text: String(t), via: 'host' }
        }
        lastError = (lastError ? lastError + '；' : '') + 'host: 空响应'
      } catch (e) {
        lastError = (lastError ? lastError + '；' : '') + 'host: ' + (e?.message ?? String(e)).slice(0, 300)
      }
    } else if (!a.key) {
      lastError = lastError || '没有 apiKey，也没有宿主 llm'
    }
    return { ok: false, text: '', via: '' }
  }

  /** 一句话理由（有缓存直接用；force 重写） */
  async function short(item, { force = false } = {}) {
    const bvid = String(item?.bvid || '').trim()
    const hit = bvid ? store[bvid] : null
    if (!force && hit && hit.text) return hit.text
    const { system, user } = buildShortPrompt(item, cfgGet()?.reasonStyle || '')
    const r = await call({ system, user, maxTokens: SHORT_TOKENS })
    if (!r.ok) return ''
    const text = cleanReason(r.text, SHORT_MAX)
    if (!text) return ''
    if (bvid) {
      store[bvid] = { ...(store[bvid] || {}), text, at: now() }
      save()
    }
    return text
  }

  /** 长理由（/explain?bvid=） */
  async function explainItem({ bvid: rawBvid, force = false } = {}) {
    const bvid = String(rawBvid || '').trim()
    const feed = typeof readFeed === 'function' ? readFeed() : null
    const result = feed && feed.result ? feed.result : feed
    const all = []
    for (const k of ['main', 'shortlist', 'up', 'videos']) {
      if (Array.isArray(result?.[k])) all.push(...result[k])
    }
    const item = all.find((x) => x && String(x.bvid) === bvid)
    if (!item) return { ok: false, error: '这条不在当前片单里', status: 404 }
    const hit = store[bvid]
    if (!force && hit && hit.long) return { ok: true, bvid, long: hit.long, cached: true }
    const { system, user } = buildLongPrompt(item, cfgGet()?.reasonStyle || '')
    const r = await call({ system, user, maxTokens: LONG_TOKENS })
    const long = r.ok ? cleanReason(r.text, LONG_MAX) : ''
    if (long) {
      store[bvid] = { ...(store[bvid] || {}), long, at: now() }
      save()
    }
    return { ok: Boolean(long), bvid, long, cached: false, ...(long ? {} : { error: lastError || '没写出来' }) }
  }

  /** 给当前片单批量补一句话理由（最多 BATCH_MAX 条；同一时刻只跑一个批次） */
  async function batch({ force = false } = {}) {
    if (busy) return busy
    busy = (async () => {
      const feed = typeof readFeed === 'function' ? readFeed() : null
      const result = feed && feed.result ? feed.result : feed
      const items = Array.isArray(result?.videos) ? result.videos : (Array.isArray(result?.main) ? result.main : [])
      const out = {}
      let generated = 0
      for (const it of items) {
        if (!it || !it.bvid) continue
        if (it.why) { out[it.bvid] = it.why; continue }
        const hit = store[it.bvid]
        if (hit?.text && !force) { out[it.bvid] = hit.text; continue }
        if (generated >= BATCH_MAX) break
        const t = await short(it, { force })
        if (t) { out[it.bvid] = t; generated += 1 }
      }
      return { ok: true, reasons: out, generated, style: String(cfgGet()?.reasonStyle || '') }
    })().finally(() => { busy = null })
    return busy
  }

  function stats() {
    const keys = Object.keys(store)
    return { total: keys.length, withText: keys.filter((k) => store[k]?.text).length, withLong: keys.filter((k) => store[k]?.long).length, lastError }
  }

  return { short, explainItem, batch, stats, ask: call, store: () => store, _setStore: (s) => { store = s || {} } }
}
