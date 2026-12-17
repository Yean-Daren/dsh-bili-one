/**
 * bili_user_follow（关注/取关用户）测试：接线 + 源码闸门断言。
 * 背景：2026-12-16 补格（关注链写操作，接在 bili_followings 读格之后）。
 * 写操作：必须过 write-guard（WRITE_TOOLS + relation 通道 + follow 限流桶），
 * vendor Python 侧走原生 /x/relation/modify（csrf=bili_jct，act=1 关注 / 2 取关）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WRITE_TOOLS, CHANNELS, CHANNEL_KINDS, channelOf, auditChannels } from '../lib/write-guard.mjs'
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

const toolSeg = () => {
  const i = INDEX.indexOf("name: 'bili_user_follow'")
  return INDEX.slice(i, INDEX.indexOf('  })', i))
}

test('write-guard：bili_user_follow 在写名单且归 relation 通道，通道审计干净', () => {
  assert.ok(WRITE_TOOLS.has('bili_user_follow'))
  assert.equal(CHANNELS.bili_user_follow, 'relation')
  assert.ok(CHANNEL_KINDS.has('relation'))
  assert.equal(channelOf('bili_user_follow'), 'relation')
  assert.doesNotThrow(() => auditChannels())
})

test('限流：有 follow 桶（10 秒 / 20 次每小时）且 index 里 bili_user_follow 映射到 follow', () => {
  assert.ok(Array.isArray(LIMITS.follow), 'LIMITS.follow 应存在')
  assert.deepEqual(LIMITS.follow, [10, 20])
  assert.match(INDEX, /bili_user_follow:\s*'follow',/)
})

test('index.js：注册 bili_user_follow；先 requireReason、再 call(写闸 kind=follow)', () => {
  const seg = toolSeg()
  assert.ok(seg.length > 0)
  const iReg = INDEX.indexOf("name: 'bili_user_follow'")
  const s = INDEX.slice(iReg, iReg + 3000)
  const iReason = s.indexOf("requireReason('bili_user_follow'")
  const iCall = s.indexOf("call('bili_user_follow'")
  assert.ok(iReason > 0 && iCall > iReason, 'requireReason 必须在 call 之前')
  assert.match(s, /call\('bili_user_follow',\s*\{\s*uid:\s*String\(uid\),\s*action\s*\},\s*\{\s*write:\s*true,\s*kind:\s*'follow'\s*\}\)/)
  assert.match(s, /enum:\s*\['follow',\s*'unfollow'\]/)
  assert.match(s, /const action = args\.action === 'unfollow' \? 'unfollow' : 'follow'/)
})

test('index.js：uid 走 asId（字符串）且必须是纯数字；mid 作为别名', () => {
  const seg = toolSeg()
  assert.match(seg, /const uid = asId\(args\.uid \?\? args\.mid\)/)
  assert.ok(seg.includes('\\d+$/'))
  assert.match(seg, /uid 的别名/)
})

test('vendor Python：bili_user_follow 带 @tool()，直连 /x/relation/modify，csrf 用 bili_jct', () => {
  const iFn = PY.indexOf('async def bili_user_follow')
  assert.ok(iFn > 0, 'vendor 应有 bili_user_follow')
  const before = PY.slice(Math.max(0, iFn - 200), iFn)
  assert.match(before, /@tool\(\)/)
  const seg = PY.slice(iFn, PY.indexOf('@tool()', iFn + 10))
  assert.match(seg, /https:\/\/api\.bilibili\.com\/x\/relation\/modify/)
  assert.match(seg, /"csrf": cred\.bili_jct or ""/)
  assert.match(seg, /"act": 1 if act == "follow" else 2/)
  assert.match(seg, /"re_src": 11/)
})

test('vendor Python：uid 按字符串发送（不 int 截断），action 非法拒绝，不能关注自己', () => {
  const iFn = PY.indexOf('async def bili_user_follow')
  const seg = PY.slice(iFn, PY.indexOf('@tool()', iFn + 10))
  assert.match(seg, /uid_s = str\(uid or ""\)\.strip\(\)/)
  assert.match(seg, /"fid": uid_s/)
  assert.doesNotMatch(seg, /"fid": int\(uid\)/)
  assert.match(seg, /if act not in \("follow", "unfollow"\)/)
  assert.match(seg, /不能关注\/取关自己/)
  assert.match(seg, /code.*-101/)
})

test('vendor 补丁清单记录⑭（重 vendor 时补回）', () => {
  assert.match(PY, /⑭ `bili_user_follow`/)
})

test('白名单提取正则能抓到 bili_user_follow（mcp.mjs 的 allowlistFor 同款正则）', () => {
  const names = [...PY.matchAll(/^(?:async )?def (bili_\w+)\s*\(/gm)].map((m) => m[1])
  assert.ok(names.includes('bili_user_follow'))
})

test('盒子/探活/smoke 同步：groups 有 user_follow，probe 有 skip 项，smoke 84 且 must 含 user_follow', () => {
  assert.match(GROUPS, /user_follow:\s*\['write',/)
  assert.ok(PROBE.includes("{ op: 'user_follow', args: {}, mode: 'skip', why: '真关注/取关用户（写操作）' }"))
  assert.match(SMOKE, /if \(ops\.length !== \d+\)/)
  assert.match(SMOKE, /'user_follow'/)
})

test('写通道：relation 通道只有这一格；写名单现 17 条', () => {
  const inRel = [...WRITE_TOOLS].filter((t) => CHANNELS[t] === 'relation')
  assert.deepEqual(inRel, ['bili_user_follow'])
  assert.equal(WRITE_TOOLS.size, 17)
  assert.match(GUARD, /bili_user_follow: 'relation'/)
})
