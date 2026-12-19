import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  SCENES, publicScene, assertScene, visible, inScope,
  topicKind, freshTopic, quoteGrounded, selectable, TOPIC_FRESH_MS,
  parseCoverage, dualModelInduce,
  emptyAccessState, recordAccess, cursorEncode, cursorDecode, fingerprintOf, pageByCursor,
} from '../lib/affect-evidence.mjs'

const mat = (id, at = 1000) => ({ id, kind: 'video-read', publicMaterial: true, at })
const topic = (over = {}) => ({
  id: 't1', status: 'open', creditReleased: false, expiresAt: 5000, createdAt: 1000,
  sourceEventIds: ['e1'], sources: [mat('e1')], evidence: [{ quote: '好好吃饭' }], ...over,
})

test(':314 公开素材话题 topicKind=material', () => {
  assert.equal(topicKind(topic()), 'material')
})

test(':314 会话来源 → conversation；混合来源 → unsupported', () => {
  assert.equal(topicKind(topic({ sources: [{ id: 'e1', kind: 'received' }] })), 'conversation')
  assert.equal(topicKind(topic({ sources: [mat('e1'), { id: 'e2', kind: 'received' }] })), 'conversation')
  assert.equal(topicKind(topic({ sourceEventIds: [] })), 'unsupported')
  assert.equal(topicKind(topic({ sources: [{ id: 'e1', kind: 'video-read' }] })), 'unsupported')
})

test(':314 引文逐字在正文里才算 grounded', () => {
  assert.equal(quoteGrounded(topic(), '记得好好吃饭哦'), true)
  assert.equal(quoteGrounded(topic(), '别说话'), false)
  assert.equal(quoteGrounded(topic({ evidence: [{ quote: '好' }] }), '好'), false)
  assert.equal(quoteGrounded(topic({ evidence: [] }), '好好吃饭'), false)
})

test(':314 selectable 五条件齐才放行', () => {
  assert.equal(selectable(topic(), 2000, '记得好好吃饭'), true)
  assert.equal(selectable(topic(), 5000, '记得好好吃饭'), false) // 过期
  assert.equal(selectable(topic({ deferUntil: 3000 }), 2000, '记得好好吃饭'), false)
  assert.equal(selectable(topic({ creditReleased: true }), 2000, '记得好好吃饭'), false)
  assert.equal(selectable(topic({ status: 'expressed' }), 2000, '记得好好吃饭'), false)
  assert.equal(selectable(topic({ sources: [{ id: 'e1', kind: 'received' }] }), 2000, '记得好好吃饭'), false)
  assert.equal(selectable(topic(), 2000, '没有那句话'), false)
})

test(':314 24h 新鲜度', () => {
  assert.equal(TOPIC_FRESH_MS, 86400000)
  assert.equal(freshTopic(topic(), 2000), true)
  assert.equal(freshTopic(topic(), 1000 + TOPIC_FRESH_MS + 1), false)
})

test(':315 parseCoverage 通过并保留引文', () => {
  const raw = JSON.stringify({ topicId: 't1', covered: true, quote: '好好吃饭' })
  const out = parseCoverage(raw, '今天要好好吃饭啊', ['t1'])
  assert.deepEqual(out, [{ topicId: 't1', covered: true, quote: '好好吃饭' }])
})

test(':315 covered 但引文不在正文 → 抛错', () => {
  const raw = JSON.stringify({ topicId: 't1', covered: true, quote: '不存在的句子' })
  assert.throws(() => parseCoverage(raw, '今天要好好吃饭啊', ['t1']), /引文不在正文/)
})

test(':315 漏 topic / 未知 topic / 非法 JSON → 抛错', () => {
  assert.throws(() => parseCoverage(JSON.stringify({ topicId: 't1', covered: false, quote: '' }), 'x', ['t1', 't2']), /漏了 topicId/)
  assert.throws(() => parseCoverage(JSON.stringify({ topicId: 't9', covered: false, quote: '' }), 'x', ['t1']), /未知 topicId/)
  assert.throws(() => parseCoverage('{bad', 'x', []), /不是合法 JSON/)
})

test(':315 covered=false 允许空引文', () => {
  const out = parseCoverage(JSON.stringify({ topicId: 't1', covered: false, quote: '' }), 'x', ['t1'])
  assert.equal(out[0].covered, false)
})

test(':316 对抗归纳 accept/clarify/reject 三分', async () => {
  const r = await dualModelInduce({
    generate: async () => [{ key: 'a', text: 'A' }, { key: 'b', text: 'B' }, { key: 'c', text: 'C' }],
    review: async (cands) => {
      assert.equal(cands.length, 3)
      return { decisions: [
        { key: 'a', action: 'accept', reason: '原文支持' },
        { key: 'b', action: 'clarify', reason: '要限定范围' },
        { key: 'c', action: 'reject', reason: '过度推断' },
      ] }
    },
    source: '原文',
  })
  assert.equal(r.accepted.length, 1)
  assert.equal(r.clarified.length, 1)
  assert.equal(r.rejected.length, 1)
})

test(':316 review 漏掉候选 → 保守拒绝', async () => {
  const r = await dualModelInduce({
    generate: async () => [{ key: 'a' }],
    review: async () => [{ key: 'x', action: 'accept', reason: 'r' }].slice(0, 0),
  })
  assert.equal(r.decisions[0].action, 'reject')
  assert.match(r.decisions[0].reason, /未覆盖/)
})

