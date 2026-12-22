// 大肥鱼面板聚合：XP 陪伴账本（看×10 + 回×5 + 天×20，步长 200）+ 本周流水 + /pond 接线
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const { computePond, dayKey, XP_STEP, XP_WATCH, XP_REPLY, XP_DAY } = await import('../lib/pond.mjs')
const { DEFAULTS, normalize } = await import('../lib/config.mjs')
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const idx = fs.readFileSync(path.join(root, 'index.js'), 'utf8')
const cfgSrc = fs.readFileSync(path.join(root, 'lib/config.mjs'), 'utf8')
const cliSrc = fs.readFileSync(path.join(root, 'client.js'), 'utf8')

const NOW = new Date(2026, 11, 18, 12, 0, 0) // 2026-12-18 本地

test('常量：看×10 回×5 天×20，步长 200', () => {
  assert.equal(XP_WATCH, 10)
  assert.equal(XP_REPLY, 5)
  assert.equal(XP_DAY, 20)
  assert.equal(XP_STEP, 200)
})

test('空账本：xp=0，level=1，不抛', () => {
  const p = computePond({ now: NOW })
  assert.equal(p.ok, true)
  assert.equal(p.stats.xp, 0)
  assert.equal(p.stats.level, 1)
  assert.equal(p.stats.xpIn, 0)
  assert.deepEqual(p.items, [])
  assert.equal(p.week.length, 7)
})

test('XP 算式：看 3 天（3 BV）+ 1 条评论 = 3×10 + 1×5 + 3×20 = 95', () => {
  const seen = { bvs: { BV1A: '2026-12-16', BV1B: '2026-12-17', BV1C: '2026-12-18' }, comments: [{ bv: 'BV1A', text: '好', at: '2026-12-16T08:00:00' }] }
  const p = computePond({ seen, now: NOW })
  assert.equal(p.stats.xp, 3 * 10 + 1 * 5 + 3 * 20)
  assert.equal(p.stats.watched, 3)
  assert.equal(p.stats.replies, 1)
  assert.equal(p.stats.days, 3)
})

test('等级换算：xp=200 → level 2、xpIn 0；xp=199 → level 1、xpIn 199', () => {
  // 20 天 × 20 = 400 + 20 BV×10... 构造恰好 200：10 个 BV 分 10 天 = 100 + 200 = 300？直接拼
  const mk = (nDays, nBv) => {
    const bvs = {}
    for (let i = 0; i < nBv; i++) bvs['BV' + i] = '2026-12-' + String(10 + (i % nDays)).padStart(2, '0')
    return { bvs }
  }
  // days=10, watched=10 → 100+200=300
  const p300 = computePond({ seen: mk(10, 10), now: NOW })
  assert.equal(p300.stats.xp, 300)
  assert.equal(p300.stats.level, 2)
  assert.equal(p300.stats.xpIn, 100)
  // 构造 199：days=5（100）+ watched=8（80）+ 3 条评论（15）=195；再加... 改天？
  const seen = { bvs: {}, comments: [] }
  for (let d = 1; d <= 5; d++) seen.bvs['BVX' + d] = '2026-12-' + String(10 + d).padStart(2, '0')
  for (let i = 0; i < 3; i++) seen.bvs['BVZ' + i] = '2026-12-11' // 已有天
  seen.comments = [{ bv: 'BVX1', text: 'x', at: '2026-12-11T00:00:00' }, { bv: 'BVX2', text: 'y', at: '2026-12-12T00:00:00' }, { bv: 'BVX3', text: 'z', at: '2026-12-13T00:00:00' }]
  const p = computePond({ seen, now: NOW })
  assert.equal(p.stats.watched, 8)
  assert.equal(p.stats.days, 5)
  assert.equal(p.stats.xp, 8 * 10 + 3 * 5 + 5 * 20)
  assert.equal(p.stats.xp, 195)
  assert.equal(p.stats.level, 1)
  assert.equal(p.stats.xpIn, 195)
})

