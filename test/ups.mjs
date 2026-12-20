/**
 * test/ups.mjs —— 熟人名单（矩阵 :265）
 * 纯函数 lib/ups.mjs + I/O lib/ups-store.mjs + pool 加分 + 产品接线（读源码钉死）。
 * node --test test/ups.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, appendFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { UP_OBSERVE_AT, UP_WINDOW_MS, UP_REGULAR_CAP, UP_OBSERVING_CAP, UP_BONUS, tierOf, bonusOf, buildUpList } from '../lib/ups.mjs'
import { upsFile, readUps, rebuildUps, upsListFrom, upsMidsFrom } from '../lib/ups-store.mjs'
import { rankCandidates } from '../lib/pool.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DAY = 86400e3
const NOW = Date.parse('2026-12-20T12:00:00Z')
const tmpDir = () => { const d = mkdtempSync(join(tmpdir(), 'ups-')); return { d, clean: () => rmSync(d, { recursive: true, force: true }) } }

test('tierOf / bonusOf：3→regular，1..2→observing，≤0→black', () => {
  assert.equal(UP_OBSERVE_AT, 3)
  assert.equal(tierOf(3), 'regular')
  assert.equal(tierOf(2), 'observing')
  assert.equal(tierOf(1), 'observing')
  assert.equal(tierOf(0), 'black')
  assert.equal(tierOf(-2), 'black')
  assert.equal(bonusOf('regular'), 0.08)
  assert.equal(bonusOf('observing'), 0.04)
  assert.equal(bonusOf('black'), 0)
  assert.deepEqual(UP_BONUS, { regular: 0.08, observing: 0.04, black: 0 })
})

test('去重 + 分开计数：同一个 bvid 点三次赞只算 1 次；赞+踩同 bvid 分开算，net=1-2*dislike', () => {
  const feedback = [
    { bvid: 'BV1', action: 'like', ts: NOW - 1000, mid: '100' },
    { bvid: 'BV1', action: 'like', ts: NOW - 900, mid: '100' },
    { bvid: 'BV1', action: 'like', ts: NOW - 800, mid: '100' },
    { bvid: 'BV1', action: 'dislike', ts: NOW - 700, mid: '100' },
    { bvid: 'BV2', action: 'open', ts: NOW - 600, mid: '100' },
    { bvid: 'BV3', action: 'like', ts: NOW - 500, mid: '100' },
  ]
  const r = buildUpList({ feedback, now: NOW })
  const u = r.ups.find((x) => x.mid === '100')
  assert.equal(u.like, 2)
  assert.equal(u.dislike, 1)
  assert.equal(u.open, 1)
  assert.equal(u.net, 2 + 1 - 2)
  assert.equal(u.tier, 'observing')
})

test('180 天窗口：过期互动不计', () => {
  assert.equal(UP_WINDOW_MS, 180 * DAY)
  const feedback = [
    { bvid: 'BV1', action: 'like', ts: NOW - UP_WINDOW_MS - 1000, mid: '100' },
    { bvid: 'BV2', action: 'like', ts: NOW - 10 * DAY, mid: '100' },
  ]
  const u = buildUpList({ feedback, now: NOW }).ups.find((x) => x.mid === '100')
  assert.equal(u.like, 1)
  assert.equal(u.tier, 'observing')
})

test('regular 上限 20 / observing 上限 30，按 lastAt 倒序保留', () => {
  assert.equal(UP_REGULAR_CAP, 20)
  assert.equal(UP_OBSERVING_CAP, 30)
  const feedback = []
  for (let i = 0; i < 25; i++) {
    const mid = String(1000 + i)
    for (let k = 0; k < 3; k++) feedback.push({ bvid: `BV${i}_${k}`, action: 'like', ts: NOW - (25 - i) * DAY, mid })
  }
  const r = buildUpList({ feedback, now: NOW })
  assert.equal(r.byTier.regular.length, 20)
  assert.equal(r.byTier.regular[0].mid, '1024')
  assert.equal(r.byTier.regular.some((u) => u.mid === '1000'), false)
})

test('mid 反查：pool 里 author 同名多 mid 视为查不到；唯一则反查', () => {
  const pool = [
    { bvid: 'BV1', mid: '111', author: '唯一作者' },
    { bvid: 'BV2', mid: '222', author: '撞名作者' },
    { bvid: 'BV3', mid: '333', author: '撞名作者' },
  ]
  const feedback = [
    { bvid: 'BV9', action: 'like', ts: NOW - 1000, author: '唯一作者' },
    { bvid: 'BV8', action: 'like', ts: NOW - 1000, author: '撞名作者' },
  ]
  const r = buildUpList({ feedback, pool, now: NOW })
  assert.ok(r.ups.some((u) => u.mid === '111'))
  assert.equal(r.ups.some((u) => u.mid === '222' || u.mid === '333'), false)
})

test('ups-store rebuildUps：从数据目录四个来源算出并写 ups.json，readUps 读回', () => {
  const t = tmpDir()
  try {
    const fbv = (b, a, kind) => JSON.stringify({ bvid: b, action: kind, ts: a })
    writeFileSync(join(t.d, 'feedback.jsonl'), [fbv('BV1', NOW - 5000, 'like'), fbv('BV2', NOW - 4000, 'like'), fbv('BV3', NOW - 3000, 'like')].join('\n') + '\n', 'utf8')
    writeFileSync(join(t.d, 'feed-cache.json'), JSON.stringify({ ts: NOW, result: { ok: true, videos: [
      { bvid: 'BV1', mid: '100', author: 'A' }, { bvid: 'BV2', mid: '100', author: 'A' }, { bvid: 'BV3', mid: '100', author: 'A' },
      { bvid: 'BV4', mid: '200', author: 'B' },
    ] } }), 'utf8')
    writeFileSync(join(t.d, 'later.json'), JSON.stringify({ items: [{ bvid: 'BV4', addedAt: NOW - 2000 }] }), 'utf8')
    writeFileSync(join(t.d, 'seen.json'), JSON.stringify({ bvs: { BV1: '2026-12-19', BV4: '2026-12-18' }, comments: [] }), 'utf8')
    const doc = rebuildUps(t.d, { now: NOW })
    assert.equal(doc.writeOk, true)
    assert.equal(doc.byTier.regular.length, 1)
    assert.equal(doc.byTier.regular[0].mid, '100')
    assert.equal(doc.byTier.regular[0].tier, 'regular')
    assert.equal(doc.byTier.observing.some((u) => u.mid === '200'), true)
    const back = readUps(t.d)
    assert.equal(back.ts, NOW)
    assert.equal(back.byTier.regular[0].mid, '100')
    assert.ok(upsFile(t.d).endsWith('ups.json'))
  } finally { t.clean() }
})

test('readUps：缺文件 / 坏 JSON / 结构不对 → null', () => {
  const t = tmpDir()
  try {
    assert.equal(readUps(t.d), null)
    writeFileSync(upsFile(t.d), '{bad', 'utf8')
    assert.equal(readUps(t.d), null)
    writeFileSync(upsFile(t.d), JSON.stringify({ ups: [] }), 'utf8')
    assert.equal(readUps(t.d), null)
  } finally { t.clean() }
})

test('upsListFrom / upsMidsFrom：只出 regular+observing，带 tier+bonus', () => {
  const doc = { byTier: { regular: [{ mid: '1', bonus: 0.08 }], observing: [{ mid: '2', bonus: 0.04 }], black: [{ mid: '3', bonus: 0 }] } }
  assert.deepEqual(upsListFrom(doc), [{ mid: '1', tier: 'regular', bonus: 0.08 }, { mid: '2', tier: 'observing', bonus: 0.04 }])
  assert.deepEqual(upsMidsFrom(doc), ['1', '2'])
  assert.deepEqual(upsListFrom(null), [])
})

test('rankCandidates 熟人加分：fromUpList + 3 天内 + regular → +0.08；超 3 天不加；非熟人 0', () => {
  const nowSec = Math.floor(Date.now() / 1000)
  const base = { play: 1000, like: 100, coin: 50, favorites: 20, danmaku: 10 }
  const freshFriend = { ...base, bvid: 'BV1', title: 'a', pubdate: nowSec - DAY / 1000, fromUpList: true, mid: '100' }
  const oldFriend = { ...base, bvid: 'BV2', title: 'a', pubdate: nowSec - 5 * DAY / 1000, fromUpList: true, mid: '100' }
  const stranger = { ...base, bvid: 'BV3', title: 'a', pubdate: nowSec - DAY / 1000, fromUpList: false, mid: '999' }
  const out = rankCandidates([freshFriend, oldFriend, stranger], { upsList: [{ mid: '100', tier: 'regular', bonus: 0.08 }] })
  const w = (b) => out.find((x) => x.bvid === b)._why.up
  assert.equal(w('BV1'), 0.08)
  assert.equal(w('BV2'), 0)
  assert.equal(w('BV3'), 0)
  assert.equal(out[0].bvid, 'BV1')
})

test('接线：index.js 反馈后重算 ups + upsOf 注入 + /ups 路由；discover 用 upsList/mids；pool 吃 upsList', () => {
  const idx = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.ok(idx.includes("from './lib/ups-store.mjs'"))
  assert.ok(idx.includes('rebuildUps(dir)'))
  assert.ok(idx.includes('upsOf:'))
  assert.ok(idx.includes("'GET /ups'"))
  assert.ok(idx.includes("'POST /ups/rebuild'"))
  const disc = readFileSync(join(ROOT, 'lib/ops/discover.mjs'), 'utf8')
  assert.ok(disc.includes('upsListFrom'))
  assert.ok(disc.includes('upsMidsFrom'))
  assert.ok(disc.includes('upsList })'))
  assert.ok(disc.includes('mid: (it.owner && it.owner.mid != null)'))
  const pool = readFileSync(join(ROOT, 'lib/pool.mjs'), 'utf8')
  assert.ok(pool.includes('upsMap'))
  assert.ok(pool.includes('upBonus'))
})