test(':316 review 未知候选/非法动作/缺依据 → 抛错', async () => {
  await assert.rejects(dualModelInduce({ generate: async () => [{ key: 'a' }], review: async () => [{ key: 'z', action: 'accept', reason: 'r' }] }), /未知候选/)
  await assert.rejects(dualModelInduce({ generate: async () => [{ key: 'a' }], review: async () => [{ key: 'a', action: 'merge', reason: 'r' }] }), /动作非法/)
  await assert.rejects(dualModelInduce({ generate: async () => [{ key: 'a' }], review: async () => [{ key: 'a', action: 'accept', reason: '' }] }), /没给依据/)
})

test(':317 访问记账 useMass 上限 32、weight 0 才累计有效次数', () => {
  const st = emptyAccessState()
  const r1 = recordAccess(st, { id: 'm1', version: 1, wanted: 10, receipt: { weight: 4 } })
  assert.equal(r1.useMass, 6)
  assert.equal(r1.effectiveUseCount, 0)
  const r2 = recordAccess(st, { id: 'm1', version: 1, wanted: 5, receipt: { weight: 0 } })
  assert.equal(r2.useMass, 11)
  assert.equal(r2.effectiveUseCount, 1)
  const r3 = recordAccess(st, { id: 'm1', version: 1, wanted: 32, receipt: { weight: 0 } })
  assert.equal(r3.useMass, 32)
  const r4 = recordAccess(st, { id: 'm1', version: 2, wanted: 1, receipt: { weight: 0 } })
  assert.equal(r4.useMass, 1)
  assert.equal(r4.effectiveUseCount, 1)
  assert.throws(() => recordAccess(st, { id: 'm2', wanted: 3, receipt: { weight: 4 } }), /weight 越界/)
})

test(':317 访问状态校验拒绝脏数据', () => {
  assert.throws(() => recordAccess({ access: { m1: { version: 1, useMass: 40, effectiveUseCount: 0 } } }, { id: 'm1' }), /动态访问状态无效/)
  assert.throws(() => recordAccess({ access: { m1: { version: 1, useMass: -1, effectiveUseCount: 0 } } }, { id: 'm1' }), /动态访问状态无效/)
})

test(':317 游标 base64url + fingerprint 失配即拒', () => {
  const payload = { offset: 10 }
  const enc = cursorEncode(payload)
  assert.match(enc, /^[A-Za-z0-9_-]+$/)
  const fp = fingerprintOf('abc')
  const encFp = cursorEncode({ ...payload, fingerprint: fp })
  assert.deepEqual(cursorDecode(encFp, fp), { ...payload, fingerprint: fp })
  const other = fingerprintOf('changed')
  assert.throws(() => cursorDecode(encFp, other), /检索游标失效，请重新检索/)
  assert.throws(() => cursorDecode('not-a-cursor', fp), /检索游标失效，请重新检索/)
})

test(':317 pageByCursor 翻页 + 改指纹即拒', () => {
  const items = Array.from({ length: 5 }, (_, i) => i)
  const p1 = pageByCursor(items, { limit: 2 })
  assert.deepEqual(p1.items, [0, 1])
  assert.equal(p1.total, 5)
  const p2 = pageByCursor(items, { cursor: p1.cursor, limit: 2 })
  assert.deepEqual(p2.items, [2, 3])
  const p3 = pageByCursor(items, { cursor: p2.cursor, limit: 2 })
  assert.deepEqual(p3.items, [4])
  assert.equal(p3.cursor, null)
  assert.throws(() => pageByCursor([9, 9, 9, 9, 9], { cursor: p1.cursor, limit: 2 }), /检索游标失效/)
})

test(':318 8 场景枚举 + 公开场景判定', () => {
  assert.equal(SCENES.length, 8)
  assert.deepEqual(SCENES, ['private-reply', 'private-recommendation', 'public-comment', 'reply', 'public-recommendation', 'local-management', 'private', 'public'])
  assert.equal(publicScene('public-comment'), true)
  assert.equal(publicScene('reply'), true)
  assert.equal(publicScene('private-reply'), false)
  assert.throws(() => assertScene('nope'), /未知记忆场景/)
})

test(':318 公开场景只放 public/已发内容', () => {
  assert.equal(visible({ visibility: 'private' }, 'public-comment'), false)
  assert.equal(visible({ visibility: 'public' }, 'public-comment'), true)
  assert.equal(visible({ kind: 'video-read' }, 'public'), true)
  assert.equal(visible({ kind: 'sent', channel: 'comment' }, 'reply'), true)
  assert.equal(visible({ kind: 'received' }, 'private-reply'), true)
  assert.equal(inScope({ kind: 'video-read', visibility: 'public', scope: { scene: 'all' } }, 'public'), true)
  assert.equal(inScope({ kind: 'video-read', visibility: 'public', scope: { scenes: ['private-reply'] } }, 'public-comment'), false)
  assert.equal(inScope({ kind: 'received', scope: { scene: 'private' } }, 'public'), false)
})

test('接线：index.js 导入并挂出 :314–:318 路由', () => {
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(src, /affect-evidence\.mjs/)
  for (const r of ["'GET /affect/scenes'", "'POST /affect/coverage'", "'POST /affect/selectable'", "'POST /affect/induce'", "'POST /affect/access'", "'POST /memory/scope'"]) assert.ok(src.includes(r), `缺路由 ${r}`)
})
