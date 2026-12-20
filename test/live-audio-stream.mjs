// 矩阵 :357「ASR 结果独立材料流 audio.jsonl（脱离陪聊独立存在）」——假欠账改判（能力在 vendor python + JS 已接线）：
// 钉死 live_audio.py 独立写 audio.jsonl（+ archive 全文、keep 秒剪枝）、live_mcp 单独拉起它（不依赖 watch/陪聊）、
// 读取面（snapshot/transcript）与 JS 侧 LIVE_TOOLS / index.js / 写闸的接线。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('live_audio.py：独立 worker 写 live-chat/<房间>/audio.jsonl（带 ts/end/dur/text/engine）', () => {
  const src = read('../vendor/bili-live/live_audio.py')
  assert.match(src, /jsonl_path = d \/ "audio\.jsonl"/)
  const at = src.indexOf('full_rec = {**timing')
  assert.ok(at > 0, '缺 full_rec 构造')
  const seg = src.slice(at, at + 1400)
  assert.match(seg, /archive\.write\("audio", full_rec\)/)
  assert.match(seg, /output|rec = \{/ )
  assert.match(seg, /"ts": timing\["capture_start"\]/)
  assert.match(seg, /"end": timing\["capture_end"\]/)
  assert.match(seg, /"dur": window/)
  assert.match(seg, /"text": text\[:400\]/)
  assert.match(seg, /"text_truncated": len\(text\) > 400/)
  assert.match(seg, /append_line\(jsonl_path, rec\)/)
  assert.match(seg, /status\["segments"\] \+= 1/)
  assert.match(seg, /trim\(jsonl_path, keep\)/)
})

test('live_audio.py：audio.jsonl 是短期缓存（keep 秒剪枝），全文进 archive 不裁剪', () => {
  const src = read('../vendor/bili-live/live_audio.py')
  assert.match(src, /keep = max\(60\.0, float\(args\.keep\)\)/)
  assert.match(src, /def trim\(path, keep_seconds\)|def trim\(/ , '缺 trim 函数')
  assert.match(src, /完整文本追加 archive|<北京时间日期>\/audio-|不自动裁剪/)
  assert.match(src, /archive = TextArchive\(d, args\.room, "audio"\)/)
})

test('live_audio.py 不依赖陪聊/弹幕 worker：仅凭 --room/--dir 参数独立运行', () => {
  const src = read('../vendor/bili-live/live_audio.py')
  assert.match(src, /ap\.add_argument\("--room"/)
  assert.match(src, /ap\.add_argument\("--dir"/)
  assert.match(src, /acquire_worker_lock\(d, "audio"\)/)
  // 不 import 陪聊 worker、不调用弹幕发送逻辑（注释里提到“和 live_chat_worker.py 一致”不算依赖）
  assert.ok(!/^\s*(import|from)\s+live_chat_worker/m.test(src), 'audio worker 不应 import chat worker')
  assert.ok(!/send_danmaku|send_msg\s*\(/.test(src), 'audio worker 不应发送弹幕')
})

test('live_mcp.py：bili_live_audio_start 单独 Popen 拉起 live_audio.py（音频路与弹幕 watch 路各自独立）', () => {
  const src = read('../vendor/bili-live/live_mcp.py')
  assert.match(src, /AUDIO_SCRIPT = Path\(os\.environ\.get\("DSH_BILI_LIVE_AUDIO"\) or \(SCRIPT_DIR \/ "live_audio\.py"\)\)/)
  const at = src.indexOf('async def bili_live_audio_start(')
  assert.ok(at > 0)
  const seg = src.slice(at, at + 5000)
  assert.match(seg, /cmd = \[/)
  assert.match(seg, /str\(AUDIO_SCRIPT\)/)
  assert.match(seg, /subprocess\.Popen/)
  assert.match(seg, /"--room", str\(rid\)/)
  assert.match(seg, /"--dir", str\(d\)/)
  assert.match(seg, /"--keep", str\(float\(keep\)\)/)
  assert.match(seg, /两条独立的路，可以同时开/)
  assert.ok(!/WORKER_SCRIPT/.test(seg), 'audio_start 不应走弹幕 worker 脚本')
})

test('live_mcp.py：写入 keep 默认 300、audio_start 写闸前有放行检查、状态/转录读 audio.jsonl', () => {
  const src = read('../vendor/bili-live/live_mcp.py')
  const st = src.indexOf('async def bili_live_audio_start(')
  const seg = src.slice(st, st + 2600)
  assert.match(seg, /keep: float = 300\.0/)
  assert.match(seg, /denied = await _allow_check\(rid\)/)
  const snap = src.indexOf('def _audio_snapshot(')
  assert.ok(snap > 0)
  const s2 = src.slice(snap, snap + 900)
  assert.match(s2, /_tail_lines\(d \/ "audio\.jsonl", 5\)/)
  const tr = src.indexOf('async def bili_live_transcript(')
  assert.ok(tr > 0)
  const s3 = src.slice(tr, tr + 1200)
  assert.match(s3, /_tail_lines\(d \/ "audio\.jsonl", n\)/)
  assert.match(s3, /"lines": recs/)
})

test('live_chat_worker.py 的陪聊只是消费方：_recent_transcript 读 audio.jsonl 尾部（生产不依赖陪聊）', () => {
  const src = read('../vendor/bili-live/live_chat_worker.py')
  const at = src.indexOf('def _recent_transcript(')
  assert.ok(at > 0)
  const seg = src.slice(at, at + 1200)
  assert.match(seg, /path = os\.path\.join\(d, "audio\.jsonl"\)/)
  assert.match(seg, /rec\.get\("text"\)/)
})

test('lib/live-mcp.mjs LIVE_TOOLS 暴露 audio_start/stop/status + transcript', () => {
  const src = read('../lib/live-mcp.mjs')
  for (const n of ['bili_live_audio_start', 'bili_live_audio_stop', 'bili_live_audio_status', 'bili_live_transcript']) {
    assert.match(src, new RegExp(`'${n}'`))
  }
})

test('index.js 注册 audio_start/stop/status + transcript，成对 liveCall 透传，start/stop 标 write: true', () => {
  const src = read('../index.js')
  assert.match(src, /name: 'bili_live_audio_start'/)
  assert.match(src, /liveCall\('bili_live_audio_start'/)
  assert.match(src, /name: 'bili_live_audio_stop'/)
  assert.match(src, /liveCall\('bili_live_audio_stop'[^\n]*\{ write: true \}/)
  assert.match(src, /name: 'bili_live_audio_status'/)
  assert.match(src, /liveCall\('bili_live_audio_status'/)
  assert.match(src, /name: 'bili_live_transcript'/)
  assert.match(src, /liveCall\('bili_live_transcript'/)
  const i = src.indexOf("name: 'bili_live_audio_start'")
  assert.match(src.slice(i, i + 1600), /liveCall\('bili_live_audio_start'[\s\S]*?\{ write: true \}/)
})

test('写闸名单：bili_live_audio_start / stop 在 write-guard 的 WRITE_TOOLS 里（真发请求前过闸）', () => {
  const g = read('../lib/write-guard.mjs')
  assert.match(g, /'bili_live_audio_start'/)
  assert.match(g, /'bili_live_audio_stop'/)
})
