/**
 * test/await-wake.mjs —— 廉价监听叫醒（comment-await / dm-await）测试。
 * 给 lib/await-wake.mjs + scripts/await.mjs 钉住行为：baseline、since、seen 去重、
 * 超时、poll 失败不判死、sleep 不超过 interval、CLI 参数解析与接线。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { keyOf, feedHits, markSeen, watchLoop } from '../lib/await-wake.mjs'
import { parseArgs } from '../scripts/await.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

test('keyOf: kind+id 或回退 rpid/at', () => {
  assert.equal(keyOf({ kind: 'reply', id: 123 }), 'reply:123')
  assert.equal(keyOf({ kind: 'at', rpid: 55 }), 'at:55')
  assert.equal(keyOf({ at: 99 }), 'item:99')
})

test('feedHits: seen 模式只报没见过的', () => {
  const seen = new Set(['reply:1'])
  const items = [{ kind: 'reply', id: 1 }, { kind: 'at', id: 2 }]
  const hits = feedHits(items, { seen })
  assert.equal(hits.length, 1)
  assert.equal(hits[0].id, 2)
})

test('feedHits: since 模式按 at > since', () => {
  const items = [{ kind: 'reply', id: 1, at: 100 }, { kind: 'reply', id: 2, at: 150 }]
  const hits = feedHits(items, { since: 120 })
  assert.deepEqual(hits.map((x) => x.id), [2])
})

test('markSeen: 把所有 key 写进 Set', () => {
  const seen = new Set()
  markSeen([{ kind: 'reply', id: 1 }, { kind: 'at', id: 2 }], seen)
  assert.deepEqual([...seen].sort(), ['at:2', 'reply:1'])
})

test('watchLoop: 首轮 baseline 不报，第二轮新消息命中', async () => {
  let round = 0
  let t = 0
  const polls = [
    { ok: true, items: [{ kind: 'reply', id: 1, at: 100 }] },
    { ok: true, items: [{ kind: 'reply', id: 1, at: 100 }, { kind: 'at', id: 2, at: 200 }] },
  ]
  const res = await watchLoop({
    poll: async () => polls[Math.min(round++, polls.length - 1)],
    now: () => t,
    sleep: async (ms) => { t += ms },
    intervalMs: 1000,
    minutes: 5,
  })
  assert.equal(res.hit, true)
  assert.equal(res.rounds, 2)
  assert.equal(res.items[0].id, 2)
  assert.equal(res.elapsedMs, 1000)
})

test('watchLoop: since>0 时首轮就按时间判新', async () => {
  let t = 0
  const res = await watchLoop({
    poll: async () => ({ ok: true, items: [{ kind: 'reply', id: 9, at: 500 }] }),
    now: () => t,
    sleep: async (ms) => { t += ms },
    intervalMs: 1000,
    minutes: 5,
    since: 400,
  })
  assert.equal(res.hit, true)
  assert.equal(res.rounds, 1)
  assert.equal(res.items[0].id, 9)
})

test('watchLoop: 时间到没命中 → timedOut (不无限守)', async () => {
  let t = 0
  let rounds = 0
  const res = await watchLoop({
    poll: async () => { rounds += 1; return { ok: true, items: [{ kind: 'reply', id: 1, at: 10 }] } },
    now: () => t,
    sleep: async (ms) => { t += ms },
    intervalMs: 1000,
    minutes: 0.03, // 1.8s
  })
  assert.equal(res.hit, false)
  assert.equal(res.timedOut, true)
  assert.ok(rounds >= 2)
})

test('watchLoop: poll 抛错不判死，下一轮照样命中', async () => {
  let round = 0
  let t = 0
  const res = await watchLoop({
    poll: async () => {
      round += 1
      if (round === 1) return { ok: true, items: [] }
      if (round === 2) throw new Error('net down')
      return { ok: true, items: [{ kind: 'reply', id: 7, at: 10 }] }
    },
    now: () => t,
    sleep: async (ms) => { t += ms },
    intervalMs: 1000,
    minutes: 10,
  })
  assert.equal(res.hit, true)
  assert.equal(res.rounds, 3)
})

test('watchLoop: sleep 取 min(interval, 剩余时间)', async () => {
  const slept = []
  let t = 0
  await watchLoop({
    poll: async () => ({ ok: true, items: [] }),
    now: () => t,
    sleep: async (ms) => { slept.push(ms); t += ms },
    intervalMs: 1000,
    minutes: 1, // 60s；但要限制轮数免得真等 60 次
    maxRounds: 3,
  })
  assert.deepEqual(slept, [1000, 1000])
})

test('watchLoop: maxRounds 达到即返回 timedOut', async () => {
  const res = await watchLoop({
    poll: async () => ({ ok: true, items: [] }),
    now: () => 0,
    sleep: async () => {},
    maxRounds: 2,
  })
  assert.equal(res.hit, false)
  assert.equal(res.rounds, 2)
  assert.equal(res.timedOut, true)
})

test('CLI 参数解析：默认值 + 非法值夹回', () => {
  assert.deepEqual(parseArgs([]), { kind: 'comment', minutes: 60, interval: 60, onlyOwner: 0, since: 0, once: false, home: '' })
  const a = parseArgs(['--kind', 'dm', '--minutes', '30', '--interval', '2', '--only-owner', '42', '--since', '1700000000', '--home', 'C:/x', '--once'])
  assert.equal(a.kind, 'dm')
  assert.equal(a.minutes, 30)
  assert.equal(a.interval, 60) // <5 夹回 60
  assert.equal(a.onlyOwner, 42)
  assert.equal(a.since, 1700000000)
  assert.equal(a.home, 'C:/x')
  assert.equal(a.once, true)
  const b = parseArgs(['--kind', 'weird', '--minutes', '-5'])
  assert.equal(b.kind, 'comment')
  assert.equal(b.minutes, 60)
})

test('接线：scripts/await.mjs 走 watchLoop + makeMsgfeed + readCred，并打命中/超时标签', () => {
  const src = readFileSync(join(ROOT, 'scripts/await.mjs'), 'utf8')
  assert.match(src, /import \{ watchLoop \} from '\.\.\/lib\/await-wake\.mjs'/)
  assert.match(src, /makeMsgfeed\(\{ getJson, readCred: \(\) => cred\.value \}\)/)
  assert.match(src, /COMMENT_HIT/)
  assert.match(src, /DM_HIT/)
  assert.match(src, /AWAIT_TIMEOUT/)
  assert.match(src, /process\.exit\(3\)/)
  assert.match(src, /process\.exit\(0\)/)
  assert.match(src, /onlyOwner/)
})
