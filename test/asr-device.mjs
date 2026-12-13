// B 路 ASR 设备/模型透传回归。
// 命中过的真 bug：lib/asr.mjs 的 run(py, [...]) 既不传 --model 也不传 --device，
// 于是 BILI_ASR_MODEL 只影响 asrReady() 的缓存检查、实际仍跑脚本默认 small；device 永远 auto，
// 有 GPU 也静默回落 CPU 且返回体看不出跑了哪条路。这里钉死三件事。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { asrReady, asrReadyDeep, probeGpu } from '../lib/asr.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = readFileSync(join(HERE, '..', 'lib', 'asr.mjs'), 'utf8')

test('python 命令行真带 --model 与 --device', () => {
  // 文件里有多处 run(py, [...])：probeGpu 的 --probe-gpu 也在这里。只认带 --model 的那个（转写）。
  const calls = [...SRC.matchAll(/run\(py, \[([^\]]+)\]/g)].map((m) => m[1])
  const args = calls.find((a) => a.includes("'--model'"))
  assert.ok(args, `找不到带 --model 的 run(py, [...])，现有 ${calls.length} 处：${JSON.stringify(calls)}`)
  assert.match(args, /'--model', model/, 'run 的 args 里没有 --model')
  assert.match(args, /'--device', device/, 'run 的 args 里没有 --device')
})

test('transcribe 作用域内确有 model/device 定义（否则命令行会 ReferenceError）', () => {
  const i = SRC.indexOf('export async function transcribe')
  assert.ok(i > 0)
  const body = SRC.slice(i)
  assert.match(body, /const model = process\.env\.BILI_ASR_MODEL \|\| 'small'/)
  assert.match(body, /const device = process\.env\.BILI_ASR_DEVICE \|\| 'auto'/)
})

test('asrReady() 返回 device 字段（状态里能看见设备配置）', () => {
  const r = asrReady()
  assert.equal(typeof r.device, 'string')
  assert.ok(r.device.length > 0, 'device 不能为空')
})

test('BILI_ASR_DEVICE 覆盖生效', () => {
  const old = process.env.BILI_ASR_DEVICE
  try {
    process.env.BILI_ASR_DEVICE = 'cpu'
    assert.equal(asrReady().device, 'cpu')
    process.env.BILI_ASR_DEVICE = 'cuda'
    assert.equal(asrReady().device, 'cuda')
  } finally {
    if (old === undefined) delete process.env.BILI_ASR_DEVICE
    else process.env.BILI_ASR_DEVICE = old
  }
})

test('asrReadyDeep() 报出实际会走哪条设备（device 只报 env 的 auto，看不出真相）', async () => {
  const r = await asrReadyDeep()
  assert.equal(typeof r.gpu?.ok, 'boolean', 'gpu 探针必须返回布尔 ok')
  assert.match(String(r.willUse), /cuda|cpu/, `willUse 应为 cuda 或 cpu，实际 ${r.willUse}`)
  assert.equal(r.device, process.env.BILI_ASR_DEVICE || 'auto', 'device 仍照实反映 env')
  if (r.device === 'cpu') assert.equal(r.willUse, 'cpu', 'BILI_ASR_DEVICE=cpu 时不该声称走 cuda')
})

test('GPU 探针在同一进程里只跑一次（缓存，不是每次都 spawn python）', async () => {
  const a = await probeGpu()
  const t0 = Date.now()
  const b = await probeGpu()
  const dt = Date.now() - t0
  assert.deepEqual(a, b)
  assert.ok(dt < 50, `第二次探针应命中缓存（${dt}ms 太慢，说明每次都 spawn）`)
})

test('产品真的用了深探测：bili_asr_ready 的 op 调 asrReadyDeep()', () => {
  const idx = readFileSync(join(HERE, '..', 'index.js'), 'utf8')
  assert.ok(idx.includes('asrReadyDeep()'), 'index.js 没调 asrReadyDeep()——op 还在报 env 值')
  assert.ok(!idx.includes('return asrReady()'), 'index.js 里仍残留裸 asrReady() 调用，深探测会被绕过')
})
