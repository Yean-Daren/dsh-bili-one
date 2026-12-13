// B 路 ASR 设备/模型透传回归。
// 命中过的真 bug：lib/asr.mjs 的 run(py, [...]) 既不传 --model 也不传 --device，
// 于是 BILI_ASR_MODEL 只影响 asrReady() 的缓存检查、实际仍跑脚本默认 small；device 永远 auto，
// 有 GPU 也静默回落 CPU 且返回体看不出跑了哪条路。这里钉死三件事。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { asrReady } from '../lib/asr.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = readFileSync(join(HERE, '..', 'lib', 'asr.mjs'), 'utf8')

test('python 命令行真带 --model 与 --device', () => {
  const call = SRC.match(/run\(py, \[([^\]]+)\]/)
  assert.ok(call, '找不到 run(py, [...]) 调用')
  const args = call[1]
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
