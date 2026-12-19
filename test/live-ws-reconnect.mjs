// 矩阵 :355「WS 挂机听 + 退避重连（5s→60s 封顶）」——假欠账改判（能力在 vendor python，不在 JS）：
// 钉死 live_chat_worker.ws_task 的断线重连循环 + live_mcp 拉起 worker + index/live-mcp 的接线。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('live_chat_worker.py 有 ws_task 重连循环：dm.connect 失败/断开后不退，退避 5s→60s 封顶', () => {
  const src = read('../vendor/bili-live/live_chat_worker.py')
  const at = src.indexOf('async def ws_task():')
  assert.ok(at > 0, '缺 ws_task')
  const seg = src.slice(at, at + 1500)
  assert.match(seg, /while True:/)
  assert.match(seg, /await dm\.connect\(\)/)
  assert.match(seg, /attempt \+= 1/)
  assert.match(seg, /wait_s = min\(60, 5 \* attempt\)/)
  assert.match(seg, /await asyncio\.sleep\(wait_s\)/)
  assert.match(seg, /connect\(\) 一返回/)
  // 任务表里真的起了 ws_task
  assert.match(src, /asyncio\.create_task\(ws_task\(\)\)/)
})

test('live_mcp.py：WORKER_SCRIPT 指向 live_chat_worker.py，bili_live_watch_start 真拉起它', () => {
  const src = read('../vendor/bili-live/live_mcp.py')
  assert.match(src, /WORKER_SCRIPT = Path\(os\.environ\.get\("DSH_BILI_LIVE_WORKER"\) or \(SCRIPT_DIR \/ "live_chat_worker\.py"\)\)/)
  const i = src.indexOf('async def bili_live_watch_start(')
  assert.ok(i > 0)
  const seg = src.slice(i, i + 6000)
  assert.match(seg, /str\(WORKER_SCRIPT\)/)
  assert.match(seg, /subprocess|Popen|create_subprocess/)
})

test('lib/live-mcp.mjs LIVE_TOOLS 暴露 watch_start/stop/status', () => {
  const src = read('../lib/live-mcp.mjs')
  assert.match(src, /'bili_live_watch_start'/)
  assert.match(src, /'bili_live_watch_status'/)
  assert.match(src, /'bili_live_watch_stop'/)
})

test('index.js 注册 bili_live_watch_start 并 liveCall 透传', () => {
  const src = read('../index.js')
  assert.match(src, /name: 'bili_live_watch_start'/)
  assert.match(src, /liveCall\('bili_live_watch_start'/)
})
