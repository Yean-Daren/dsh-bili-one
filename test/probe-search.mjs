/**
 * 未登录状态下测 bili_search 的搜索风控。
 * 目的：证明「不登录也能搜」这条退路是否成立。
 * 跑法：node test/probe-search.mjs [关键词]
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { McpClient, MCP_TOOL_ALLOWLIST } from '../lib/mcp.mjs'

const HOME = process.env.BILI_ONE_HOME || join(homedir(), '.dsh', 'bili-one')
const PY = `${HOME}/.venv/Scripts/python.exe`

const keyword = process.argv[2] || 'DSH 插件'
const out = { keyword, steps: [] }

const mcp = new McpClient({
  pythonPath: PY,
  homeDir: HOME,
  log: (m) => out.steps.push(`log: ${m}`),
})

try {
  await mcp.ensure()
  out.init = 'ok'
  out.tools = mcp.tools.length
  out.allowlist = MCP_TOOL_ALLOWLIST.split(',').length

  const t0 = Date.now()
  const raw = await mcp.call('bili_search', { keyword, num: 5, order: 'totalrank' })
  out.ms = Date.now() - t0
  out.rawType = typeof raw
  out.raw = raw

  // 顺手统计一下形态，方便判断字段名对不对
  const obj = typeof raw === 'string' ? safeParse(raw) : raw
  if (obj && typeof obj === 'object') {
    out.keys = Object.keys(obj)
    const list = obj.videos ?? obj.data ?? obj.results ?? obj.list
    if (Array.isArray(list)) {
      out.count = list.length
      out.firstItemKeys = list[0] ? Object.keys(list[0]) : []
      out.first = list[0] ?? null
    }
  }
} catch (e) {
  out.error = `${e?.name ?? 'Error'}: ${e?.message ?? e}`
  out.stderr = mcp.stderr?.slice(-1500)
} finally {
  mcp.close()
}

function safeParse(s) {
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}

console.log(JSON.stringify(out, null, 2))
process.exit(0)
