// 本机文件同链（矩阵 :169）— transcribeLocal 单测
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transcribeLocal } from '../lib/asr.mjs'

const src = readFileSync(new URL('../lib/asr.mjs', import.meta.url), 'utf8')
const idx = readFileSync(new URL('../index.js', import.meta.url), 'utf8')

test('空 file → 明确报缺参数', async () => {
  const r = await transcribeLocal('')
  assert.equal(r.ok, false)
  assert.match(r.error, /缺 file/)
})

test('不存在的文件 → 明确报本机文件不存在', async () => {
  const r = await transcribeLocal('Z:/definitely/not/here-xyz.mp4')
  assert.equal(r.ok, false)
  assert.match(r.error, /本机文件不存在/)
})

test('目录不是文件 → 拒绝', async () => {
  const r = await transcribeLocal(process.cwd())
  assert.equal(r.ok, false)
  assert.match(r.error, /不是文件/)
})

test('非媒体文件走完链路后 ok:false（不抛异常）', async () => {
  const r = await transcribeLocal(new URL('../package.json', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
  assert.equal(r.ok, false)
  assert.ok(typeof r.error === 'string' && r.error.length > 0)
})

test('lib/asr.mjs 导出 transcribeLocal', () => {
  assert.match(src, /export async function transcribeLocal\(/)
})

test('transcribeLocal 不下载、不调必剪（本机文件直接转）', () => {
  const body = src.slice(src.indexOf('export async function transcribeLocal'))
  assert.ok(!body.includes('download(bvid'), '不得下载')
  assert.ok(!body.includes('transcribeByBcut'), '不得走必剪（要 bvid）')
  assert.ok(body.includes('vendorTranscribe'), 'A 路远程 ASR 仍在')
})

test('transcribeLocal 受同一套闸：canRunAsr + 每日熔断 quota', () => {
  const body = src.slice(src.indexOf('export async function transcribeLocal'))
  assert.ok(body.includes('canRunAsr(durSec'), '时长/内存闸')
  assert.ok(body.includes('quota.check(asrPerDay)'), '每日熔断')
  assert.ok(body.includes('quota.record(1)'), '真跑后记账')
})

test('transcribeLocal 返回值带 file 字段（api/local/失败三路都有）', () => {
  const body = src.slice(src.indexOf('export async function transcribeLocal'))
  const hits = body.match(/file: f/g) || []
  assert.ok(hits.length >= 5, `file: f 出现 ${hits.length} 次，应覆盖各返回点`)
})

test('index.js 接线：import transcribeLocal 并别名 asrTranscribeLocal', () => {
  assert.match(idx, /transcribeLocal as asrTranscribeLocal.*from '\.\/lib\/asr\.mjs'/)
})

test('index.js bili_asr 参数表含 file 说明', () => {
  const seg = idx.slice(idx.indexOf("name: 'bili_asr'"), idx.indexOf("name: 'bili_asr'") + 1200)
  assert.ok(seg.includes('file: { type:'), '参数表含 file')
  assert.ok(seg.includes('本机音视频文件路径'), 'file 描述写清楚')
})

test('index.js bili_asr execute 先判 file 再走 bvid（不看缓存/不下载）', () => {
  const seg = idx.slice(idx.indexOf("name: 'bili_asr'"))
  const execPos = seg.indexOf('async execute(args)')
  const filePos = seg.indexOf("const file = String(args.file ?? '').trim()", execPos)
  const branchPos = seg.indexOf('if (file) {', execPos)
  const bvidPos = seg.indexOf("const bvid = String(args.bvid ?? '')", filePos)
  assert.ok(filePos > execPos && branchPos > filePos && bvidPos > branchPos, 'file 分支在 bvid 前')
  assert.ok(seg.slice(filePos, bvidPos).includes('asrTranscribeLocal(file'), '调 transcribeLocal')
  assert.ok(seg.slice(filePos, bvidPos).includes('asrQuota'), '带每日熔断账本')
})
