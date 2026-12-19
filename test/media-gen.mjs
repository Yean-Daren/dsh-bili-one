import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = readFileSync(join(root, 'client.js'), 'utf8')

// WatchTab 的 load 块（从 const load = (page) => 到 useEffect）
const at = src.indexOf('const load = (page) => {')
const end = src.indexOf('useEffect(() => {', at)
const block = at >= 0 && end > at ? src.slice(at, end) : ''

test('接线：mediaGen 令牌字段存在且只有一处', () => {
  assert.equal((src.match(/const loadGen = useRef\(0\);/g) || []).length, 1)
})

test('接线：load 每次调用先递增 gen 再发请求', () => {
  assert.ok(at >= 0, '找不到 WatchTab load')
  assert.match(block, /const gen = \+\+loadGen\.current;/)
  assert.ok(block.indexOf('const gen = ++loadGen.current;') < block.indexOf('api("GET", "/history?ps="'))
})

test('接线：then 里先核对 gen 再写 state（旧响应早退）', () => {
  const thenAt = block.indexOf('.then((d) => {')
  assert.ok(thenAt >= 0)
  const thenBlock = block.slice(thenAt, thenAt + 400)
  const guardAt = thenBlock.indexOf('if (gen !== loadGen.current) return;')
  const setRowsAt = thenBlock.indexOf('setRows((d.list) || []);')
  assert.ok(guardAt >= 0, 'then 缺 gen 守卫')
  assert.ok(setRowsAt > guardAt, 'setRows 必须在 gen 守卫之后')
})

test('接线：catch 里也核对 gen（晚到的失败不污染新页）', () => {
  assert.match(block, /\.catch\(\(e\) => \{ if \(gen !== loadGen\.current\) return; setErr\(/ )
})

test('接线：success 清掉上一次 err（翻页成功后不再残留旧错误）', () => {
  assert.ok(block.indexOf('setErr("");') < block.indexOf('setRows((d.list) || []);'))
})

test('接线：goPage 仍走同一个 load（令牌共用一把）', () => {
  const go = src.slice(src.indexOf('const goPage = (dir) => {'), src.indexOf('const goPage = (dir) => {') + 260)
  assert.match(go, /load\(cursor\);/)
})

test('接线：翻页不碰 nonce（保留既有注释语义）', () => {
  assert.match(src, /load\(cursor\); \/\/ 只拉下一页，不碰 nonce/)
})
