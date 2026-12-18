/**
 * test/learned.mjs —— 学说话（矩阵 :350）
 * node --test test/learned.mjs
 * 纯逻辑注入临时文件，不碰真实数据；最后两条读 index.js 源码钉「产品真的调了」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  learnedFile, readLearned, addLearned, pruneLearned, pickLearned, learnedBlock, harvestComments,
} from '../lib/learned.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SRC = () => readFileSync(join(ROOT, 'index.js'), 'utf8')
const tmp = () => join(mkdtempSync(join(tmpdir(), 'learned-')), 'learned.jsonl')

test('learnedFile：落在 dataDir 下，命名唯一', () => {
  assert.equal(learnedFile('/x/y'), join('/x/y', 'learned.jsonl'))
})

test('空/缺文件：readLearned 返回 []，learnedBlock 返回空串', () => {
  assert.deepEqual(readLearned(tmp()), [])
  assert.equal(learnedBlock([]), '')
  assert.equal(learnedBlock(null), '')
})

test('addLearned：rule 与 quote 分开存，读回来 kind 对', () => {
  const f = tmp()
  assert.equal(addLearned(f, { kind: 'rule', rule: '先给反应再给理由', why: '真人评论开头都是反应' }), true)
  assert.equal(addLearned(f, { kind: 'quote', text: '这段我真笑出声了', bvid: 'BV1xx' }), true)
  const all = readLearned(f)
  assert.equal(all.length, 2)
  assert.equal(all[0].kind, 'rule')
  assert.equal(all[0].text, '先给反应再给理由')
  assert.equal(all[1].kind, 'quote')
  assert.equal(all[1].bvid, 'BV1xx')
})

test('addLearned：空文本拒绝；超长截到 500 字', () => {
  const f = tmp()
  assert.equal(addLearned(f, { kind: 'rule', rule: '   ' }), false)
  assert.equal(addLearned(f, {}), false)
  addLearned(f, { kind: 'quote', text: '字'.repeat(800) })
  assert.equal(readLearned(f)[0].text.length, 500)
})

test('addLearned：同一条 rule 不重复记，score+1', () => {
  const f = tmp()
  addLearned(f, { kind: 'rule', rule: '先结论后理由。' })
  addLearned(f, { kind: 'rule', rule: '先结论后理由' })
  const all = readLearned(f)
  assert.equal(all.length, 1)
  assert.equal(all[0].score, 1)
})

test('readLearned：坏行跳过，不因一行脏数据整个坏掉', () => {
  const f = tmp()
  writeFileSync(f, '{not json}\n' + JSON.stringify({ kind: 'rule', rule: '好规则' }) + '\n', 'utf8')
  const all = readLearned(f)
  assert.equal(all.length, 1)
  assert.equal(all[0].text, '好规则')
})

test('pickLearned：规则优先、例句最多 2 条、按 score 排序', () => {
  const f = tmp()
  for (let i = 0; i < 6; i++) addLearned(f, { kind: 'rule', rule: `规则${i}`, score: i })
  addLearned(f, { kind: 'quote', text: '例句甲' })
  addLearned(f, { kind: 'quote', text: '例句乙' })
  addLearned(f, { kind: 'quote', text: '例句丙' })
  const picked = pickLearned(f, 8)
  assert.equal(picked.filter((e) => e.kind === 'rule').length, 6)
  assert.equal(picked.filter((e) => e.kind !== 'rule').length, 2)
  assert.equal(picked[0].text, '规则5')
})

test('pickLearned：只有 quote 时退化为例句，不空着', () => {
  const f = tmp()
  addLearned(f, { kind: 'quote', text: '只有例句' })
  const picked = pickLearned(f)
  assert.equal(picked.length, 1)
  assert.equal(picked[0].kind, 'quote')
})

test('learnedBlock：含「不许照抄」警示，且不泄漏超过 2 条例句', () => {
  const f = tmp()
  addLearned(f, { kind: 'rule', rule: '别用感叹号' })
  for (const t of ['甲句', '乙句', '丙句']) addLearned(f, { kind: 'quote', text: t })
  const block = learnedBlock(pickLearned(f))
  assert.match(block, /不许照抄/)
  assert.match(block, /别用感叹号/)
  assert.equal((block.match(/^·\s+(甲句|乙句|丙句)/gm) || []).length, 2)
})

test('pruneLearned：超过 max 只留最近 max 条', () => {
  const f = tmp()
  for (let i = 0; i < 10; i++) addLearned(f, { kind: 'quote', text: `句${i}` })
  const removed = pruneLearned(f, 4)
  assert.equal(removed, 6)
  assert.equal(readLearned(f).length, 4)
})

test('harvestComments：只收 4–60 字含汉字、无链接无 @，按赞降序取前 max', () => {
  const f = tmp()
  const n = harvestComments(f, [
    { content: '这段我真笑出声了', like: 100 },
    { content: '哈哈', like: 50 },               // 太短
    { content: 'too short', like: 30 },          // 无汉字
    { content: '看 https://x.y 这个', like: 20 }, // 链接
    { content: '@某人 你看', like: 10 },          // @
    { content: '讲得慢但是很清楚', like: 5 },
  ], { max: 2, bvid: 'BV1abc' })
  assert.equal(n, 2)
  const all = readLearned(f)
  assert.equal(all.length, 2)
  assert.equal(all[0].text, '这段我真笑出声了')
  assert.equal(all[0].bvid, 'BV1abc')
  assert.equal(all[0].kind, 'quote')
})

test('harvestComments：已收过的句子不重复收；坏输入不抛', () => {
  const f = tmp()
  const cs = [{ content: '这句会收进来', like: 1 }]
  assert.equal(harvestComments(f, cs), 1)
  assert.equal(harvestComments(f, cs), 0)
  assert.equal(harvestComments(f, null), 0)
  assert.equal(harvestComments(null, cs), 0)
})

test('接线：index.js 真的 import 并调用 learned 模块（scan/watch 提示词 + comments 收句）', () => {
  const s = SRC()
  assert.match(s, /from '\.\/lib\/learned\.mjs'/)
  assert.match(s, /const learnedJsonl = learnedFile\(paths\.dir\)/)
  assert.match(s, /learnedBlock\(pickLearned\(learnedJsonl\)\)/)
  assert.match(s, /harvestComments\(learnedJsonl, hl, \{ bvid \}\)/)
  // scan 与 watch 两处提示词都挂上学说话
  assert.equal((s.match(/learnedBlock\(pickLearned\(learnedJsonl\)\)/g) || []).length >= 2, true)
})

test('接线：学习失败被 try/catch 兜住，不挡主流程', () => {
  const s = SRC()
  assert.match(s, /catch \{ \/\* 学习失败不挡评论 \*\/ \}/)
  assert.match(s, /学说话读取失败/)
})
