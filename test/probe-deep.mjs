/**
 * 未登录下再探两个关键点：
 *   · bili_subtitle —— 刷站的核心（没字幕就跳过）
 *   · bili_comments —— 判断值不值得看
 * 跑法：node test/probe-deep.mjs [BV号]
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { McpClient } from '../lib/mcp.mjs'

const HOME = process.env.BILI_ONE_HOME || join(homedir(), '.dsh', 'bili-one')
const PY = `${HOME}/.venv/Scripts/python.exe`
const bvid = process.argv[2] || 'BV17LWq6cE53'

const out = { bvid, steps: [] }
const mcp = new McpClient({ pythonPath: PY, homeDir: HOME, log: (m) => out.steps.push(`log: ${m}`) })

async function probe(name, args) {
  const t0 = Date.now()
  try {
    const raw = await mcp.call(name, args)
    const text = typeof raw === 'string' ? raw : JSON.stringify(raw)
    return {
      ok: true,
      ms: Date.now() - t0,
      keys: raw && typeof raw === 'object' ? Object.keys(raw) : null,
      len: text.length,
      head: text.slice(0, 400),
    }
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, error: `${e?.message ?? e}`.slice(0, 600) }
  }
}

try {
  await mcp.ensure()
  out.tools = mcp.tools
  out.subtitle = await probe('bili_subtitle', { bvid })
  out.comments = await probe('bili_comments', { bvid, num: 3 })
  out.videoInfo = await probe('bili_video_info', { bvid })
} catch (e) {
  out.error = `${e?.name ?? 'Error'}: ${e?.message ?? e}`
  out.stderr = mcp.stderr?.slice(-1500)
} finally {
  mcp.close()
}

console.log(JSON.stringify(out, null, 2))
process.exit(0)
