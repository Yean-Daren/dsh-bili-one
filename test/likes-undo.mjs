/**
 * test/likes-undo.mjs —— 撤销上一次点赞（矩阵 :218 点赞账本 ⚠️ 半 → ✅）
 * node --test test/likes-undo.mjs
 * 纯逻辑测账本回退 + 源码断言钉住接线（index.js 路由 / vendor unlike 模式）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { lastLiked, findUndoTarget, markUnliked } from '../lib/likes-undo.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')

test('lastLiked：取 tripleLog 里最后一条 like（忽略 coin/fav）', () => {
  const st = {
    tripleLog: [
      { bvid: 'BV1aaaaaaaaa', mode: 'like', at: 't1' },
      { bvid: 'BV1aaaaaaaaa', mode: 'coin', at: 't2' },
      { bvid: 'BV1bbbbbbbbb', mode: 'like', at: 't3' },
      { bvid: 'BV1ccccccccc', mode: 'fav', at: 't4' },
    ],
  }
  assert.deepEqual(lastLiked(st), { bvid: 'BV1bbbbbbbbb', at: 't3', source: 'log' })
})

test('lastLiked：triple 记录也算点赞', () => {
  assert.equal(lastLiked({ tripleLog: [{ bvid: 'BV1aaaaaaaaa', mode: 'triple' }] }).bvid, 'BV1aaaaaaaaa')
})

test('lastLiked：没有 log 时退 tripledMap 里带 like 的最后一条', () => {
  const st = { tripledMap: { BV1aaaaaaaaa: ['like', 'fav'], BV1bbbbbbbbb: ['coin'], BV1ccccccccc: ['like'] } }
  assert.deepEqual(lastLiked(st), { bvid: 'BV1ccccccccc', at: '', source: 'map' })
})

test('lastLiked：空账 → null', () => {
  assert.equal(lastLiked({}), null)
  assert.equal(lastLiked(null), null)
})

test('findUndoTarget：无参数 → 最近一条；指定 bvid 须账本里有 like', () => {
  const st = { tripleLog: [{ bvid: 'BV1aaaaaaaaa', mode: 'like' }], tripledMap: { BV1bbbbbbbbb: ['coin'] } }
  assert.equal(findUndoTarget(st, '').bvid, 'BV1aaaaaaaaa')
  assert.deepEqual(findUndoTarget(st, 'BV1aaaaaaaaa'), { bvid: 'BV1aaaaaaaaa', at: '', source: 'arg' })
  assert.equal(findUndoTarget(st, 'BV1bbbbbbbbb'), null)
  assert.equal(findUndoTarget(st, 'BV1zzzzzzzzz'), null)
})

test('markUnliked：tripledMap 去 like、tripleLog 删最后一条 like、清 uncertainWrites', () => {
  const st = {
    tripledMap: { BV1aaaaaaaaa: ['like', 'fav'], BV1bbbbbbbbb: ['like'] },
    tripleLog: [
      { bvid: 'BV1aaaaaaaaa', mode: 'like', at: 't1' },
      { bvid: 'BV1bbbbbbbbb', mode: 'like', at: 't2' },
    ],
    uncertainWrites: { 'BV1aaaaaaaaa:like': { at: 't' }, 'BV1bbbbbbbbb:fav': { at: 't' } },
  }
  assert.equal(markUnliked(st, 'BV1aaaaaaaaa'), true)
  assert.deepEqual(st.tripledMap['BV1aaaaaaaaa'], ['fav'])
  assert.deepEqual(st.tripledMap['BV1bbbbbbbbb'], ['like'])
  assert.equal(st.tripleLog.length, 1)
  assert.equal(st.tripleLog[0].bvid, 'BV1bbbbbbbbb')
  assert.equal(st.uncertainWrites['BV1aaaaaaaaa:like'], undefined)
  assert.ok(st.uncertainWrites['BV1bbbbbbbbb:fav'])
})

test('markUnliked：只剩 like 的条目把 key 一起删', () => {
  const st = { tripledMap: { BV1aaaaaaaaa: ['like'] }, tripleLog: [] }
  markUnliked(st, 'BV1aaaaaaaaa')
  assert.equal(st.tripledMap['BV1aaaaaaaaa'], undefined)
})

test('markUnliked：只删最后一条 like 日志（更早的重复记录保留）', () => {
  const st = { tripleLog: [{ bvid: 'BV1aaaaaaaaa', mode: 'like', at: 't1' }, { bvid: 'BV1aaaaaaaaa', mode: 'like', at: 't2' }] }
  markUnliked(st, 'BV1aaaaaaaaa')
  assert.equal(st.tripleLog.length, 1)
  assert.equal(st.tripleLog[0].at, 't1')
})

test('markUnliked：没记录返回 false', () => {
  assert.equal(markUnliked({}, 'BV1aaaaaaaaa'), false)
  assert.equal(markUnliked({ tripledMap: { BV1aaaaaaaaa: ['fav'] } }, 'BV1aaaaaaaaa'), false)
})

test('接线：index.js 有 POST /likes/undo 路由且走 call + write:true + markUnliked', () => {
  const src = read('index.js')
  assert.match(src, /'POST \/likes\/undo': route\('POST', '\/likes\/undo'/)
  assert.match(src, /call\('bili_triple', \{ bvid: t\.bvid, mode: 'unlike'/)
  assert.match(src, /\{ write: true \}\)/)
  assert.match(src, /markUnliked\(st2, t\.bvid\)/)
  assert.match(src, /import \{ findUndoTarget, markUnliked, lastLiked \} from '\.\/lib\/likes-undo\.mjs'/)
})

test('接线：vendor bili_triple 有 unlike 分支（has_liked 为真才 v.like(False)）', () => {
  const py = read('vendor/bilibili-mcp/mcp_server.py')
  assert.match(py, /elif mode == "unlike":\n\s+await 取消赞\(\)/)
  assert.match(py, /async def 取消赞\(\):\n\s+if not await v\.has_liked\(\):/)
  assert.match(py, /await v\.like\(False\)/)
})
