import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  PROBE_FILE_NAME, PROBE_STATUSES, PROBE_VERDICTS, MAX_PROBES,
  emptyProbeStore, newProbeId, readProbeStore, buildOverlay,
  candidateText, probeDelta, applyOverlay, makeProbeStore,
} from '../lib/probe-loop.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = readFileSync(join(root, 'index.js'), 'utf8')
const disc = readFileSync(join(root, 'lib/ops/discover.mjs'), 'utf8')
const groups = readFileSync(join(root, 'box/groups.mjs'), 'utf8')
const smoke = readFileSync(join(root, 'test/smoke.mjs'), 'utf8')
const fresh = () => join(mkdtempSync(join(tmpdir(), 'bili-probe-')), PROBE_FILE_NAME)

test('常量：probe.json / 五态 / 四判 / 上限 200', () => {
  assert.equal(PROBE_FILE_NAME, 'probe.json')
  assert.deepEqual(PROBE_STATUSES, ['open', 'confirmed', 'rejected', 'deferred', 'chat'])
  assert.deepEqual(PROBE_VERDICTS, ['confirm', 'reject', 'defer', 'chat'])
  assert.equal(MAX_PROBES, 200)
})

test('newProbeId：p 前缀、可排序、rand 碰撞不致同 id', () => {
  const a = newProbeId(1700000000000, 0.1)
  const b = newProbeId(1700000000000, 0.9)
  assert.match(a, /^p[0-9a-z]+$/)
  assert.notEqual(a, b)
  assert.notEqual(newProbeId(1700000000001, 0.1), a)
})

test('readProbeStore：缺文件 / 坏 JSON / 形状不对 → 空账本不抛', () => {
  const file = fresh()
  assert.deepEqual(readProbeStore(file), emptyProbeStore())
  writeFileSync(file, '{bad json', 'utf8')
  assert.deepEqual(readProbeStore(file), emptyProbeStore())
  writeFileSync(file, JSON.stringify({ v: 1, items: 'nope' }), 'utf8')
  assert.deepEqual(readProbeStore(file), emptyProbeStore())
  writeFileSync(file, JSON.stringify({ v: 1, items: [{ id: 'p1', topic: 't', status: 'open' }, null, { nope: 1 }] }), 'utf8')
  assert.equal(readProbeStore(file).items.length, 1)
})

test('ask：缺 topic / question 拒；成功落盘 open', () => {
  const file = fresh()
  let t = 1700000000000
  const st = makeProbeStore({ file, now: () => (t += 1000) })
  assert.equal(st.ask({ topic: '游戏', question: '' }).ok, false)
  assert.equal(st.ask({ topic: '', question: '喜欢吗' }).ok, false)
  const r = st.ask({ topic: '游戏', question: '想多看点游戏区吗？', source: 'recommend' })
  assert.equal(r.ok, true)
  assert.equal(r.item.status, 'open')
  assert.equal(r.item.source, 'recommend')
  assert.ok(r.item.askedAt)
  assert.equal(st.list().length, 1)
  assert.equal(st.next().id, r.item.id)
})

test('answer confirm/reject：进 overlay 正/负权重；已答过拒绝再答', () => {
  const file = fresh()
  let t = 1700000000000
  const st = makeProbeStore({ file, now: () => (t += 1000) })
  const a = st.ask({ topic: '游戏', question: 'q1' }).item
  const b = st.ask({ topic: '美食', question: 'q2' }).item
  const ra = st.answer(a.id, 'confirm')
  assert.equal(ra.ok, true)
  assert.equal(ra.item.status, 'confirmed')
  assert.equal(ra.overlay.weights['游戏'], 1)
  assert.equal(ra.next.id, b.id) // 还有 open → next 跳到 b
  assert.equal(st.answer(b.id, 'reject').overlay.weights['美食'], -1)
  const again = st.answer(a.id, 'confirm')
  assert.equal(again.ok, false)
  assert.match(again.why, /已经答过了/)
})

test('answer defer：先搁着，open 翻完才轮到 deferred', () => {
  const file = fresh()
  let t = 1700000000000
  const st = makeProbeStore({ file, now: () => (t += 1000) })
  const a = st.ask({ topic: '游戏', question: 'q1' }).item
  const b = st.ask({ topic: '音乐', question: 'q2' }).item
  const r = st.answer(a.id, 'defer')
  assert.equal(r.ok, true)
  assert.equal(r.item.status, 'deferred')
  assert.equal(r.next.id, b.id)
  st.answer(b.id, 'chat', { note: '想聊聊音乐' })
  const n = st.next()
  assert.equal(n.id, a.id) // open 都完了 → 回到 deferred
  assert.equal(st.answer(a.id, 'confirm').overlay.weights['游戏'], 1) // deferred 还能答
})

test('answer chat：只留 note，不进权重', () => {
  const file = fresh()
  const st = makeProbeStore({ file, now: () => 1700000000000 })
  const a = st.ask({ topic: '音乐', question: 'q' }).item
  const r = st.answer(a.id, 'chat', { note: '想聊两句' })
  assert.equal(r.ok, true)
  assert.equal(r.item.status, 'chat')
  assert.equal(r.item.note, '想聊两句')
  assert.deepEqual(r.overlay.weights, {})
})

