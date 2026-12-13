/**
 * lib/mcp.mjs —— 极小 MCP stdio 客户端
 * ============================================================================
 * 参考实现来自 dsh-bili-subagent/lib/mcp.mjs（MIT），只做三件事：
 *   initialize → notifications/initialized → tools/call
 * stdio 上是一行一个 JSON-RPC。
 *
 * 与老实现的差别：
 *   1. clientInfo 用本包的 name/version（不是别人的）
 *   2. 通过 env 传 BILI_MCP_TOOLS 白名单，收窄 Python 侧真正暴露的工具面
 *      （老实现没传，30 个 Python 工具全在通道上，只是 DSH 层没接）
 *   3. 补一个 restart()，凭证/脚本变了能主动重建
 * ============================================================================
 */
import { runSpawn } from './exec.mjs'
import { gateToolCall, syncBridgeCopy } from './channel-gate.mjs' // 矩阵:188（2026-12-11 glm）：MCP 通道白名单（tools/list 即运行时名单）
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PKG = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  } catch {
    return {}
  }
})()

/**
 * spawn 前的副本校验（矩阵:188 补刀）。
 * 直连 McpClient（不走过 index.js 的 mcpReady）时，这一步是副本一致性的唯一兜底 ——
 * 副本旧了就会按旧代码跑，而桥的 12 处补丁全靠副本落地。
 * 单独导出是为了能测：这里做的是真实文件覆盖。
 */
/**
 * 包内 vendor 桥原件：副本不一致时以它为源。
 * **必须按 basename 查表**：仓里是两个不同的桥（bili MCP 68 格 / live 直播桥），
 * 早先只挂了一个常量（live 桥），而触发条件写的是 `mcp_server.py` —— 那种写法会拿
 * live 桥的内容去覆盖 bili MCP 副本，生产一旦走直连同步，60+ 格全灭（glm 2026-12-13 V2 复验实锤）。
 */
const VENDOR_BY_BASENAME = {
  'mcp_server.py': fileURLToPath(new URL('../vendor/bilibili-mcp/mcp_server.py', import.meta.url)),
  'live_mcp.py': fileURLToPath(new URL('../vendor/bili-live/live_mcp.py', import.meta.url)),
}

/**
 * 直连构造时也把副本同步接上。
 * 原先只有显式传 vendorScript 才同步 —— 直连 McpClient 的调用方不传，
 * syncBeforeSpawn 直接 skipped，副本旧了照样按旧代码跑（矩阵:188 补刀二）。
 * 兜底推导：按被运行脚本的 basename 找同名 vendor 原件，认不出就不碰。
 */
function deriveVendorScript(args) {
  try {
    if (!Array.isArray(args) || !args[0]) return null
    return VENDOR_BY_BASENAME[basename(String(args[0]))] ?? null
  } catch {
    return null
  }
}

export function syncBeforeSpawn({ vendorScript, scriptPath, log = () => {} }) {
  if (!vendorScript || !scriptPath) return { synced: false, action: 'skipped' }
  const g = syncBridgeCopy({ vendorPath: vendorScript, copyPath: scriptPath })
  if (g.synced) log(`MCP 桥副本已同步（${g.action}），按 vendor 原件重启`)
  return g
}

export class McpClient {
  /**
   * 两种写法都收：
   *   { command, args, cwd, env, log }            —— 明确给全（能跑任何 MCP）
   *   { pythonPath, homeDir, toolAllowlist, log } —— 图省事（跑数据目录里的 mcp_server.py）
   * 老实现只收第一种，index.js 传了第二种 → command undefined → 解构直接炸。
   */
  constructor(opts = {}) {
    const home = opts.homeDir
    const command = opts.command ?? opts.pythonPath ?? (process.platform === 'win32' ? 'python' : 'python3')
    const args = opts.args ?? (home ? [join(home, 'mcp_server.py')] : [])
    const env = opts.env ?? {
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
      BILI_MCP_TOOLS: opts.toolAllowlist ?? allowlistFor(home),
    }
    const log = opts.log ?? (() => {})
    this.cfg = { command, args, cwd: opts.cwd ?? home, env, log, vendorScript: opts.vendorScript ?? deriveVendorScript(args) }
    this.proc = null
    this.buf = ''
    this.nextId = 1
    this.pending = new Map()
    this.stderr = ''
    this.starting = null
    this.tools = []
    this.key = `${command}|${args.join(' ')}`
  }

