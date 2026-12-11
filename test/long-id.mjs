// 长 ID 口径：asId/pickId 的行为 + 六处接线断言 + 三条真跑的往返。
//
// 来历（外部材料三条踩坑之三，@seiuna/dsh-bilibili-plugin docs/issues）：
//   B 站 rpid / oid / dynamic_id 有 20 位（例 90071992547409931234），
//   超 Number.MAX_SAFE_INTEGER 后 Number() 静默丢精度 → 拿到的是**另一个 ID**。
//   表现出来不是报错，是「明明发出去了，回读说没找到」——最难查的那类。
//   所以：一律字符串；number 只在安全整数范围内接受；`rpid_str` 永远优先。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { asId, pickId } from '../lib/id.mjs'
import { makeVerify } from '../lib/verify.mjs'
import { buildAxes } from '../lib/opinion-axes.mjs'
import { saveDraft, listDrafts } from '../lib/reply-draft.mjs'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const LONG = '90071992547409931234' // 20 位，真实存在的量级（seiuna 文档里的例子）
const SLEEP = 1
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

// ---------- A. 纯函数 ----------

test('asId: 20 位字符串原样保留，一位不差', () => {
  assert.equal(asId(LONG), LONG)
  assert.equal(asId(` ${LONG} `), LONG) // 前后空白去掉，中间不动
})

test('asId: 超安全整数的 number 直接判不可用（精度已经丢了，救不回来）', () => {
  assert.equal(asId(Number(LONG)), '') // Number(LONG) 已经不是那个 ID 了
  assert.equal(asId(Number.MAX_SAFE_INTEGER + 2), '')
})

test('asId: 安全整数范围内的 number 正常转字符串', () => {
  assert.equal(asId(12345), '12345')
  assert.equal(asId(Number.MAX_SAFE_INTEGER), String(Number.MAX_SAFE_INTEGER))
})

test('asId: null/undefined/NaN/Infinity → 空串，不炸也不给 "NaN"', () => {
  for (const v of [null, undefined, NaN, Infinity, -Infinity]) assert.equal(asId(v), '')
})

test('pickId: rpid_str 优先于 rpid（rpid 是已 Number 化的字段，长 ID 上不可信）', () => {
  assert.equal(pickId({ rpid_str: LONG, rpid: Number(LONG) }), LONG)
  // rpid_str 缺失/为空时退化到 rpid
  assert.equal(pickId({ rpid: 222 }), '222')
  assert.equal(pickId({ rpid_str: '', rpid: 222 }), '222')
})

test('pickId: 两个字段都不可用 → 空串；对象本身为空也不炸', () => {
  assert.equal(pickId({}), '')
  assert.equal(pickId(null), '')
  assert.equal(pickId({ rpid: Number(LONG) }), '') // 只剩被污染的 number
})

// ---------- B. 端到端：20 位 ID 走完一条真实路径 ----------

test('verify: 20 位 rpid 能命中（旧写法 Number 化后必然认错人）', async () => {
  const list = [
    { rpid: LONG, content: { message: '我发的这条，20 位 ID' } },
    { rpid: Number(LONG), content: { message: '这是我的ID' } },
  ]
  const v = makeVerify({ call: async () => ({ data: { replies: list } }), sleepMs: SLEEP })
  const r = await v.runVerify({ bvid: 'BV1x', text: '我发的这条', rpid: LONG })
  assert.equal(r.ok, true)
  assert.equal(r.via, 'rpid')
  assert.equal(r.rpid, LONG) // 字符串原样回来
})

test('verify: 传进来的 rpid 若已被 Number 污染 → 不当 rpid 用（退 text 匹配，不拿错 ID 硬比）', async () => {
  const list = [{ rpid: LONG, content: { message: '目标评论正文' } }]
  const v = makeVerify({ call: async () => ({ data: { replies: list } }), sleepMs: SLEEP })
  const r = await v.runVerify({ bvid: 'BV1x', text: '目标评论正文', rpid: Number(LONG) })
  assert.equal(r.ok, true)
  assert.equal(r.via, 'text') // 关键：没有 via=rpid，说明没拿污染值去比
})

test('opinion-axes: 引文里的 20 位 rpid 原样带出，不改写', () => {
  const c = (text, like, rpid) => ({ content: { message: text }, like, rpid, member: { uname: 'u' + like } })
  const commentList = [
    c('沈腾这段太真实了，笑得停不下来', 300, LONG),
    c('沈腾这段很假，完全没那味', 200, `${LONG}1`),
    c('沈腾这段太真实了，我也这么觉得', 150, `${LONG}2`),
    c('沈腾这段很假，一点不好笑', 100, `${LONG}3`),
  ]
  const out = buildAxes(commentList)
  const dump = JSON.stringify(out)
  assert.equal(dump.includes(LONG), true, '20 位 rpid 应原样出现在引文里')
  assert.equal(dump.includes('90071992547409930000'), false, '不应出现被 Number 化后的近似值')
})

