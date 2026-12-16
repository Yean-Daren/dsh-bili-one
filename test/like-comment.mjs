/**
 * bili_like_comment（评论点赞/取消）测试：接线 + 源码闸门断言。
 * 背景：2026-12-16 补格（市面横向 comment like）。
 * 写操作：必须过 write-guard（WRITE_TOOLS + comment 通道 + like 限流桶），
 * vendor Python 侧走原生 /x/v2/reply/action（csrf=bili_jct，action=1 赞 / 0 取消）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WRITE_TOOLS, CHANNELS, channelOf, auditChannels } from '../lib/write-guard.mjs'
import { LIMITS } from '../lib/ratelimit.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

const INDEX = read('index.js')
const PY = read('vendor/bilibili-mcp/mcp_server.py')
const GUARD = read('lib/write-guard.mjs')
const GROUPS = read('box/groups.mjs')
const PROBE = read('scripts/tool-probe.mjs')
const SMOKE = read('test/smoke.mjs')

test('write-guard：bili_like_comment 在写名单且归 comment 通道，通道审计干净', () => {
  assert.ok(WRITE_TOOLS.has('bili_like_comment'))
  assert.equal(CHANNELS.bili_like_comment, 'comment')
  assert.equal(channelOf('bili_like_comment'), 'comment')
  assert.doesNotThrow(() => auditChannels())
})

test('限流：有 like 桶（3 秒 / 120 次每小时）且 index 里 bili_like_comment 映射到 like', () => {
  assert.ok(Array.isArray(LIMITS.like), 'LIMITS.like 应存在')
  assert.deepEqual(LIMITS.like, [3, 120])
  assert.match(INDEX, /bili_like_comment:\s*'like',/)
})

test('index.js：注册 bili_like_comment；先 requireReason、再 call(写闸 kind=like)', () => {
  const iReg = INDEX.indexOf("name: 'bili_like_comment'")
  assert.ok(iReg > 0, '应注册 bili_like_comment')
  const seg = INDEX.slice(iReg, INDEX.indexOf('  })', iReg))
  const iReason = seg.indexOf("requireReason('bili_like_comment'")
  const iCall = seg.indexOf("call('bili_like_comment'")
  assert.ok(iReason > 0 && iCall > iReason, 'requireReason 必须在 call 之前')
  assert.match(seg, /call\('bili_like_comment',\s*\{\s*bvid,\s*rpid,\s*action\s*\},\s*\{\s*write:\s*true,\s*kind:\s*'like'\s*\}\)/)
  assert.match(seg, /enum:\s*\['like',\s*'unlike'\]/)
  assert.match(seg, /const action = args\.action === 'unlike' \? 'unlike' : 'like'/)
  assert.match(seg, /const bvid = String\(args\.bvid \?\? ''\)\.trim\(\)/)
})

test('index.js：rpid 走 asId（长 id 字符串不丢精度），空/0 拒绝', () => {
  const iReg = INDEX.indexOf("name: 'bili_like_comment'")
  const seg = INDEX.slice(iReg, INDEX.indexOf('  })', iReg))
  assert.match(seg, /const rpid = asId\(args\.rpid\)/)
  assert.match(seg, /if \(!bvid \|\| !rpid \|\| rpid === '0'\)/)
})

test('vendor Python：bili_like_comment 带 @tool()，直连 /x/v2/reply/action，csrf 用 bili_jct', () => {
  const iFn = PY.indexOf('async def bili_like_comment')
  assert.ok(iFn > 0, 'vendor 应有 bili_like_comment')
  const before = PY.slice(Math.max(0, iFn - 200), iFn)
  assert.match(before, /@tool\(\)/)
  const seg = PY.slice(iFn, PY.indexOf('@tool()', iFn + 10))
  assert.match(seg, /https:\/\/api\.bilibili\.com\/x\/v2\/reply\/action/)
  assert.match(seg, /"csrf": cred\.bili_jct or ""/)
  assert.match(seg, /bili_like_comment|bili_jct/)
})

test('vendor Python：rpid 原样按字符串发送（不 int() 截断），action 1/0 且非法值拒绝', () => {
  const iFn = PY.indexOf('async def bili_like_comment')
  const seg = PY.slice(iFn, PY.indexOf('@tool()', iFn + 10))
  assert.match(seg, /rpid_s = str\(rpid or ""\)\.strip\(\)/)
  assert.match(seg, /"rpid": rpid_s/)
  assert.doesNotMatch(seg, /"rpid": int\(rpid\)/)
  assert.match(seg, /"action": 1 if act == "like" else 0/)
  assert.match(seg, /if act not in \("like", "unlike"\)/)
})

test('vendor Python：bvid 纯数字走 aid2bvid，缺 bili_jct 明确报 -101', () => {
  const iFn = PY.indexOf('async def bili_like_comment')
  const seg = PY.slice(iFn, PY.indexOf('@tool()', iFn + 10))
  assert.match(seg, /if bvid\.isdigit\(\)/)
  assert.match(seg, /aid2bvid\(int\(bvid\)\)/)
  assert.match(seg, /code.*-101/)
})

test('白名单提取正则能抓到 bili_like_comment（mcp.mjs 的 allowlistFor 同款正则）', () => {
  const names = [...PY.matchAll(/^(?:async )?def (bili_\w+)\s*\(/gm)].map((m) => m[1])
  assert.ok(names.includes('bili_like_comment'))
})

test('盒子/探活/smoke 同步：groups 有 like_comment，probe 有 skip 项，smoke 83 且 must 含 like_comment', () => {
  assert.match(GROUPS, /like_comment:\s*\['write',/)
  assert.ok(PROBE.includes("{ op: 'like_comment', args: {}, mode: 'skip', why: '真给评论点赞/取消（写操作）' }"))
  const cnt = SMOKE.match(/if \(ops\.length !== (\d+)\)/)
  assert.ok(cnt && Number(cnt[1]) >= 83, 'smoke 格数下限 83')
  assert.match(SMOKE, /'like_comment'/)
})

test('写通道计数：comment 通道现有三格（reply / del_reply / like_comment）', () => {
  const inComment = [...WRITE_TOOLS].filter((t) => CHANNELS[t] === 'comment')
  assert.deepEqual(inComment.sort(), ['bili_del_reply', 'bili_like_comment', 'bili_reply', 'bili_triple'])
  assert.match(GUARD, /bili_like_comment: 'comment'/)
})
