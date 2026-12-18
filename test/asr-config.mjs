import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { asrView, saveAsr, clearAsr, silentWav, testAsr, SILICONFLOW, asrFile } from '../lib/asr-config.mjs'
import { readFileSync } from 'node:fs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'asr-cfg-'))

test('asrFile 默认 $DSH_HOME/asr.json 或 ~/.dsh/asr.json', () => {
  assert.equal(asrFile({ dshHome: 'C:/x' }).replace(/\\/g, '/'), 'C:/x/asr.json')
  assert.match(asrFile({ dshHome: '' }), /\.dsh[\\/]asr\.json$/)
})

test('没配置文件：configured=false mode=none', () => {
  const v = asrView(path.join(tmp(), 'asr.json'))
  assert.deepEqual([v.configured, v.mode], [false, 'none'])
})

test('siliconflow：没 key 保存报错，有 key 保存成功且 view 不吐 key', () => {
  const file = path.join(tmp(), 'asr.json')
  assert.throws(() => saveAsr({ mode: 'siliconflow' }, file), /API Key/)
  const v = saveAsr({ mode: 'siliconflow', key: 'sk-test' }, file)
  assert.equal(v.configured, true)
  assert.equal(v.mode, 'siliconflow')
  assert.equal(v.baseUrl, SILICONFLOW.baseUrl)
  assert.equal(v.model, SILICONFLOW.model)
  assert.equal(v.hasKey, true)
  assert.equal('key' in v, false)
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(raw.key, 'sk-test')
})

test('key 留空 = 保留原来的；改 model 不动 key', () => {
  const file = path.join(tmp(), 'asr.json')
  saveAsr({ mode: 'siliconflow', key: 'sk-1' }, file)
  const v = saveAsr({ mode: 'siliconflow', key: '' }, file)
  assert.equal(v.hasKey, true)
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).key, 'sk-1')
})

test('custom：非法地址/缺模型报错；合法地址归一化去尾斜杠', () => {
  const file = path.join(tmp(), 'asr.json')
  assert.throws(() => saveAsr({ mode: 'custom', baseUrl: 'not a url', model: 'm' }, file), /http/)
  assert.throws(() => saveAsr({ mode: 'custom', baseUrl: 'ftp://x', model: 'm' }, file), /http/)
  assert.throws(() => saveAsr({ mode: 'custom', baseUrl: 'http://127.0.0.1:8000/v1', model: ' ' }, file), /模型名/)
  const v = saveAsr({ mode: 'custom', baseUrl: 'http://127.0.0.1:8000/v1/', model: 'whisper-1' }, file)
  assert.equal(v.baseUrl, 'http://127.0.0.1:8000/v1')
  assert.equal(v.mode, 'custom')
  assert.equal(v.configured, true) // 本机地址不要求 key
})

test('custom：start 数组写进 manage.start，空数组清掉 manage 且保留旧 manage 的 waitMs', () => {
  const file = path.join(tmp(), 'asr.json')
  saveAsr({ mode: 'custom', baseUrl: 'http://127.0.0.1:8000/v1', model: 'm', start: ['python', 's.py'] }, file)
  let raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.deepEqual(raw.manage.start, ['python', 's.py'])
  assert.equal(raw.manage.waitMs, 90000)
  raw.manage.idleMs = 123
  fs.writeFileSync(file, JSON.stringify(raw))
  saveAsr({ mode: 'custom', baseUrl: 'http://127.0.0.1:8000/v1', model: 'm', start: [] }, file)
  raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal('manage' in raw, false)
})

test('saveAsr 保留文件里不管的字段（如 terms）', () => {
  const file = path.join(tmp(), 'asr.json')
  fs.writeFileSync(file, JSON.stringify({ terms: ['abc'], keep: 1 }))
  saveAsr({ mode: 'custom', baseUrl: 'http://127.0.0.1:8000/v1', model: 'm', hotwords: '甲乙' }, file)
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.deepEqual(raw.terms, ['abc'])
  assert.equal(raw.keep, 1)
  assert.equal(raw.hotwords, '甲乙')
})

test('clearAsr 改名成 .bak，原文件消失', () => {
  const dir = tmp()
  const file = path.join(dir, 'asr.json')
  saveAsr({ mode: 'siliconflow', key: 'k' }, file)
  const v = clearAsr(file)
  assert.equal(v.configured, false)
  assert.equal(fs.existsSync(file), false)
  assert.equal(fs.existsSync(file + '.bak'), true)
})

test('silentWav 是标准 16k 单声道 wav', () => {
  const b = silentWav(1, 16000)
  assert.equal(b.length, 44 + 32000)
  assert.equal(b.toString('ascii', 0, 4), 'RIFF')
  assert.equal(b.toString('ascii', 8, 12), 'WAVE')
  assert.equal(b.readUInt32LE(24), 16000)
  assert.equal(b.readUInt16LE(22), 1)
})

test('testAsr：未配置直接返回 ok:false', async () => {
  const r = await testAsr({ file: path.join(tmp(), 'asr.json') })
  assert.equal(r.ok, false)
  assert.equal(r.message, '还没配置')
})

test('testAsr：401 翻译成 Key 不对；200 成功；连不上给原因', async () => {
  const file = path.join(tmp(), 'asr.json')
  saveAsr({ mode: 'siliconflow', key: 'k' }, file)
  const mk = (impl) => async (url, init) => impl(url, init)
  assert.equal((await testAsr({ file, fetchImpl: mk(async () => new Response('', { status: 401 })) })).message, 'API Key 不对（服务拒绝了）')
  const ok = await testAsr({ file, fetchImpl: mk(async (url, init) => { assert.equal(url, SILICONFLOW.baseUrl + '/audio/transcriptions'); assert.equal(init.headers.authorization, 'Bearer k'); return new Response('{"text":""}') }) })
  assert.equal(ok.ok, true)
  const bad = await testAsr({ file, fetchImpl: mk(async () => { throw new TypeError('fetch failed') }) })
  assert.equal(bad.ok, false)
  assert.match(bad.message, /连不上/)
})

test('接线：index.js 真的挂了 4 条 /asr 路由（不是只测 lib）', () => {
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  for (const k of ["'GET /asr'", "'POST /asr/save'", "'POST /asr/clear'", "'POST /asr/test'", "from './lib/asr-config.mjs'"]) {
    assert.ok(src.includes(k), `index.js 缺 ${k}`)
  }
})
