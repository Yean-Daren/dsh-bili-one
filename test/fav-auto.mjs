/**
 * test/fav-auto.mjs —— 自动收藏本轮挑中的（矩阵 :101）
 * node --test test/fav-auto.mjs
 * 配置项 + 接线断言（读源码确认产品真的接了）+ 挑选复用自 triple-auto 的规则。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { DEFAULTS, normalize } from '../lib/config.mjs'
import { pickTripleTargets, looksLikeReport } from '../lib/triple-auto.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const IDX = readFileSync(join(ROOT, 'index.js'), 'utf8')
const CFG = readFileSync(join(ROOT, 'lib/config.mjs'), 'utf8')

test('DEFAULTS 有 favAuto=false 与 favAutoPerDay=3', () => {
  assert.equal(DEFAULTS.favAuto, false)
  assert.equal(DEFAULTS.favAutoPerDay, 3)
})

test('schema 声明了 favAuto 与 favAutoPerDay（volatile）', () => {
  assert.match(CFG, /favAuto: Schemastery\.boolean\(\)\.default\(DEFAULTS\.favAuto\)[\s\S]*?\.extra\('volatile', true\)/)
  assert.match(CFG, /favAutoPerDay: Schemastery\.natural\(\)\.default\(DEFAULTS\.favAutoPerDay\)[\s\S]*?\.extra\('volatile', true\)/)
})

test('normalizeConfig 夹紧 favAutoPerDay（0/50 边界）', () => {
  const base = normalize({})
  assert.equal(base.favAutoPerDay, 3)
  assert.equal(normalize({ favAutoPerDay: 999 }).favAutoPerDay, 50)
  assert.equal(normalize({ favAutoPerDay: -2 }).favAutoPerDay, 0)
  assert.equal(normalize({ favAutoPerDay: 7 }).favAutoPerDay, 7)
})

test('afterScan 里接了自动收藏分支（cfg.favAuto + runTriple mode fav）', () => {
  const start = IDX.indexOf('async function afterScan')
  assert.ok(start > 0)
  const seg = IDX.slice(start, IDX.indexOf('// 3. 调度器', start))
  assert.match(seg, /looksLikeReport\(text\) && cfg\.favAuto/)
  assert.match(seg, /runTriple\(\{ bvid, mode: 'fav', reason: '报告下来 · 自动收藏' \}\)/)
})

test('自动收藏按天记额度（favAutoDay / favAutoCount）', () => {
  const start = IDX.indexOf('async function afterScan')
  const seg = IDX.slice(start, IDX.indexOf('// 3. 调度器', start))
  assert.match(seg, /favAutoDay === day/)
  assert.match(seg, /favAutoCount = \(st\.favAutoCount \| 0\) \+ doneN/)
})

test('自动收藏前有 left > 0 守卫（额度用完不再挑）', () => {
  const start = IDX.indexOf('async function afterScan')
  const seg = IDX.slice(start, IDX.indexOf('// 3. 调度器', start))
  assert.match(seg, /if \(left > 0\) \{/)
})

test('挑选沿用「值得看」规则（pickTripleTargets 限 left 条）', () => {
  const t = [
    '### BV1aaaaaaaaa 标题A', '档位：值得看',
    '### BV1bbbbbbbbb 标题B', '档位：值得看',
    '### BV1ccccccccc 标题C', '档位：可以看',
  ].join('\n')
  assert.equal(looksLikeReport(t), true)
  const picked = pickTripleTargets(t, [], 1)
  assert.equal(picked.source, 'report')
  assert.deepEqual(picked.targets, ['BV1aaaaaaaaa'])
})

test('产品源码引用了 pickTripleTargets 与 looksLikeReport（同一份挑选规则）', () => {
  const start = IDX.indexOf('async function afterScan')
  const seg = IDX.slice(start, IDX.indexOf('// 3. 调度器', start))
  const m = seg.match(/const picked = pickTripleTargets\(text, bvs, left\)/)
  assert.ok(m, 'afterScan 应调用 pickTripleTargets(text, bvs, left)')
})
