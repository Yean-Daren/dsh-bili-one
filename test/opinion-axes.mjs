// test/opinion-axes.mjs —— 分歧轴回归（node --test test/opinion-axes.mjs）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tokenize, polarity, buildAxes, renderAxes } from '../lib/opinion-axes.mjs'

const C = (text, like = 0, uname = '') => ({ text, like, uname, rpid: like })

test('tokenize 抽中文主题词、滤掉停用词', () => {
  const t = tokenize('这个剪辑太厉害了，但是内容有点水')
  assert.ok(t.includes('剪辑'), '应抽到「剪辑」')
  assert.ok(t.includes('厉害'), '应抽到「厉害」')
  assert.ok(!t.includes('这个'), '停用词不该出现')
  assert.ok(!t.includes('但是'), '停用词不该出现')
})

test('tokenize 剔链接、表情码、@人和话题标签', () => {
  const t = tokenize('看这个 https://b23.tv/xx [大笑] @某人 #话题# 真的好看')
  assert.ok(!t.some((w) => w.includes('http')), '链接不参与分词')
  assert.ok(!t.some((w) => w.includes('大笑')), '表情码不参与分词')
  assert.ok(!t.some((w) => w.includes('某人')), '@人不参与分词')
  assert.ok(t.includes('好看'), '正常词仍在')
})

test('tokenize 抽英文长词、滤掉单字母', () => {
  const t = tokenize('这个 edit 的 pacing 很稳 a b')
  assert.ok(t.includes('edit'))
  assert.ok(t.includes('pacing'))
  assert.ok(!t.includes('a') && !t.includes('b'))
})

test('polarity 正词加分、负词减分、都没有给 0', () => {
  assert.ok(polarity('太好看了，推荐').score > 0)
  assert.ok(polarity('垃圾剪辑，失望').score < 0)
  assert.equal(polarity('今天下雨了').score, 0, '无极性词应为 0，不硬猜')
  assert.deepEqual(polarity('好看但垃圾').hitPos, ['好看'])
  assert.deepEqual(polarity('好看但垃圾').hitNeg, ['垃圾'])
})

test('buildAxes 把两边对打的评论归到同一根轴', () => {
  const r = buildAxes([
    C('这个剪辑太假了，摆拍', 40),
    C('剪辑很假，明显摆拍', 30),
    C('剪辑其实挺好的，不觉得假', 20),
    C('剪辑挺好，喜欢这种风格', 10),
  ])
  const axis = r.axes.find((a) => a.topic === '剪辑')
  assert.ok(axis, '应出一根「剪辑」轴')
  assert.equal(axis.oppose, 2)
  assert.equal(axis.support, 2)
  assert.equal(axis.lean, 'tie')
  assert.equal(axis.poles.oppose.length, 2)
  assert.ok(axis.why.includes('4 条评论'), axis.why)
})

test('buildAxes 代表引文按赞数挑、原话不改写', () => {
  const r = buildAxes([
    C('剪辑太假了摆拍', 5),
    C('剪辑真的假，摆拍痕迹重', 99),
  ])
  const axis = r.axes.find((a) => a.topic === '剪辑')
  assert.equal(axis.poles.oppose[0].like, 99, '赞高的排前面')
  assert.ok(axis.poles.oppose[0].text.startsWith('剪辑真的假'), '引文是原文')
  assert.ok(axis.poles.oppose[0].why.includes('命中负面词'))
})

test('单边意见也出轴，但 lean 明写 support 不给 tie', () => {
  const r = buildAxes([C('这个剪辑太厉害了', 9), C('剪辑很厉害', 3)])
  const axis = r.axes.find((a) => a.topic === '剪辑')
  assert.ok(axis)
  assert.equal(axis.lean, 'support')
  assert.equal(axis.oppose, 0)
})

test('全是中立评论时不出轴，stats.note 说明原因', () => {
  const r = buildAxes([C('今天下雨了', 1), C('明天晴', 2)])
  assert.equal(r.axes.length, 0)
  assert.ok(r.stats.note.includes('没形成'), r.stats.note)
  assert.equal(r.stats.comments, 2)
})