  get running() {
    return Boolean(this.proc)
  }

  /** 身份变了就重建（Python 路径 / 脚本路径变化）；不传参数就用构造时那份 */
  async ensure(override = {}) {
    const command = override.command ?? this.cfg.command
    const args = override.args ?? this.cfg.args
    const key = `${command}|${args.join(' ')}`
    if (key === this.key && this.proc) return
    if (key !== this.key) {
      this.stop()
      this.cfg = { ...this.cfg, command, args, cwd: override.cwd ?? this.cfg.cwd, env: this.cfg.env }
      this.key = key
    }
    await this.start()
  }

  async start() {
    if (this.proc) return
    if (this.starting) return this.starting
    this.starting = (async () => {
      const { command, args, cwd, env, log } = this.cfg
      // 矩阵:188 补刀（2026-12-13 glm 复验发现）：副本一致性原先只在 index.js 的 mcpReady() 里做，
      // 直连 McpClient（不走过 apply/execute 那条路）就把它绕过去了 —— 副本旧了照样按旧代码跑。
      // 这里在真正 spawn 之前再校一次，两条路都堵上。
      syncBeforeSpawn({ vendorScript: this.cfg.vendorScript, scriptPath: args[0], log })
      this.proc = runSpawn(command, args, {
        cwd,
        env: { ...process.env, ...(env || {}) },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      })
      this.proc.stdout.setEncoding('utf8')
      this.proc.stdout.on('data', (chunk) => this.#onData(chunk))
      this.proc.stderr.setEncoding('utf8')
      this.proc.stderr.on('data', (c) => {
        this.stderr = (this.stderr + c).slice(-4000)
      })
      this.proc.on('error', (e) => log(`MCP 子进程启动失败：${e?.message ?? e}`))
      this.proc.on('exit', (code) => {
        log(`MCP 子进程退出（code=${code}）`)
        for (const [, p] of this.pending) {
          p.reject(
            new Error(
              `MCP 子进程退出（code=${code}）${this.stderr ? '：' + this.stderr.slice(-300) : ''}`,
            ),
          )
        }
        this.pending.clear()
        this.proc = null
      })
      await this.#request('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: PKG.name || '@yean/dsh-bili-one', version: PKG.version || '0.0.0' },
      })
      this.#notify('notifications/initialized', {})
      // 拉一次工具清单：既方便自检「装了哪些」，也能早点发现 mcp 版本不对
      try {
        const listed = await this.#request('tools/list', {}, 20000)
        this.tools = (listed?.tools ?? []).map((t) => t?.name).filter(Boolean)
      } catch {
        this.tools = []
      }
      log(`MCP 已就绪（工具 ${this.tools.length} 个）`)
    })()
    try {
      await this.starting
    } finally {
      this.starting = null
    }
  }

  stop() {
    try {
      this.proc?.kill()
    } catch {
      /* 已经没了 */
    }
    this.proc = null
  }

  /** 别名：热重载清理时按 close 叫更自然 */
  close() {
    this.stop()
  }

  /** 调一个 MCP 工具：能解析成 JSON 就返回对象，否则返回字符串 */
  async call(name, args = {}, { timeoutMs = 180000 } = {}) {
    gateToolCall(this.tools, name) // 矩阵:188：未注册 op 本地短路，不浪费跨进程往返
    await this.start()
    const result = await this.#request('tools/call', { name, arguments: args }, timeoutMs)
    const text = (result?.content ?? [])
      .map((c) => c?.text ?? '')
      .join('\n')
      .trim()
    if (result?.isError) throw new Error(text || `MCP 工具 ${name} 报错`)
    try {
      return text ? JSON.parse(text) : {}
    } catch {
      return text
    }
  }

  #onData(chunk) {
    this.buf += chunk
    let idx
    while ((idx = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, idx).trim()
      this.buf = this.buf.slice(idx + 1)
      if (!line) continue
      let msg
      try {
        msg = JSON.parse(line)
      } catch {
        continue // 非 JSON 行（有些库会往 stdout 打日志）
      }
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) {
          p.reject(new Error(msg.error?.message ? String(msg.error.message) : JSON.stringify(msg.error)))
        } else {
          p.resolve(msg.result)
        }
      }
    }
  }

  #send(obj) {
    if (!this.proc?.stdin?.writable) throw new Error('MCP 子进程不在运行')
    this.proc.stdin.write(JSON.stringify(obj) + '\n')
  }

  #notify(method, params) {
    this.#send({ jsonrpc: '2.0', method, params })
  }

  #request(method, params, timeoutMs = 60000) {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(
          new Error(
            `MCP ${method} 超时（${timeoutMs}ms）${this.stderr ? '：' + this.stderr.slice(-200) : ''}`,
          ),
        )
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer)
          resolve(v)
        },
        reject: (e) => {
          clearTimeout(timer)
          reject(e)
        },
      })
      try {
        this.#send({ jsonrpc: '2.0', id, method, params })
      } catch (e) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(e)
      }
    })
  }
}

