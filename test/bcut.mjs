// test/bcut.mjs —— 必剪 AI 字幕（lib/bcut.mjs）的回归
// 全部用注入 fetchImpl 的假响应，不出网；另加接线断言（产品真正调到了 bcut）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseBcutResult, bcutTranscribe } from '../lib/bcut.mjs'

const json = (o) => ({ json: async () => o })
const AUDIO = 'https://upos-sz-mirror.bilivideo.com/x.m4s?expire=123'

test('parseBcutResult: JSON 字符串 utterances → segments（毫秒转秒，两位小数）', () => {
  const raw = JSON.stringify({
    utterances: [
      { start_time: 1234, end_time: 5678, transcript: '你好' },
      { start_time: 6000, end_time: 9000, transcript: '世界' },
    ],
  })
  const r = parseBcutResult(raw)
  assert.equal(r.text, '你好世界')
  assert.equal(r.segments.length, 2)
  assert.deepEqual(r.segments[0], { start: 1.23, end: 5.68, text: '你好' })
  assert.deepEqual(r.segments[1], { start: 6, end: 9, text: '世界' })
})

test('parseBcutResult: 空段/坏 JSON/缺字段 → 空结果不抛错', () => {
  assert.deepEqual(parseBcutResult('not json'), { text: '', segments: [] })
  assert.deepEqual(parseBcutResult(null), { text: '', segments: [] })
  assert.deepEqual(parseBcutResult({ utterances: [{ transcript: '   ' }] }), { text: '', segments: [] })
})

test('bcutTranscribe: 建任务 → 轮询 state 1 → 4 → 成功', async () => {
  const calls = []
  let polls = 0
  const fakeFetch = async (url, init) => {
    calls.push({ url, init })
    if (String(url).endsWith('/task')) return json({ code: 0, data: { task_id: 'T1' } })
    polls++
    if (polls === 1) return json({ code: 0, data: { state: 2 } })
    return json({ code: 0, data: { state: 4, result: JSON.stringify({ utterances: [{ start_time: 1000, end_time: 2000, transcript: '测试' }] }) } })
  }
  const r = await bcutTranscribe(AUDIO, { fetchImpl: fakeFetch, pollMs: 1, maxPolls: 5 })
  assert.equal(r.ok, true)
  assert.equal(r.source, 'bcut-asr')
  assert.equal(r.text, '测试')
  assert.equal(r.n, 1)
  assert.equal(r.taskId, 'T1')
  assert.equal(calls[0].init.method, 'POST')
  assert.deepEqual(JSON.parse(calls[0].init.body), { resource: AUDIO, model_id: '8' })
  assert.match(calls[1].url, /task\/result\?model_id=8&task_id=T1$/)
})

test('bcutTranscribe: 非 http 的 audioUrl → 不发请求直接失败', async () => {
  let called = 0
  const r = await bcutTranscribe('file:///etc/x', { fetchImpl: async () => { called++; return json({}) } })
  assert.equal(r.ok, false)
  assert.equal(called, 0)
})

test('bcutTranscribe: 建任务失败（code≠0）→ 失败带上 code', async () => {
  const r = await bcutTranscribe(AUDIO, {
    fetchImpl: async () => json({ code: -101, message: '账号未登录' }),
    pollMs: 1, maxPolls: 1,
  })
  assert.equal(r.ok, false)
  assert.match(r.why, /code=-101/)
})

test('bcutTranscribe: state=3 → 失败带 remark', async () => {
  const r = await bcutTranscribe(AUDIO, {
    fetchImpl: async (url) => String(url).endsWith('/task')
      ? json({ code: 0, data: { task_id: 'T2' } })
      : json({ code: 0, data: { state: 3, remark: '音频解析失败' } }),
    pollMs: 1, maxPolls: 3,
  })
  assert.equal(r.ok, false)
  assert.match(r.why, /音频解析失败/)
})

test('bcutTranscribe: 轮询始终未到 4 → 超时失败', async () => {
  const r = await bcutTranscribe(AUDIO, {
    fetchImpl: async (url) => String(url).endsWith('/task')
      ? json({ code: 0, data: { task_id: 'T3' } })
      : json({ code: 0, data: { state: 1 } }),
    pollMs: 1, maxPolls: 3, timeoutMs: 10_000,
  })
  assert.equal(r.ok, false)
  assert.match(r.why, /未完成/)
})

test('bcutTranscribe: state=4 但 utterances 空 → 失败', async () => {
  const r = await bcutTranscribe(AUDIO, {
    fetchImpl: async (url) => String(url).endsWith('/task')
      ? json({ code: 0, data: { task_id: 'T4' } })
      : json({ code: 0, data: { state: 4, result: '{"utterances":[]}' } }),
    pollMs: 1, maxPolls: 3,
  })
  assert.equal(r.ok, false)
  assert.match(r.why, /空结果/)
})

test('bcutTranscribe: fetch 抛错 → 失败带异常摘要', async () => {
  const r = await bcutTranscribe(AUDIO, {
    fetchImpl: async () => { throw new Error('ECONNRESET') },
    pollMs: 1, maxPolls: 1,
  })
  assert.equal(r.ok, false)
  assert.match(r.why, /ECONNRESET/)
})

test('接线断言：asr.mjs C 路接了 bcut、index.js 有 source=bcut 强制入口', () => {
  const asr = readFileSync(new URL('../lib/asr.mjs', import.meta.url), 'utf8')
  const idx = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(asr, /from '\.\/bcut\.mjs'/)
  assert.match(asr, /export async function transcribeByBcut/)
  assert.match(asr, /transcribeByBcut\(bvid\)/)
  assert.match(idx, /import \{[^}]*transcribeByBcut[^}]*\} from '\.\/lib\/asr\.mjs'/)
  assert.match(idx, /forceBcut/)
  assert.match(idx, /source:\s*\{\s*type:\s*'string'/)
})