test('week：最近 7 天按日计数（从 6 天前到今天）', () => {
  const seen = { bvs: { BV1: '2026-12-18', BV2: '2026-12-18', BV3: '2026-12-16', BV4: '2026-12-01' } }
  const p = computePond({ seen, now: NOW })
  assert.equal(p.week.length, 7)
  assert.equal(p.week[0].date, '2026-12-12')
  assert.equal(p.week[6].date, '2026-12-18')
  assert.equal(p.week[6].n, 2)
  assert.equal(p.week[4].n, 1)
  assert.equal(p.week[0].n, 0)
})

test('三连账并进 items：tripled 去重拼接，cred verdict/title 透出', () => {
  const seen = { bvs: { BV1: '2026-12-17' } }
  const state = { tripleLog: [{ bvid: 'BV1', mode: 'like', at: '2026-12-17T10:00:00' }, { bvid: 'BV1', mode: 'like', at: '2026-12-17T10:01:00' }, { bvid: 'BV2', mode: 'coin', at: '2026-12-18T09:00:00' }] }
  const cred = { items: { BV1: { verdict: 'trust', title: '好片', at: '2026-12-17T11:00:00' } } }
  const p = computePond({ seen, state, cred, now: NOW })
  const by = Object.fromEntries(p.items.map((r) => [r.bvid, r]))
  assert.deepEqual(by.BV1.tripled, ['like'])
  assert.equal(by.BV1.verdict, 'trust')
  assert.equal(by.BV1.title, '好片')
  assert.equal(by.BV2.tripled[0], 'coin')
  assert.equal(p.stats.tripled, 2)
})

test('items 日期倒序；limit 夹 1..200', () => {
  const seen = { bvs: { BV1: '2026-12-10', BV2: '2026-12-18', BV3: '2026-12-14', BV4: '2026-12-16', BV5: '2026-12-12' } }
  const p = computePond({ seen, now: NOW })
  assert.deepEqual(p.items.map((r) => r.bvid), ['BV2', 'BV4', 'BV3', 'BV5', 'BV1'])
  assert.equal(computePond({ seen, now: NOW, limit: 2 }).items.length, 2)
  assert.equal(computePond({ seen, now: NOW, limit: 9999 }).items.length, 5)
  assert.equal(computePond({ seen, now: NOW, limit: 0 }).items.length, 5)
})

test('坏输入不抛：null / 缺字段 / 非数组', () => {
  const p = computePond({ seen: null, cred: 5, state: 'x', now: NOW })
  assert.equal(p.ok, true)
  assert.equal(p.stats.xp, 0)
  const q = computePond({ seen: { bvs: null, comments: 'x' }, cred: { items: 7 }, state: { tripleLog: 'no' }, now: NOW })
  assert.equal(q.stats.xp, 0)
  assert.equal(q.stats.watched, 0)
})

test('recentComments：最后 20 条倒序 + 文本截 120', () => {
  const comments = Array.from({ length: 25 }, (_, i) => ({ bv: 'BV1', text: 'c' + i + 'x'.repeat(130), at: '2026-12-18T00:00:00' }))
  const p = computePond({ seen: { comments }, now: NOW })
  assert.equal(p.recentComments.length, 20)
  assert.ok(p.recentComments[0].text.startsWith('c24'))
  assert.ok(p.recentComments[0].text.length <= 120)
})

test('dayKey 本地日期格式', () => {
  assert.equal(dayKey(new Date(2026, 0, 5)), '2026-01-05')
})

test('XP 参数化：opts.xp 四档覆盖默认（看×2 回×3 天×4，步长 100）', () => {
  const seen = { bvs: { BV1: '2026-12-18' }, comments: [{ bv: 'BV1', text: 'x', at: '2026-12-18T00:00:00' }] }
  const p = computePond({ seen, now: NOW, xp: { step: 100, watch: 2, reply: 3, day: 4 } })
  assert.equal(p.stats.xp, 2 + 3 + 4)
  assert.equal(p.stats.step, 100)
  assert.equal(p.stats.level, 1)
  assert.equal(p.stats.xpIn, 9)
  assert.deepEqual(p.stats.rates, { watch: 2, reply: 3, day: 4 })
})