/**
 * Python 侧真正暴露的工具面 —— P0-a（2026-12-11 施工单 16）：
 * 不再手抄名单，启动时从数据目录的 mcp_server.py **自动提取 vendor 全集**，
 * 减去安全排除表后整体放行。vendor 加新工具自动跟，不会再出现
 * 「一整抽屉能力装好了却没接出来」。
 *
 * 安全排除表保留原收窄语义（不可逆/抢凭证的 5 件不放）：
 *   投稿三件（bili_upload_video / bili_upload_video_multi / bili_send_opus）
 *     —— 一调用就是对外发布，不可撤回；要投稿去设置页开，别从工具面开口子。
 *   bili_login / bili_login_check —— 已有自己的扫码登录（login.mjs），
 *     两套并行会抢凭证文件。
 *
 * 兜底：mcp_server.py 读不到 / 解析失败时回退到下面的静态表（上一版人工单）。
 */
/** vendor 工具里不暴露给 MCP 客户端的 5 个（理由见上）。 */
export const MCP_TOOL_EXCLUDE = [
  'bili_upload_video',
  'bili_upload_video_multi',
  'bili_send_opus',
  'bili_login',
  'bili_login_check',
]

/**
 * 从 homeDir/mcp_server.py 提取「vendor 全集 − 安全排除」的逗号串。
 * 解析失败返回 null（调用方回退静态表）。
 */
export function allowlistFor(homeDir) {
  try {
    const src = readFileSync(join(homeDir, 'mcp_server.py'), 'utf8')
    const names = [...src.matchAll(/^(?:async )?def (bili_\w+)\s*\(/gm)].map((m) => m[1])
    if (!names.length) return null
    const exclude = new Set(MCP_TOOL_EXCLUDE)
    return [...new Set(names)].filter((n) => !exclude.has(n)).sort().join(',')
  } catch {
    return null
  }
}

/** 兜底静态表：allowlistFor() 失败时使用（语义=上一版人工单 29 项）。 */
export const MCP_TOOL_ALLOWLIST = [
  // 推荐流（首页按账号画像）
  'bili_recommend',
  // 收藏夹写入
  'bili_fav_create',
  // 凭证与基础
  'bili_check_credential',
  'bili_video_info',
  'bili_user_info',
  // 搜索与内容
  'bili_search',
  'bili_subtitle',
  'bili_comments',
  'bili_danmaku',
  'bili_crawl',
  'bili_video_zones',
  'bili_user_videos',
  // 榜单
  'bili_hot_videos',
  'bili_hot_buzzwords',
  'bili_weekly_hot',
  'bili_rank',
  // 收藏夹
  'bili_favorite_lists',
  'bili_favorite_content',
  // 消息
  'bili_unread_messages',
  'bili_dm_recent',
  'bili_dm_sessions',
  'bili_received_replies',
  'bili_received_at_and_likes',
  // 写类（都过 traffic 闸）
  'bili_reply',
  'bili_del_reply',
  'bili_fav_deal',
  'bili_triple',
  'bili_send_message',
  'bili_send_dynamic',
].join(',')