test('reply-draft: 20 位 rpid 存进去再读出来，一位不差', () => {
  const dir = mkdtempSync(join(tmpdir(), 'longid-'))
  const file = join(dir, 'drafts.json')
  saveDraft(file, { bvid: 'BV1x', text: '草稿正文', rpid: LONG, root: `${LONG}9` }, { now: 1 })
  const [d] = listDrafts(file)
  assert.equal(d.rpid, LONG)
  assert.equal(d.root, `${LONG}9`)
  assert.equal(typeof d.rpid, 'string')
})

// ---------- C. 接线断言：产品代码真的这么用了 ----------

test('接线：index.js 的 rpid/root 不再过 Number，且一律走 asId/pickId', () => {
  const s = src('index.js')
  assert.equal(s.includes("import { asId, pickId } from './lib/id.mjs'"), true, '要 import lib/id.mjs')
  assert.equal(/Number\(\s*args\??\.rpid\s*\)/.test(s), false, 'index.js 不该再对 args.rpid 做 Number()')
  assert.equal(/Number\(\s*args\??\.root\s*\)/.test(s), false, 'index.js 不该再对 args.root 做 Number()')
  assert.equal(s.includes("const isNew = !_rid || _rid === '0'"), true, 'isNew 判定要吃掉 "0" 哨兵值')
  assert.equal(s.includes('rpid: asId(args?.rpid)'), true, 'bili_comments 传参走 asId')
  assert.equal(s.includes("rpid: asId(_d.rpid), root: asId(_d.root)"), true, '草稿盖参走 asId')
})

test('接线：三个工具的参数 schema 把 rpid 声明成 string（DSH 不认 union type）', () => {
  const s = src('index.js')
  const rpidDecls = s.match(/rpid: \{ type: '[a-z]+', description: '[^']*' \}/g) || []
  assert.equal(rpidDecls.length >= 3, true, `应至少 3 处 rpid 声明，实测 ${rpidDecls.length}`)
  for (const d of rpidDecls) assert.equal(d.includes("type: 'string'"), true, `rpid 声明必须是 string：${d}`)
})

test('接线：debrief 的 root/rpid 走 asId+pickId，不再 Number', () => {
  const s = src('lib/debrief.mjs')
  assert.equal(s.includes("from './id.mjs'"), true)
  assert.equal(s.includes('let root = asId(rpid)'), true)
  assert.equal(s.includes('root = pickId(first)'), true)
  assert.equal(s.includes('rpid: pickId(r),'), true)
  assert.equal(s.includes('rpid: pickId(c),'), true)
  assert.equal(/Number\([^)]*rpid/.test(s), false, 'debrief 不该再 Number 化 rpid')
})

test('接线：opinion-axes 两处引文 rpid 走 asId', () => {
  const s = src('lib/opinion-axes.mjs')
  assert.equal(s.includes("from './id.mjs'"), true)
  const n = (s.match(/rpid: asId\(it\.c\?\.rpid\) \|\| asId\(it\.c\?\.id\)/g) || []).length
  assert.equal(n, 2, `两处立场引文都要改，实测 ${n}`)
  assert.equal(s.includes('rpid: it.c?.rpid ?? it.c?.id ?? 0'), false, '旧写法不该残留')
})

test('接线：reply-draft 的 saveDraft/decideDraft 都守字符串口径', () => {
  const s = src('lib/reply-draft.mjs')
  assert.equal(s.includes("from './id.mjs'"), true)
  assert.equal(s.includes('rpid: asId(entry.rpid)'), true)
  assert.equal(s.includes('root: asId(entry.root)'), true)
  assert.equal(s.includes("d[k] = k === 'rpid' || k === 'root' ? asId(v) : v"), true, 'decideDraft 落库也要过 asId')
})

test('接线：verify 的比较两侧都是字符串，且 via 按 wantRpid 判', () => {
  const s = src('lib/verify.mjs')
  assert.equal(s.includes("from './id.mjs'"), true)
  assert.equal(s.includes('const wantRpid = asId(w?.rpid)'), true)
  assert.equal(s.includes('list.find((it) => asId(it?.rpid) === wantRpid)'), true)
  assert.equal(s.includes("via: wantRpid ? 'rpid' : 'text'"), true)
  assert.equal(/String\(it\?\.rpid \?\? ''\) === String\(wantRpid\)/.test(s), false, '旧的 String 双转写法不该残留')
})
