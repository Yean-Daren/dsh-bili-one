/**
 * test/seek-mark-wiring.mjs —— 矩阵 :324 双层历史断点续播接线
 * node --test test/seek-mark-wiring.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')

test('index.js import makeSeekMark', () => {
  assert.match(src, /import \{ makeSeekMark \} from '\.\/lib\/seek-mark\.mjs'/)
})

test('index.js 实例落盘 seek-marks.json', () => {
  assert.match(src, /makeSeekMark\(\{ file: join\(paths\.dir, 'seek-marks\.json'\) \}\)/)
})

test('GET /history 每条带 resumeAt', () => {
  const i = src.indexOf("'GET /history'")
  assert.ok(i > 0)
  const seg = src.slice(i, i + 2200)
  assert.match(seg, /resumeAt: seekMark\.recall\(it\.bvid\)/)
})

test('GET /seek-marks 与 POST /seek-mark 路由已挂', () => {
  assert.match(src, /'GET \/seek-marks': route\('GET', '\/seek-marks'/)
  assert.match(src, /'POST \/seek-mark': route\('POST', '\/seek-mark'/)
  assert.match(src, /seekMark\.remember\(key, Number\(body\?\.sec\)\)/)
})

test('POST /seek-mark 缺 key 返回 ok:false', () => {
  const i = src.indexOf("'POST /seek-mark'")
  const seg = src.slice(i, i + 700)
  assert.match(seg, /if \(!key\) return \{ ok: false, why: '缺 key 或 bvid' \}/)
  assert.match(seg, /if \(!r\.ok\) return \{ ok: false, why: 'sec 必须是非负秒数/)
})
