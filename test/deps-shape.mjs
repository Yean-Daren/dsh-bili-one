import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { DEP_FIX, shapeDep, shapeDeps, summarizeDeps } from '../lib/deps-shape.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SRC = readFileSync(join(ROOT, 'index.js'), 'utf8')

test('shapeDep 四字段固定', () => {
  const it = shapeDep('ffmpeg', true, 'ffmpeg version 7.0')
  assert.deepEqual(Object.keys(it).sort(), ['detail', 'fix', 'name', 'ok'])
  assert.equal(it.name, 'ffmpeg')
  assert.equal(it.ok, true)
  assert.equal(it.detail, 'ffmpeg version 7.0')
  assert.equal(it.fix, DEP_FIX.ffmpeg)
})

test('ok 强制布尔', () => {
  assert.equal(shapeDep('a', 1).ok, true)
  assert.equal(shapeDep('a', 0).ok, false)
  assert.equal(shapeDep('a').ok, false)
})

test('detail 缺省按 ok 给默认', () => {
  assert.equal(shapeDep('a', true).detail, 'ok')
  assert.equal(shapeDep('a', false).detail, '未通过')
})

test('fix 缺省走 DEP_FIX 否则占位', () => {
  assert.equal(shapeDep('python', false).fix, DEP_FIX.python)
  assert.equal(shapeDep('未知项', false).fix, '检查环境后重试')
  assert.equal(shapeDep('a', false, 'd', '自定义').fix, '自定义')
})

test('字符串字段不会出现非字符串', () => {
  const it = shapeDep(123, false, 456, 789)
  assert.equal(it.name, '123')
  assert.equal(it.detail, '456')
  assert.equal(it.fix, '789')
})

test('shapeDeps 容错非数组/坏元素', () => {
  assert.deepEqual(shapeDeps(null), [])
  const arr = shapeDeps([{ name: 'x', ok: true }, null, 'bad'])
  assert.equal(arr.length, 3)
  for (const x of arr) assert.deepEqual(Object.keys(x).sort(), ['detail', 'fix', 'name', 'ok'])
})

test('summarizeDeps 全绿', () => {
  const s = summarizeDeps([{ name: 'ffmpeg', ok: true, detail: 'v7' }])
  assert.equal(s.status, 'ok')
  assert.equal(s.text, '依赖齐全')
})

test('summarizeDeps 缺项写进 text', () => {
  const s = summarizeDeps([{ name: 'ffmpeg', ok: false, detail: 'no' }, { name: 'python', ok: true }])
  assert.equal(s.status, 'degraded')
  assert.equal(s.text, '缺：ffmpeg')
})

test('DEP_FIX 五条齐全且非空', () => {
  for (const k of ['python', 'yt-dlp', 'ffmpeg', 'ffprobe', '数据目录']) {
    assert.equal(typeof DEP_FIX[k], 'string')
    assert.ok(DEP_FIX[k].length > 0)
  }
})

test('index.js 接线：import + 五处 shapeDepItem + summarizeDepsShape + /deps 路由', () => {
  assert.match(SRC, /import \{ shapeDep as shapeDepItem, summarizeDeps as summarizeDepsShape \} from '\.\/lib\/deps-shape\.mjs'/)
  const n = (SRC.match(/shapeDepItem\(/g) || []).length
  assert.ok(n >= 5, `shapeDepItem 出现 ${n} 次`)
  assert.match(SRC, /const sum = summarizeDepsShape\(items\)/)
  assert.match(SRC, /'GET \/deps'/)
  assert.match(SRC, /detail: sum\.detail|items: sum\.items/)
})