test('低于 minTopic 的词不成轴，调低阈值才出来', () => {
  const one = [C('剪辑太假', 1), C('今天下雨', 1)]
  assert.equal(buildAxes(one).axes.find((a) => a.topic === '剪辑'), undefined)
  const hit = buildAxes(one, { minTopic: 1 }).axes.find((a) => a.topic === '剪辑')
  assert.ok(hit, 'minTopic=1 时单次出现也算')
})

test('滑窗碎片被吃掉：等频时留短词、高频时并进长词', () => {
  // 等频：'摆拍造' 与 '摆拍' 都出现 2 次 → 碎片该丢，真词该留
  const eq = buildAxes([C('摆拍造得太假', 3), C('摆拍造很假', 2)], { minTopic: 1, topN: 8 })
  const eqTopics = eq.axes.map((a) => a.topic)
  assert.ok(eqTopics.includes('摆拍'), `真词应留：${eqTopics.join(',')}`)
  assert.ok(!eqTopics.includes('摆拍造'), `碎片应丢：${eqTopics.join(',')}`)

  // 高频：长词出现得更频繁，短词该并进去
  const hi = buildAxes([
    C('摆拍造假太明显', 5), C('摆拍造假很严重', 4), C('造假', 1),
  ], { minTopic: 1, topN: 8 })
  const hiTopics = hi.axes.map((a) => a.topic)
  assert.ok(hiTopics.includes('造假'), `高频长词存在时短词并进长词：${hiTopics.join(',')}`)
})

test('策展人同一个人最多一条', () => {
  const r = buildAxes([
    C('剪辑太假了这个频道', 50, '甲'),
    C('剪辑真的水，失望', 40, '甲'),
    C('剪辑挺好，喜欢', 20, '乙'),
  ])
  const names = r.curator.map((c) => c.uname)
  assert.equal(new Set(names).size, names.length, `策展人里同人重复：${names.join(',')}`)
})

test('空输入与脏数据不抛', () => {
  for (const bad of [[], null, undefined, [null, {}, { text: '' }]]) {
    const r = buildAxes(bad)
    assert.ok(Array.isArray(r.axes))
    assert.ok(Array.isArray(r.curator))
  }
})

test('renderAxes 带引文、超长截断', () => {
  const r = buildAxes([C('剪辑太假', 7), C('剪辑很好', 3)])
  const s = renderAxes(r, { maxChars: 2 })
  assert.ok(s.includes('【剪辑】'), s)
  assert.ok(s.includes('…'), '超长引文应截断')
  assert.ok(s.includes('[7赞]'), '赞数应带上')
})

test('renderAxes 没轴时退到策展人', () => {
  const r = buildAxes([C('今天下雨了', 2), C('明天晴', 1)])
  const s = renderAxes(r)
  assert.ok(s.includes('没有明显分歧'), s)
})

test('stats 记下可用条数', () => {
  const r = buildAxes([C('剪辑太假', 1), { text: '' }, null])
  assert.equal(r.stats.comments, 3)
  assert.equal(r.stats.usable, 1, '空文本不计入可用')
})

test('B 站原始结构：content 是对象，不是字符串', () => {
  // 真 bug（m05825）：textOf 原写 String(c.content)，而 B 站评论是 { content: { message } }，
  // String(对象) 得到 "[object Object]" —— 94 条真实评论全部解析成空，轴恒为 0。
  const rows = [
    { content: { message: '沈腾这段太真实了，笑得停不下来' }, like: 300, rpid: 1, member: { uname: 'a' } },
    { content: { message: '沈腾这段很假，完全没那味' }, like: 200, rpid: 2, member: { uname: 'b' } },
    { content: { message: '沈腾这段还行吧' }, like: 10, rpid: 3, member: { uname: 'c' } },
  ]
  const a = buildAxes(rows, { minTopic: 1, topN: 3 })
  assert.ok(a.stats.topics >= 1, 'B 站原始结构必须能抽到主题词')
  const ax = a.axes.find((x) => x.topic === '沈腾')
  assert.ok(ax, '应出「沈腾」轴')
  assert.equal(ax.support, 1)
  assert.equal(ax.oppose, 1)
  assert.equal(ax.lean, 'tie')
  assert.ok(ax.poles.support[0].text.includes('太真实'), '代表引文必须是评论原文')
})
