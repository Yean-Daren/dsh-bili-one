// test/prompt-template.mjs —— 矩阵 :122 六个提示词模板可全量覆盖
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PROMPT_SLOTS, PROMPT_LABELS, MAX_TEMPLATE_CHARS, parseTemplateOverrides, fillTemplate, pickTemplate, templateStatus } from '../lib/prompt-template.mjs'
import { buildReviewPrompt, reviewConversation } from '../lib/deep-talk.mjs'
import { buildPrompt as buildBatchPrompt } from '../lib/batch-reply.mjs'
import { DEFAULTS } from '../lib/config.mjs'

const NL = String.fromCharCode(10)

test('六个槽位齐全，每槽都有中文标签', () => {
  assert.deepEqual(PROMPT_SLOTS, ['scan', 'watch', 'guard', 'review', 'batchReply', 'duty'])
  for (const s of PROMPT_SLOTS) assert.ok(PROMPT_LABELS[s] && PROMPT_LABELS[s].length > 4, s)
})

test('parseTemplateOverrides 接受对象和 JSON 字符串，只留已知槽', () => {
  const o1 = parseTemplateOverrides({ scan: 'A {{n}}', nope: 'x', review: '  B  ' })
  assert.deepEqual(Object.keys(o1).sort(), ['review', 'scan'])
  assert.equal(o1.review, '  B  ')
  const o2 = parseTemplateOverrides(JSON.stringify({ watch: 'W1', batchReply: 'BR' }))
  assert.deepEqual(o2, { watch: 'W1', batchReply: 'BR' })
})

test('坏 JSON / 数组 / null / 非对象 → {}', () => {
  assert.deepEqual(parseTemplateOverrides('{bad json'), {})
  assert.deepEqual(parseTemplateOverrides([1, 2]), {})
  assert.deepEqual(parseTemplateOverrides(null), {})
  assert.deepEqual(parseTemplateOverrides(42), {})
  assert.deepEqual(parseTemplateOverrides(''), {})
})

test('空串 / 纯空白 / 非字符串值被丢弃', () => {
  assert.deepEqual(parseTemplateOverrides({ scan: '   ', watch: 5, guard: '' }), {})
})

test('超长截断到 MAX_TEMPLATE_CHARS', () => {
  const big = 'x'.repeat(MAX_TEMPLATE_CHARS + 50)
  const o = parseTemplateOverrides({ scan: big })
  assert.equal(o.scan.length, MAX_TEMPLATE_CHARS)
  assert.equal(MAX_TEMPLATE_CHARS, 20000)
})

test('fillTemplate 全量替换占位，缺失变量变空串，未知占位不动', () => {
  assert.equal(fillTemplate('a{{x}}b{{x}}c', { x: '1' }), 'a1b1c')
  assert.equal(fillTemplate('{{missing}}!', {}), '{{missing}}!')
  assert.equal(fillTemplate('{{x}}', { x: null }), '')
})

test('pickTemplate 无覆盖或空 → 原样默认；有覆盖 → 填充', () => {
  assert.equal(pickTemplate('scan', 'DEFAULT', null, {}), 'DEFAULT')
  assert.equal(pickTemplate('scan', 'DEFAULT', { scan: '   ' }, {}), 'DEFAULT')
  assert.equal(pickTemplate('scan', 'DEFAULT', { scan: '刷 {{direction}} 共 {{n}} 条' }, { direction: '游戏', n: 30 }), '刷 游戏 共 30 条')
  assert.equal(pickTemplate('nope', 'DEFAULT', { scan: 'X' }, {}), 'DEFAULT')
})

test('templateStatus 形状：六槽 + overridden 列表', () => {
  const st = templateStatus({ review: 'R', duty: 'D' })
  assert.equal(st.slots.length, 6)
  assert.deepEqual(st.overridden, ['review', 'duty'])
  assert.equal(st.slots.find((x) => x.slot === 'review').overridden, true)
  assert.equal(st.slots.find((x) => x.slot === 'review').chars, 1)
  assert.equal(st.slots.find((x) => x.slot === 'scan').overridden, false)
  assert.equal(st.slots.find((x) => x.slot === 'scan').chars, 0)
})

