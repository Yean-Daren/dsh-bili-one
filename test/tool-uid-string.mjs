import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const HERE = dirname(fileURLToPath(import.meta.url))
const idx = readFileSync(join(HERE, '../index.js'), 'utf8')

test('所有 uid 参数声明为 string（DSH 宿主会按字符串校验，number 会被拒 invalid arguments）', () => {
  const bad = idx.match(/uid:\s*\{\s*type:\s*'number'/g) || []
  assert.deepEqual(bad, [])
})

test('所有 mid 参数声明为 string', () => {
  const bad = idx.match(/mid:\s*\{\s*type:\s*'number'/g) || []
  assert.deepEqual(bad, [])
})

test('uid/mid 参数存在且都是 string', () => {
  const m = idx.match(/uid:\s*\{\s*type:\s*'string'/g) || []
  assert.ok(m.length >= 6, `string uid 只有 ${m.length} 个`)
})

test('op-smoke 的 uservideos 传字符串 uid', () => {
  const smoke = readFileSync(join(HERE, '../scripts/op-smoke.mjs'), 'utf8')
  assert.match(smoke, /\['uservideos', \{ uid: '\d+' \}\]/)
})
