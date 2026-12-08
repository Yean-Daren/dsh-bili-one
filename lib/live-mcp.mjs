/**
 * lib/live-mcp.mjs —— 直播 MCP 客户端（vendor/bili-live/live_mcp.py）
 * ============================================================================
 * R-19：把 danmaku-lite 的直播 16 工具接进 bili-one 工具箱。
 *
 * 与 lib/mcp.mjs（数据 mcp_server.py）的关系：
 *   · 复用同一个 McpClient 类（initialize → initialized → tools/call）
 *   · 脚本不拷贝：live_mcp.py 留在 vendor/bili-live/ 原地跑，
 *     家目录（凭证/放行名单/日志）用 DSH_BILI_LIVE_HOME 指到 bili-one 数据目录
 *     —— 与 mcp_server.py 共用同一份 bili_credential.json（live_mcp.py:37
 *        CRED_FILE = HOME / "bili_credential.json"，同格式同目录）。
 *   · FastMCP 不带 BILI_MCP_TOOLS 白名单机制，所以白名单在 JS 侧收口：
 *     call() 先对 LIVE_TOOLS 校验，漏网的直接拒 —— 不给通道面留口子。
 *
 * 惰性启动：不 new、不 spawn，第一次 call()/ready() 才建客户端。
 * 建客户端要等 pythonPath 解析（venv 可能还没建），所以 createLiveMcp 收的是
 * 函数而不是字符串，首次 getClient() 时才调一次。
 * ============================================================================
 */
import { McpClient } from './mcp.mjs'
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = dirname(HERE)
export const LIVE_SCRIPT = join(ROOT, 'vendor', 'bili-live', 'live_mcp.py')

/** live_mcp.py 的 16 个 @mcp.tool（2026-12-08 deepseek 试启动验证全注册） */
export const LIVE_TOOLS = [
  'bili_live_info',
  'bili_live_feed',
  'bili_live_send',
  'bili_live_log',
  'bili_live_allow',
  'bili_live_request',
  'bili_live_watching',
  'bili_live_watch_start',
  'bili_live_watch_status',
  'bili_live_watch_stop',
  'bili_live_audio_start',
  'bili_live_audio_stop',
  'bili_live_audio_status',
  'bili_live_transcript',
  'bili_live_asr_probe',
  'bili_highlights',
]

/**
 * @param {object} opts
 * @param {() => string} opts.pythonPath  返回 python 可执行文件路径（惰性调用）
 * @param {string} opts.homeDir   bili-one 数据目录（= DSH_BILI_LIVE_HOME，凭证同源）
 * @param {(msg: string) => void} [opts.log]
 */
export function createLiveMcp({ pythonPath, homeDir, log } = {}) {
  let client = null

  function getClient() {
    if (!client) {
      client = new McpClient({
        command: typeof pythonPath === 'function' ? pythonPath() : (pythonPath || 'python'),
        args: [LIVE_SCRIPT],
        cwd: ROOT,
        env: {
          PYTHONUTF8: '1',
          PYTHONIOENCODING: 'utf-8',
          DSH_BILI_LIVE_HOME: homeDir ?? ROOT,
        },
        log: log ?? (() => {}),
      })
    }
    return client
  }

  /** 就绪 = 脚本在 + python 能起来 + initialize 握手过 */
  async function ready() {
    if (!existsSync(LIVE_SCRIPT)) {
      return { ok: false, why: '直播 MCP 还没装：vendor/bili-live/live_mcp.py 不存在' }
    }
    try {
      await getClient().ensure()
      return { ok: true }
    } catch (e) {
      return { ok: false, why: e?.message ?? String(e) }
    }
  }

  /**
   * 调直播工具统一入口。白名单在 JS 侧（FastMCP 无白名单机制）。
   * 写闸（traffic）不在这里 —— 与 index.js 的 call() 同构，闸在挂载层。
   */
  async function call(name, args = {}) {
    if (!LIVE_TOOLS.includes(name)) {
      return { ok: false, why: `未知直播工具：${name}（允许的：${LIVE_TOOLS.join(' / ')}）` }
    }
    const rd = await ready()
    if (!rd.ok) return { ok: false, why: rd.why }
    return getClient().call(name, args)
  }

  /** R-19 bili_live_doctor：脚本/凭证/家目录/工具面 一眼看完 */
  function doctor() {
    const credFile = join(homeDir ?? ROOT, 'bili_credential.json')
    const c = client
    return {
      ok: existsSync(LIVE_SCRIPT) && existsSync(credFile),
      script: existsSync(LIVE_SCRIPT) ? LIVE_SCRIPT : null,
      home: homeDir ?? ROOT,
      credential: existsSync(credFile),
      running: Boolean(c?.running),
      tools: c ? (c.tools?.length ?? 0) : 0,
      toolNames: c?.tools?.map((t) => t?.name).filter(Boolean) ?? [],
    }
  }

  return { call, ready, doctor, getClient, script: LIVE_SCRIPT, tools: LIVE_TOOLS }
}