test('answer 非法 verdict / 未知 id 拒', () => {
  const file = fresh()
  const st = makeProbeStore({ file, now: () => 1700000000000 })
  const a = st.ask({ topic: '游戏', question: 'q' }).item
  assert.equal(st.answer(a.id, 'maybe').ok, false)
  assert.equal(st.answer('p_nope', 'confirm').ok, false)
  assert.match(st.answer(a.id, 'maybe').why, /verdict 只能是/)
})

test('buildOverlay：同主题多条的权重累加，>0 进 liked、<0 进 rejected', () => {
  const items = [
    { status: 'confirmed', topic: '游戏' },
    { status: 'confirmed', topic: '游戏' },
    { status: 'rejected', topic: '美食' },
    { status: 'open', topic: '科技' },
  ]
  const ov = buildOverlay(items)
  assert.equal(ov.weights['游戏'], 2)
  assert.equal(ov.weights['美食'], -1)
  assert.equal('科技' in ov.weights, false)
  assert.deepEqual(ov.liked, ['游戏'])
  assert.deepEqual(ov.rejected, ['美食'])
})

test('probeDelta：主题子串命中（大小写不敏感），单字主题不参与，confirm +2 / reject -3', () => {
  const ov = { weights: { '游戏': 1, '美食': -1, '单': 1 } }
  const it = { title: '全新游戏实况', tags: ['游戏'] }
  const d = probeDelta(it, ov)
  assert.equal(d.delta, 2)
  assert.deepEqual(d.hits, ['游戏'])
  const it2 = { title: '美食探店' }
  assert.equal(probeDelta(it2, ov).delta, -3)
  const it3 = { title: '单词卡' }
  assert.equal(probeDelta(it3, ov).delta, 0) // 单字主题不参与
  const it4 = { title: 'Game 游戏攻略' }
  assert.equal(probeDelta(it4, { weights: { 'game': 1 } }).delta, 2)
})

test('applyOverlay：命中先排、负权重下沉；同分稳定保原序；不改入参；附 _probe', () => {
  const items = [
    { bvid: 'a', title: '普通视频' },
    { bvid: 'b', title: '美食探店', _score: 10 },
    { bvid: 'c', title: '游戏实况', _score: 5 },
  ]
  const before = JSON.stringify(items)
  const ov = { weights: { '美食': -1, '游戏': 1 } }
  const out = applyOverlay(items, ov)
  assert.equal(out[0].bvid, 'b') // 5+2=7 与 b 的 10-3=7 同分 → 稳定保原序：b 在前
  assert.equal(out[1].bvid, 'c')
  assert.equal(JSON.stringify(items), before)
  assert.ok(out.find((x) => x.bvid === 'c')._probe.delta === 2)
  assert.equal(applyOverlay(items, { weights: {} })[0].bvid, 'a')
})

test('applyOverlay 同分稳定：原序不变', () => {
  const items = [
    { bvid: 'x', title: '游戏一' },
    { bvid: 'y', title: '游戏二' },
  ]
  const out = applyOverlay(items, { weights: { '游戏': 1 } })
  assert.deepEqual(out.map((v) => v.bvid), ['x', 'y'])
})

test('MAX_PROBES：超过 200 裁掉最老的', () => {
  const file = fresh()
  let t = 1700000000000
  const st = makeProbeStore({ file, now: () => (t += 1000) })
  for (let i = 0; i < MAX_PROBES + 5; i++) st.ask({ topic: '游戏', question: 'q' + i })
  const items = st.list()
  assert.equal(items.length, MAX_PROBES)
  assert.ok(items[0].question !== 'q0') // 最老 5 条被裁
})

test('接线断言：index.js 真用了 probe-loop（工具 + 三路由 + discover overlay + 分组 + 计数）', () => {
  assert.match(src, /import \{ makeProbeStore \} from '\.\/lib\/probe-loop\.mjs'/)
  assert.match(src, /const probeStore = makeProbeStore\(\{ file: join\(paths\.dir, 'probe\.json'\) \}\)/)
  assert.match(src, /probeOverlay: \(\) => probeStore\.overlay\(\)/)
  assert.match(src, /name: 'bili_probe'/)
  assert.match(src, /'GET \/probe':/)
  assert.match(src, /'POST \/probe\/ask':/)
  assert.match(src, /'POST \/probe\/answer':/)
  assert.match(disc, /import \{ applyOverlay \} from '\.\.\/probe-loop\.mjs'/)
  assert.match(disc, /function applyProbeOverlay\(res\)/)
  assert.match(disc, /applyShownDedup\(applyProbeOverlay\(out\)\)|return applyProbeOverlay\(out\)/)
  assert.match(groups, /probe:\s+\['mind',/)
  assert.match(smoke, /ops\.length !== 89/)
})
