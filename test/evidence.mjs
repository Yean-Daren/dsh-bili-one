// 情绪证据链回归（lib/evidence.mjs）
// 钉死四件事：①归一要吃掉全角/空白/大小写；②没情绪词就不该要证据（别误伤正常评论）；
// ③有情绪词没证据必须拒；④引文必须逐字命中，改一个字就不算。
import test from 'node:test'
import assert from 'node:assert/strict'
import { norm, moodWords, findQuote, check, MIN_QUOTE_CHARS } from '../lib/evidence.mjs'

const SRC = {
  title: '《蓝色大肥鱼清除插件》正式发布',
  desc: '识别并清理评论区中由 DeepSeek 大模型、AI Agent 驱动的机器人账号。',
  tags: ['AI', 'B站', '插件'],
}

test('norm 吃掉全角/空白/大小写', () => {
  assert.equal(norm('Ａ Ｂ　c'), 'abc')
  assert.equal(norm('  a\tb\nc '), 'abc')
  assert.equal(norm('大肥鱼'), '大肥鱼')
})

test('norm 空值安全', () => {
  assert.equal(norm(null), '')
  assert.equal(norm(undefined), '')
})

test('moodWords 命中强主观', () => {
  assert.ok(moodWords('我觉得这个插件有问题').includes('我觉得'))
})

test('moodWords 命中强情绪', () => {
  assert.ok(moodWords('这波真的破防了').includes('破防'))
})

test('moodWords 命中判断词', () => {
  assert.ok(moodWords('这个必看').includes('必看'))
})

test('moodWords 纯事实描述不命中', () => {
  assert.deepEqual(moodWords('UP 主在 2026-10-23 发布了这条视频，时长 70 秒'), [])
})

test('moodWords 空正文不命中', () => {
  assert.deepEqual(moodWords(''), [])
})

test('moodWords 全角输入也命中（归一后比较）', () => {
  assert.ok(moodWords('我觉得　挺好').includes('我觉得'))
})

test('findQuote 命中 title', () => {
  assert.deepEqual(findQuote('蓝色大肥鱼清除插件', SRC), { ok: true, field: 'title' })
})

test('findQuote 命中 desc', () => {
  assert.deepEqual(findQuote('由 DeepSeek 大模型', SRC), { ok: true, field: 'desc' })
})

test('findQuote 命中 tags（数组拼串）', () => {
  assert.deepEqual(findQuote('B站', SRC), { ok: true, field: 'tags' })
})

test('findQuote 改一个字就不算命中', () => {
  const r = findQuote('蓝色大肥鱼清理插件', SRC) // 「清除」→「清理」
  assert.equal(r.ok, false)
  assert.deepEqual(r.tried, ['title', 'desc', 'tags'])
})

test('findQuote 全角/空格差异仍命中', () => {
  assert.equal(findQuote('由　DeepSeek　大模型', SRC).ok, true)
})

test('findQuote 空引文', () => {
  assert.deepEqual(findQuote('', SRC), { ok: false, tried: [] })
})

test('findQuote 没拿到任何文本时 tried 为空', () => {
  assert.deepEqual(findQuote('随便什么', {}), { ok: false, tried: [] })
})

test('check 正文无情绪词 → skipped，不要证据', () => {
  const r = check({ text: '第三分钟开始讲安装步骤', sources: SRC })
  assert.equal(r.ok, true)
  assert.equal(r.skipped, true)
})

test('check 有情绪词无 evidence → 拒', () => {
  const r = check({ text: '这插件我觉得很离谱', sources: SRC })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'EVIDENCE_MISSING')
})

test('check evidence 太短 → 拒', () => {
  const r = check({ text: '我觉得不错', evidence: '不错', sources: SRC })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'EVIDENCE_TOO_SHORT')
})

test('check evidence 找不到 → 拒，并说清查过哪些字段', () => {
  const r = check({ text: '我觉得不错', evidence: '这句话视频里根本没有', sources: SRC })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'EVIDENCE_NOT_FOUND')
  assert.ok(r.why.includes('title/desc/tags'))
})

test('check 证据成立 → 放行并回命中字段', () => {
  const r = check({ text: '这插件我觉得很离谱', evidence: '识别并清理评论区', sources: SRC })
  assert.equal(r.ok, true)
  assert.equal(r.evidence.field, 'desc')
  assert.ok(r.mood.length > 0)
})

test('check MIN_QUOTE_CHARS 参与判定（边界差一字符）', () => {
  const justEnough = '一二三四五六'
  assert.equal(justEnough.length, MIN_QUOTE_CHARS)
  const src = { title: justEnough }
  assert.equal(check({ text: '我觉得', evidence: justEnough, sources: src }).ok, true)
  assert.equal(check({ text: '我觉得', evidence: justEnough.slice(0, 5), sources: src }).code, 'EVIDENCE_TOO_SHORT')
})