test('接线：scan/watch/guard/duty/review/batchReply 六处都在产品代码里调 pickTemplate', () => {
  const idx = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.ok(idx.includes("import { pickTemplate } from './lib/prompt-template.mjs'"))
  assert.ok(idx.includes("pickTemplate('watch'"))
  assert.ok(idx.includes("pickTemplate('scan'"))
  assert.ok(idx.includes("pickTemplate('guard'"))
  assert.ok(idx.includes("promptFor: (why) => pickTemplate('duty', dutyPrompt(why), cfg.promptOverrides, { why })"))
  const dt = readFileSync(new URL('../lib/deep-talk.mjs', import.meta.url), 'utf8')
  assert.ok(dt.includes("pickTemplate('review'"))
  const br = readFileSync(new URL('../lib/batch-reply.mjs', import.meta.url), 'utf8')
  assert.ok(br.includes("pickTemplate('batchReply'"))
  const cfg = readFileSync(new URL('../lib/config.mjs', import.meta.url), 'utf8')
  assert.ok(cfg.includes('promptOverrides'))
  assert.equal(DEFAULTS.promptOverrides, '')
})

test('深聊审查：带覆盖时 user 用覆盖文本并填占位，system 保留 JSON 输出约束', async () => {
  let got = null
  const ask = async (q) => { got = q; return { ok: true, text: '{"stop":false,"reason":"还行","score":6}' } }
  await reviewConversation({ ask, title: 'T标题', theirLines: ['你好'], myLines: ['嗨'], rounds: 12, overrides: { review: '审：{{title}} / {{rounds}} 轮 / 他：{{theirLines}}' } })
  assert.ok(got)
  assert.equal(got.user, '审：T标题 / 12 轮 / 他：1. 你好')
  assert.ok(got.system.includes('JSON'))
  assert.ok(got.system.includes('stop'))
})

test('深聊审查：无覆盖时行为不变（等同 buildReviewPrompt）', async () => {
  let got = null
  const ask = async (q) => { got = q; return { ok: true, text: '{"stop":false,"reason":"还行","score":6}' } }
  const exp = buildReviewPrompt({ title: 'T2', theirLines: ['a'], myLines: ['b'], rounds: 10 })
  await reviewConversation({ ask, title: 'T2', theirLines: ['a'], myLines: ['b'], rounds: 10 })
  assert.equal(got.user, exp.user)
  assert.equal(got.system, exp.system)
})

test('批处理回复：cfg.promptOverrides.batchReply 覆盖 system 并填 {{owner}}/{{identity}}/{{voice}}/{{maxLen}}', () => {
  const items = [{ bvid: 'BV1xx', title: 'V', text: '这原理能讲讲吗', user: { name: 'A', mid: 1 } }]
  const cfg = { ownerName: '叶谙', engIdentity: '小鲸鱼', engVoice: '软软的', engMaxLen: 55, promptOverrides: { batchReply: '你是{{identity}}，替{{owner}}回评，声线{{voice}}，最多{{maxLen}}字' } }
  const p = buildBatchPrompt(items, { cfg })
  assert.equal(p.system, '你是小鲸鱼，替叶谙回评，声线软软的，最多55字')
  assert.ok(p.user.includes('这原理能讲讲吗'))
})

test('批处理回复：无覆盖 → 默认 SYSTEM 展开（含主人称呼）', () => {
  const items = [{ bvid: 'BV1xx', title: 'V', text: 'hi', user: { name: 'A', mid: 1 } }]
  const p = buildBatchPrompt(items, { cfg: { ownerName: '叶谙' } })
  assert.ok(p.system.includes('叶谙'))
  assert.ok(!p.system.includes('{owner}'))
  assert.ok(!p.system.includes('{voice}'))
})

test('duty 模板走 promptFor 覆盖（值对象经 pickTemplate 填 why）', () => {
  const idx = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.ok(idx.includes("import { makeDutyRunner, resolveDsh, DUTY_LOCK_FILE, dutyPrompt } from './lib/duty-run.mjs'"))
  const t = pickTemplate('duty', 'default', { duty: '值班：{{why}}' }, { why: 'manual' })
  assert.equal(t, '值班：manual')
})
