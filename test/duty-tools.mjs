import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DUTY_READ_TOOLS, DUTY_TRANSCRIBE_TOOLS, dutyMcpTools, dutyMcpToolsCsv } from '../lib/duty-tools.mjs'
import { buildOverlay } from '../lib/duty-profile.mjs'

const WRITE_TOOLS = [
  'bili_reply', 'bili_del_reply', 'bili_like_comment', 'bili_user_follow', 'bili_triple',
  'bili_send_dynamic', 'bili_send_opus', 'bili_upload_video', 'bili_upload_video_multi',
  'bili_send_message', 'bili_fav_deal', 'bili_fav_create',
]

test('默认（无 autoComment）：只给只读 + 转写，写工具一个都不下发', () => {
  const list = dutyMcpTools({})
  for (const t of WRITE_TOOLS) assert.ok(!list.includes(t), '不该给写工具 ' + t)
  for (const t of DUTY_READ_TOOLS) assert.ok(list.includes(t), t)
  for (const t of DUTY_TRANSCRIBE_TOOLS) assert.ok(list.includes(t), t)
})

test('只读白名单全是 vendor mcp_server.py 真注册的函数', () => {
  const py = readFileSync(new URL('../vendor/bilibili-mcp/mcp_server.py', import.meta.url), 'utf8')
  for (const t of DUTY_READ_TOOLS) {
    assert.match(py, new RegExp('(?:async )?def ' + t + '\\('), t)
  }
})

test('asrInstalled:false → 不给转写三件', () => {
  const list = dutyMcpTools({ asrInstalled: false })
  for (const t of DUTY_TRANSCRIBE_TOOLS) assert.ok(!list.includes(t), t)
})

test('autoComment:true（非 dmOnly）→ 才给 bili_reply', () => {
  const list = dutyMcpTools({ autoComment: true })
  assert.ok(list.includes('bili_reply'))
  assert.ok(!list.includes('bili_triple'))
  // dmMode only 时不给回复
  assert.ok(!dutyMcpTools({ autoComment: true, dmMode: 'only' }).includes('bili_reply'))
  // 非 true 一律不给
  assert.ok(!dutyMcpTools({ autoComment: 'true' }).includes('bili_reply'))
})

test('dutyMcpToolsCsv 逗号串与数组一致且无重复', () => {
  const list = dutyMcpTools({ autoComment: true })
  assert.equal(new Set(list).size, list.length)
  assert.equal(dutyMcpToolsCsv({ autoComment: true }), list.join(','))
})

test('overlay：envTools 写进 BILI_MCP_TOOLS', () => {
  const yml = buildOverlay({ mcp: { pythonPath: 'C:\\py\\python.exe', script: 'mcp_server.py', envTools: dutyMcpTools({}) } })
  assert.match(yml, /BILI_MCP_TOOLS: '[^']*bili_search[^']*'/)
  assert.ok(!yml.includes('bili_triple'))
})

test('接线：index.js dutyPrepare 的 mcp 带 envTools: dutyMcpTools(cfg)', () => {
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(src, /import \{ dutyMcpTools \} from '\.\/lib\/duty-tools\.mjs'/)
  assert.match(src, /mcp: mcpScript \? \{ pythonPath: process\.env\.BILI_PYTHON \|\| 'python', script: mcpScript, envTools: dutyMcpTools\(cfg\) \}/)
})
