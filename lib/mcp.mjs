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
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const PKG = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  } catch {
    return {}
  }
})()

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
      BILI_MCP_TOOLS: opts.toolAllowlist ?? MCP_TOOL_ALLOWLIST,
    }
    const log = opts.log ?? (() => {})
    this.cfg = { command, args, cwd: opts.cwd ?? home, env, log }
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
 * Python 侧真正需要暴露的工具白名单。
 * 老实现 30 个全开（BILI_MCP_TOOLS 没传），上传视频/专栏/收藏夹/排行榜这些
 * 宿主根本不用。收窄能少一半攻击面，也少一半误触发。
 */
/**
 * Python 侧真正暴露的工具面。
 *
 * 2026-11-17 第二批：vendor 里本来就有 30 个工具，这张表只放行了 10 个 ——
 * 等于一整抽屉能力装好了却没接出来。这次按「可逆 / 只读 / 有闸」三档重排：
 *
 *   放行：读类全部（榜单、弹幕、收藏夹、消息）+ 已有的写类（有 traffic 闸）
 *   不放：投稿三件（bili_upload_video / bili_upload_video_multi / bili_send_opus）
 *         —— 一调用就是对外发布，不可撤回，不该给模型随手用。
 *         要投稿就自己去设置页开，别从工具面开这个口子。
 *   不放：bili_login / bili_login_check —— 已经有自己的扫码登录（login.mjs），
 *         两套并行会抢凭证文件。
 */
export const MCP_TOOL_ALLOWLIST = [
  // 推荐流（首页按账号画像）
  'bili_recommend',
  // 收藏夹写入
  'bili_fav_create',
  'bili_fav_deal',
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
