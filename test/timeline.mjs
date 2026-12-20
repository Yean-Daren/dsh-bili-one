import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { cuesOf, buildTimeline, withTimeline } from '../lib/timeline.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const indexSrc = readFileSync(join(here, '..', 'index.js'), 'utf8')

test('字幕段 from/to/content → 统一 {start,end,text}', () => {
  const c = cuesOf([{ from: 1.5, to: 3.2, content: '  你好  ' }])
  assert.deepEqual(c, [{ start: 1.5, end: 3.2, text: '你好' }])
})

test('ASR 段 start/end/text 同样吃', () => {
  const c = cuesOf([{ start: 0, end: 2, text: '哈哈' }])
  assert.deepEqual(c, [{ start: 0, end: 2, text: '哈哈' }])
})

test('缺字段的段被丢弃（不猜）', () => {
  const c = cuesOf([
    { start: 0, end: 1 },            // 无 text
    { start: NaN, end: 1, text: 'x' },
    { start: -1, end: 1, text: 'x' }, // 负起点
    { start: 0, end: 1, text: '  ' }, // 空文本
    null, 'str', { start: 0, end: 1, text: 'ok' },
  ])
  assert.equal(c.length, 1)
  assert.equal(c[0].text, 'ok')
})

test('按 start 升序排序，end<start 时夹到 start', () => {
  const c = cuesOf([
    { start: 5, end: 4, text: 'b' },
    { start: 1, end: 2, text: 'a' },
  ])
  assert.deepEqual(c, [{ start: 1, end: 2, text: 'a' }, { start: 5, end: 5, text: 'b' }])
})

test('所有 cue 的 end >= start', () => {
  const c = cuesOf([{ start: 3, end: 3, text: 'x' }, { start: 4, end: 2, text: 'y' }])
  assert.ok(c.every(x => x.end >= x.start))
})

test('buildTimeline 官方字幕 source 默认 exact:true', () => {
  const { cues, timeline } = buildTimeline([{ from: 0, to: 1, content: 'a' }], { source: 'subtitle' })
  assert.equal(timeline.exact, true)
  assert.equal(timeline.source, 'subtitle')
  assert.equal(timeline.count, 1)
  assert.equal(timeline.duration, 1)
  assert.equal(cues.length, 1)
})

test('subtitle-mcp 也算官方轨 exact:true；unknown/none 默认 false', () => {
  assert.equal(buildTimeline([], { source: 'subtitle-mcp' }).timeline.exact, true)
  assert.equal(buildTimeline([], { source: 'none', exact: false }).timeline.exact, false)
  assert.equal(buildTimeline([], { source: 'asr' }).timeline.exact, false)
})

test('ASR 传 exact:false', () => {
  const { timeline } = buildTimeline([{ start: 0, end: 2, text: 'x' }], { source: 'bcut', exact: false })
  assert.equal(timeline.exact, false)
  assert.equal(timeline.source, 'bcut')
  assert.equal(timeline.duration, 2)
})

test('空/非数组 segments → 空 cues、count 0、duration 0', () => {
  for (const seg of [null, undefined, 'x', {}]) {
    const { cues, timeline } = buildTimeline(seg, { source: 'subtitle' })
    assert.equal(cues.length, 0)
    assert.equal(timeline.count, 0)
    assert.equal(timeline.duration, 0)
  }
})

test('withTimeline 原地挂 cues/timeline 并返回同一个对象', () => {
  const r = { ok: true, segments: [{ start: 0, end: 2, text: 'x' }] }
  const out = withTimeline(r, { source: 'asr', exact: false })
  assert.equal(out, r)
  assert.equal(r.cues.length, 1)
  assert.equal(r.timeline.exact, false)
  assert.equal(r.timeline.source, 'asr')
})

test('withTimeline 非对象原样返回（null/字符串）', () => {
  assert.equal(withTimeline(null), null)
  assert.equal(withTimeline('x'), 'x')
})

test('接线断言：index.js 引 withTimeline，字幕两处 + ASR 三处都挂', () => {
  assert.ok(indexSrc.includes("import { withTimeline } from './lib/timeline.mjs'"))
  assert.ok(indexSrc.includes("if (r && typeof r === 'object') withTimeline(r, { source: 'subtitle', exact: true })"))
  assert.ok(indexSrc.includes("source: 'none', exact: false"))
  assert.ok(indexSrc.includes("source: 'asr-cache', exact: false"))
  assert.ok(indexSrc.includes("withTimeline(r, { source: String(r.source || 'asr'), exact: false })"))
  assert.ok(indexSrc.includes("if (lr && lr.ok) withTimeline(lr, { source: String(lr.source || 'asr'), exact: false })"))
})
