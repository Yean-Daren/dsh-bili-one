import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  GENERIC, suggestSubs, buildReviewPrompt, parseReviewText, reviewClusters, REVIEW_SYSTEM,
} from '../lib/axis-suggest.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const indexSrc = readFileSync(join(root, 'index.js'), 'utf8')
const reasonsSrc = readFileSync(join(root, 'lib/reasons.mjs'), 'utf8')

const NODE = { search: ['科技测评', '数码'], groups: [['手机', '电脑']], subs: [{ name: '耳机', terms: ['耳机', '头戴'] }] }
const BASES = {
  科技测评: NODE,
  时政: { search: ['时政', '国际局势'] },
}
const ITEMS = [
  { title: 'a1', tags: ['蓝牙', '降噪'] },
  { title: 'a2', tags: ['蓝牙', '降噪'] },
  { title: 'a3', tags: ['蓝牙', '降噪', '续航'] },
  { title: 'b1', tags: ['显卡', '装机'] },
  { title: 'b2', tags: ['显卡', '装机'] },
  { title: 'b3', tags: ['显卡', '装机', '散热'] },
  { title: 'c1', tags: ['必剪创作', '蓝牙', '显卡'] },
  { title: 'c2', tags: ['时政'] },
]

test('suggestSubs：PMI 成簇（蓝牙+降噪 / 显卡+装机）', () => {
  const r = suggestSubs(ITEMS, '科技测评', NODE, { bases: BASES })
  assert.equal(r.axis, '科技测评')
  assert.equal(r.sampled, 8)
  assert.equal(r.clusters.length, 2)
  assert.deepEqual(r.clusters[0].terms, ['蓝牙', '降噪'])
  assert.deepEqual(r.clusters[1].terms, ['显卡', '装机'])
  assert.equal(r.clusters[0].df, 4)
  assert.deepEqual(r.clusters[0].samples, ['a1', 'a2', 'a3'])
  assert.equal(typeof r.threshold, 'number')
  assert.ok(r.threshold >= 0.15 && r.threshold <= 0.8)
})

test('suggestSubs：已知词（search/groups/subs terms）不当候选', () => {
  const r = suggestSubs(ITEMS, '科技测评', NODE, { bases: BASES })
  const names = [...r.clusters.flatMap((c) => c.terms), ...r.loose.map((x) => x.tag)]
  for (const w of ['科技测评', '数码', '手机', '电脑', '耳机', '头戴']) assert.ok(!names.includes(w), w)
})

test('suggestSubs：泛标签黑名单（必剪创作）不当候选', () => {
  assert.ok(GENERIC.has('必剪创作'))
  const r = suggestSubs(ITEMS, '科技测评', NODE, { bases: BASES })
  const names = [...r.clusters.flatMap((c) => c.terms), ...r.loose.map((x) => x.tag)]
  assert.ok(!names.includes('必剪创作'))
})

test('suggestSubs：跨轴去重（别的轴检索词 时政 不当候选）', () => {
  const r = suggestSubs(ITEMS, '科技测评', NODE, { bases: BASES })
  const names = [...r.clusters.flatMap((c) => c.terms), ...r.loose.map((x) => x.tag)]
  assert.ok(!names.includes('时政'))
})

test('suggestSubs：minDf 过滤（续航/散热 只命中 1 条，不出现）', () => {
  const r = suggestSubs(ITEMS, '科技测评', NODE, { bases: BASES })
  const names = [...r.clusters.flatMap((c) => c.terms), ...r.loose.map((x) => x.tag)]
  assert.ok(!names.includes('续航'))
  assert.ok(!names.includes('散热'))
})

test('suggestSubs：maxClusters 封顶', () => {
  const r = suggestSubs(ITEMS, '科技测评', NODE, { bases: BASES, maxClusters: 1 })
  assert.equal(r.clusters.length, 1)
  assert.ok(r.loose.length >= 1)
  assert.ok(r.loose.every((x) => !r.clusters[0].terms.includes(x.tag)))
})

test('suggestSubs：空池子/空 items 不炸', () => {
  const r = suggestSubs([], '科技测评', NODE, { bases: BASES })
  assert.equal(r.sampled, 0)
  assert.deepEqual(r.clusters, [])
  assert.deepEqual(r.loose, [])
  assert.equal(r.threshold, 0.2)
  const r2 = suggestSubs(null, '科技测评', NODE)
  assert.equal(r2.sampled, 0)
})

test('suggestSubs：英文 tag 大小写归一 + item 内重复 tag 只算一次', () => {
  const items = [
    { title: 'x1', tags: ['AI', 'ai', 'LLM'] },
    { title: 'x2', tags: ['ai', 'llm'] },
    { title: 'x3', tags: ['AI', 'LLM'] },
    { title: 'x4', tags: ['ASR'] },
    { title: 'x5', tags: ['TTS'] },
  ]
  const r = suggestSubs(items, 'dark', { search: [], groups: [], subs: [] }, { bases: {} })
  assert.equal(r.clusters.length, 1)
  assert.deepEqual(r.clusters[0].terms, ['ai', 'llm'])
  assert.equal(r.clusters[0].df, 3)
  assert.deepEqual(r.clusters[0].samples, ['x1', 'x2', 'x3'])
})

