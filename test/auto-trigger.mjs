// test/auto-trigger.mjs —— 矩阵 :167「自动触发识别（4 种正则）」测试
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { matchSingleVideoLink, textOfUserMessage, stripWrappers } from '../lib/auto-trigger.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const BV = 'BV1xx411c7mD'

test('完整链接：命中 full，返回 BV', () => {
  const r = matchSingleVideoLink(`https://www.bilibili.com/video/${BV}?p=2&t=30`)
  assert.equal(r.hit, true)
  assert.equal(r.kind, 'full')
  assert.equal(r.bv, BV)
})

test('m. 前缀 + 尾斜杠：命中 full', () => {
  const r = matchSingleVideoLink(`https://m.bilibili.com/video/${BV}/`)
  assert.equal(r.hit, true)
  assert.equal(r.kind, 'full')
})

test('b23 短链：命中 short 且 bv 为空（不做 IO）', () => {
  const r = matchSingleVideoLink('https://b23.tv/AbCdEf')
  assert.equal(r.hit, true)
  assert.equal(r.kind, 'short')
  assert.equal(r.bv, '')
})

test('?bvid= 形态：命中 full 返回 BV', () => {
  const r = matchSingleVideoLink(`https://www.bilibili.com/video/x?bvid=${BV}&p=1`)
  assert.equal(r.hit, true)
  assert.equal(r.kind, 'full')
  assert.equal(r.bv, BV)
})

test('裸 BV 号：命中 bare', () => {
  const r = matchSingleVideoLink(BV)
  assert.equal(r.hit, true)
  assert.equal(r.kind, 'bare')
  assert.equal(r.bv, BV)
})

test('链接外还有字：不命中', () => {
  const r = matchSingleVideoLink(`帮我看看这个 https://www.bilibili.com/video/${BV}`)
  assert.equal(r.hit, false)
  assert.match(r.why, /链接外还有字/)
})

test('同一 URL 里 BV 被外链覆盖：只算一个', () => {
  const r = matchSingleVideoLink(`<https://www.bilibili.com/video/${BV}>`)
  assert.equal(r.hit, true)
  assert.equal(r.kind, 'full')
})

test('两条链接：不命中', () => {
  const r = matchSingleVideoLink(`${BV} ${BV}`)
  assert.equal(r.hit, false)
  assert.match(r.why, /2 个链接/)
})

test('system-reminder 壳里的链接不算（引用）', () => {
  const r = matchSingleVideoLink(`<system-reminder>https://www.bilibili.com/video/${BV}</system-reminder>`)
  assert.equal(r.hit, false)
  assert.match(r.why, /引用/)
})

test('引用行 > 里的链接不算', () => {
  const r = matchSingleVideoLink(`> https://www.bilibili.com/video/${BV}`)
  assert.equal(r.hit, false)
  assert.equal(r.why, '链接出现在引用/附件里')
})

test('斜杠命令：不命中', () => {
  const r = matchSingleVideoLink(`/watch https://www.bilibili.com/video/${BV}`)
  assert.equal(r.hit, false)
  assert.equal(r.why, '斜杠命令')
})

test('空消息：不命中', () => {
  const r = matchSingleVideoLink('   ')
  assert.equal(r.hit, false)
  assert.equal(r.why, '空消息')
})

test('textOfUserMessage：纯文字块 ok；带图片块不 ok', () => {
  assert.deepEqual(textOfUserMessage({ content: [{ type: 'text', text: BV }] }), { ok: true, text: BV })
  assert.deepEqual(textOfUserMessage({ content: [{ type: 'text', text: BV }, { type: 'image' }] }), { ok: false, text: '' })
})

test('stripWrappers：<user_query> 剥掉后不残留壳', () => {
  const { text, quoted } = stripWrappers(`<user_query>${BV}</user_query>`)
  assert.equal(quoted, false)
  assert.equal(text.trim(), BV)
})

test('产品接线：registry.mjs 调用 matchSingleVideoLink，且 import 在', () => {
  const src = readFileSync(join(__dirname, '..', 'box', 'registry.mjs'), 'utf8')
  assert.match(src, /import \{ matchSingleVideoLink \} from '\.\.\/lib\/auto-trigger\.mjs'/)
  assert.match(src, /const at = matchSingleVideoLink\(payload\.bvid\)/)
})

test('lib/auto-trigger.mjs 四路正则齐全（RE_FULL/RE_SHORT/RE_BVID_Q/RE_BARE）', () => {
  const src = readFileSync(join(__dirname, '..', 'lib', 'auto-trigger.mjs'), 'utf8')
  for (const name of ['RE_FULL', 'RE_SHORT', 'RE_BVID_Q', 'RE_BARE']) assert.ok(src.includes(`const ${name} =`), name)
})
