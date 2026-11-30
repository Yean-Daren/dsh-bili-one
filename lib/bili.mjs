/**
 * lib/bili.mjs —— 一个门面，管住下面三种能力
 * ============================================================================
 *   ① 只读直连：搜视频 / 看视频详情 / 看自己的动态        （原生 fetch，不需 venv）
 *   ② MCP 工具：评论、字幕、三连、发私信、发动态          （要 Python venv）
 *   ③ 画像记忆：由 memory.mjs 负责                        （纯 JS）
 *
 * 为什么要分两层：①② 里 ① 不该被 Python 环境绑架 —— 没装 venv 的时候
 * 「搜一下 DV14 那个视频」还得能用。所以凡是一条 GET 能解决的事，绝不走 MCP。
 * ============================================================================
 */
import { existsSync } from 'node:fs'
import { McpClient, MCP_TOOL_ALLOWLIST } from './mcp.mjs'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/** 从 credential.json 拼 Cookie 头。缺失字段就少拼一个，不报错。 */
export function buildCookie(cred) {
  const p = []
  if (cred?.sessdata) p.push(`SESSDATA=${cred.sessdata}`)
  if (cred?.bili_jct) p.push(`bili_jct=${cred.bili_jct}`)
  if (cred?.buvid3) p.push(`buvid3=${cred.buvid3}`)
  if (cred?.dedeuserid) p.push(`DedeUserID=${cred.dedeuserid}`)
  return p.join('; ')
}

export async function getJson(url, cred, timeoutMs = 12000) {
  try {
    const r = await fetch(url, {
      headers: {
        'User-Agent': UA,
        ...(cred ? { Cookie: buildCookie(cred) } : {}),
        Referer: 'https://www.bilibili.com/',
      },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!r.ok) return { ok: false, why: `HTTP ${r.status}` }
    const j = await r.json()
    if (j?.code !== 0) return { ok: false, why: `code ${j?.code} ${j?.message ?? ''}`.trim(), raw: j }
    return { ok: true, data: j.data }
  } catch (e) {
    return { ok: false, why: e?.name === 'TimeoutError' ? '超时' : (e?.message ?? String(e)) }
  }
}

// ---------------------------------------------------------------------------
// ① 只读直连
// ---------------------------------------------------------------------------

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
  return getJson(`https://api.polymer.bilibili.com/x/polymer/web-dynamic/v1/feed/space?${q}`, cred)
}

/**
 * 搜索视频。这条要走 web-interface/wbi 签名才稳，所以优先借 MCP 的
 * bili_search；MCP 不可用时退回这条「不签名」的旧接口（命中率差、但没有硬依赖）。
 */
export async function searchVideos(keyword, { cred, num = 10, order = 'totalrank', mcp } = {}) {
  if (mcp) {
    const r = await mcp.call('bili_search', { keyword, num, order })
    if (r?.ok !== false && (r?.data || r?.items || Array.isArray(r))) return { ok: true, via: 'mcp', data: r }
  }
  const q = new URLSearchParams({ keyword, search_type: 'video', page: '1' })
  const r = await getJson(`https://api.bilibili.com/x/web-interface/search/type?${q}`, cred)
  if (!r.ok) return { ...r, via: 'direct' }
  return { ok: true, via: 'direct', data: r.data }
}

// ---------------------------------------------------------------------------
// ② MCP 门面
// ---------------------------------------------------------------------------

export const ALLOWED_TOOLS = [...MCP_TOOL_ALLOWLIST]

export async function createBili({ pythonPath, homeDir, credFile }) {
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
    try {
      if (!existsSync(credFile)) return null
      return JSON.parse(require('node:fs').readFileSync(credFile, 'utf8'))
    } catch {
      return null
    }
  }

  return {
    // 只读
    videoInfo: (bvid) => videoInfo(bvid, loadCred()),
    userInfo: (mid) => userInfo(mid, loadCred()),
    myDynamics: (mid, offset) => myDynamics(mid, loadCred(), offset),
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