test('buildReviewPrompt：包含轴/检索词/已有子簇/候选/样本', () => {
  const p = buildReviewPrompt({ axis: '时政', node: { search: ['时政'], subs: [{ name: '中东', terms: [] }] }, clusters: [{ name: '美国', terms: ['美国', '白宫'], df: 5, samples: ['标题一'] }] })
  assert.equal(p.system, REVIEW_SYSTEM)
  assert.ok(p.system.includes('只输出 JSON 数组'))
  assert.ok(p.user.includes('轴：时政'))
  assert.ok(p.user.includes('已有子簇：中东'))
  assert.ok(p.user.includes('候选词：美国'))
  assert.ok(p.user.includes('同簇词：美国 / 白宫'))
  assert.ok(p.user.includes('命中 5 条'))
  assert.ok(p.user.includes('标题一'))
})

test('parseReviewText：容忍代码块/前后解释；非数组返回 null', () => {
  assert.deepEqual(parseReviewText('```json\n[{"i":1,"keep":true}]\n```'), [{ i: 1, keep: true }])
  assert.deepEqual(parseReviewText('好的：\n[{"i":1,"keep":false,"why":"x"}]\n以上'), [{ i: 1, keep: false, why: 'x' }])
  assert.equal(parseReviewText('{"i":1}'), null)
  assert.equal(parseReviewText('not json'), null)
  assert.equal(parseReviewText(''), null)
})

test('reviewClusters：保留/丢弃 + 模型没提到的候选宁可不采纳', async () => {
  const clusters = [
    { name: '美国', terms: ['美国', '白宫'], df: 5, samples: ['s'] },
    { name: '活动', terms: ['活动'], df: 3, samples: ['s'] },
    { name: '没人提', terms: ['x'], df: 3, samples: [] },
  ]
  let seen = null
  const ask = async (o) => {
    seen = o
    return { ok: true, text: '[{"i":1,"keep":true,"name":"美国","why":"稳定细分"},{"i":2,"keep":false,"why":"活动标签"}]', via: 'direct' }
  }
  const r = await reviewClusters({ system: 'S', user: 'U' }, { ask, clusters })
  assert.equal(r.ok, true)
  assert.equal(seen.maxTokens, 1200)
  assert.deepEqual(r.kept, [{ name: '美国', terms: ['美国', '白宫'], df: 5, why: '稳定细分' }])
  assert.deepEqual(r.dropped.map((d) => d.seed), ['活动', '没人提'])
  assert.equal(r.dropped[1].why, '模型没提，先不用')
})

test('reviewClusters：keep 没给 name 时回退候选名；全不保留 ok:false', async () => {
  const clusters = [{ name: '活动', terms: ['活动'], df: 3 }]
  const ask = async () => ({ ok: true, text: '[{"i":1,"keep":true,"why":"可以"}]', via: 'host' })
  const r = await reviewClusters({ system: 'S', user: 'U' }, { ask, clusters })
  assert.equal(r.ok, true)
  assert.equal(r.kept[0].name, '活动')
  const r2 = await reviewClusters({ system: 'S', user: 'U' }, { ask: async () => ({ ok: true, text: '[{"i":1,"keep":false,"why":"不要"}]' }), clusters })
  assert.equal(r2.ok, false)
  assert.equal(r2.note, '模型一条都没留')
})

test('reviewClusters：模型失败/非 JSON/抛错/无候选/无 ask 都不炸', async () => {
  const clusters = [{ name: 'x', terms: ['x'], df: 3 }]
  const a = await reviewClusters({ system: 'S', user: 'U' }, { ask: async () => ({ ok: false, via: '' }), clusters })
  assert.equal(a.ok, false); assert.ok(a.note.includes('模型没返回'))
  const b = await reviewClusters({ system: 'S', user: 'U' }, { ask: async () => ({ ok: true, text: 'nope' }), clusters })
  assert.equal(b.ok, false); assert.equal(b.note, '模型返回不是 JSON')
  const c = await reviewClusters({ system: 'S', user: 'U' }, { ask: async () => { throw new Error('boom') }, clusters })
  assert.equal(c.ok, false); assert.ok(c.note.startsWith('模型调用失败'))
  const d = await reviewClusters({ system: 'S', user: 'U' }, { ask: async () => ({ ok: true, text: '[]' }), clusters: [] })
  assert.equal(d.ok, false); assert.equal(d.note, '没有候选')
  const e = await reviewClusters({ system: 'S', user: 'U' }, { clusters })
  assert.equal(e.ok, false); assert.equal(e.note, '没有可用的模型调用')
})

test('接线：index.js 挂 GET /tree/suggest（suggestSubs + reviewClusters + reasons.ask），reasons 导出 ask', () => {
  assert.ok(indexSrc.includes("'GET /tree/suggest'"))
  assert.ok(indexSrc.includes('suggestSubs('))
  assert.ok(indexSrc.includes('buildReviewPrompt('))
  assert.ok(indexSrc.includes('reviewClusters('))
  assert.ok(indexSrc.includes('reasons.ask'))
  assert.ok(indexSrc.includes("review=1"))
  assert.ok(reasonsSrc.includes('ask: call'))
})