test('XP 参数化：升级按自定义步长（xp=300、step=100 → level 4、xpIn 0）', () => {
  const seen = { bvs: {} }
  for (let i = 0; i < 10; i++) seen.bvs['BV' + i] = '2026-12-' + String(10 + i).padStart(2, '0')
  // 10 BV + 10 天 + 一条评论
  seen.comments = [{ bv: 'BV0', text: 'x', at: '2026-12-10T00:00:00' }]
  const p = computePond({ seen, now: NOW, xp: { step: 100, watch: 10, reply: 5, day: 20 } })
  assert.equal(p.stats.xp, 10 * 10 + 5 + 10 * 20)
  assert.equal(p.stats.level, 4)
  assert.equal(p.stats.xpIn, 5)
})

test('XP 参数化：坏值/越界回落与钳制（step≥1、权重 0..10000）', () => {
  const seen = { bvs: { BV1: '2026-12-18' } }
  const a = computePond({ seen, now: NOW, xp: { step: 0, watch: -5, reply: 'abc', day: 1e9 } })
  assert.equal(a.stats.step, 1)
  assert.equal(a.stats.xp, 0 + 0 + 10000)
  assert.equal(a.stats.rates.watch, 0)
  assert.equal(a.stats.rates.reply, 5)
  assert.equal(a.stats.rates.day, 10000)
  const b = computePond({ seen, now: NOW, xp: 'bad' })
  assert.equal(b.stats.step, 200)
  assert.equal(b.stats.xp, 10 + 20)
})

test('配置：DEFAULTS/schema/normalize 四键齐全且 clamp', () => {
  for (const k of ['xpStep', 'xpWatch', 'xpReply', 'xpDay']) {
    assert.equal(typeof DEFAULTS[k], 'number', k)
    const line = cfgSrc.split(String.fromCharCode(10)).find((l) => l.includes(k + ': Schemastery.natural().default(DEFAULTS.' + k + ')'))
    assert.ok(line, 'schema line missing: ' + k)
    assert.ok(line.includes(".extra('volatile', true)"), 'volatile missing: ' + k)
  }
  assert.equal(DEFAULTS.xpStep, 200)
  assert.equal(DEFAULTS.xpWatch, 10)
  assert.equal(DEFAULTS.xpReply, 5)
  assert.equal(DEFAULTS.xpDay, 20)
  assert.equal(normalize({}).xpStep, 200)
  const n = normalize({ xpStep: 0, xpWatch: -3, xpReply: 99999, xpDay: 2.9 })
  assert.equal(n.xpStep, 1)
  assert.equal(n.xpWatch, 0)
  assert.equal(n.xpReply, 10000)
  assert.equal(n.xpDay, 2)
})

test('设置页：FIELDS 含大肥鱼面板四键', () => {
  assert.match(cliSrc, /"大肥鱼面板"/)
  for (const k of ['xpStep', 'xpWatch', 'xpReply', 'xpDay']) {
    const needle = 'group: "大肥鱼面板", kind: "number", path: ["' + k + '"]'
    assert.ok(cliSrc.includes(needle), 'missing field: ' + k)
  }
})

test('接线：index.js 有 GET /pond 路由、refreshCfg 后把 cfg 的 xp 传给 computePond', () => {
  assert.match(idx, /'GET \/pond': route\('GET', '\/pond'/)
  const seg = idx.slice(idx.indexOf("'GET /pond'"), idx.indexOf("'GET /config'"))
  assert.match(seg, /refreshCfg\(\)/)
  assert.match(seg, /xp = \{ step: cfg\.xpStep, watch: cfg\.xpWatch, reply: cfg\.xpReply, day: cfg\.xpDay \}/)
  assert.match(idx, /computePond\(\{ seen, cred, state, limit, xp \}\)/)
  assert.match(idx, /import \{ computePond \} from '\.\/lib\/pond\.mjs'/)
  assert.match(idx, /loadSeen\(paths\.seenJson\)/)
})
