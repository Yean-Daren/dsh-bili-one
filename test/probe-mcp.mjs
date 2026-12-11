// 直连 MCP 子进程探活：不经过 DSH，验证 Python 侧能不能起来、工具能不能列、调用能不能通
import { McpClient } from '../lib/mcp.mjs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const HOME = process.env.BILI_ONE_HOME || join(homedir(), '.dsh', 'bili-one')
const PY = join(HOME, '.venv/Scripts/python.exe')

const c = new McpClient({ pythonPath: PY, homeDir: HOME })
const out = {}
try {
  await c.ensure()
  out.init = 'ok'
  out.tools = (c.tools || []).length
  out.toolNames = (c.tools || []).map((t) => t.name).sort()
  const r = await c.call('bili_check_credential', {})
  out.check = typeof r === 'string' ? r.slice(0, 400) : r
} catch (e) {
  out.error = e?.message ?? String(e)
  out.stack = String(e?.stack ?? '').split('\n').slice(0, 6).join('\n')
} finally {
  try {
    await c.close?.()
  } catch {}
}
console.log(JSON.stringify(out, null, 2))
process.exit(0)
