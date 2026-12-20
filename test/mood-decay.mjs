/**
 * test/mood-decay.mjs —— 心情半衰 + trigger/rearm 迟滞（矩阵 :319）
 * node --test test/mood-decay.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { MOOD_HALF_LIFE_HOURS, MOOD_TRIGGER, MOOD_REARM, moodConfig } from '../lib/affect-config.mjs'
import { decayScore, makeMoodStore } from '../lib/mood-decay.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const H = 3600000
const tmpFile = () => {
  const dir = mkdtempSync(join(tmpdir(), 'mood-'))
  return { dir, file: join(dir, 'mood.json'), clean: () => rmSync(dir, { recursive: true, force: true }) }
}

test('默认常量：半衰 6h、trigger 70、rearm 40', () => {
  assert.equal(MOOD_HALF_LIFE_HOURS, 6)
  assert.equal(MOOD_TRIGGER, 70)
  assert.equal(MOOD_REARM, 40)
})

test('moodConfig 缺省与越界回落', () => {
  assert.deepEqual(moodConfig({}), { halfLifeHours: 6, trigger: 70, rearm: 40 })
  assert.equal(moodConfig({ moodHalfLifeHours: 0 }).halfLifeHours, 6)
  assert.equal(moodConfig({ moodHalfLifeHours: 'abc' }).halfLifeHours, 6)
  assert.equal(moodConfig({ moodTrigger: 999 }).trigger, 100)
  assert.equal(moodConfig({ moodTrigger: -5 }).trigger, 0)
  const c = moodConfig({ moodTrigger: 30, moodRearm: 50 })
  assert.equal(c.rearm, 30, 'rearm 不得超过 trigger')
})

test('decayScore：0h 不变、6h 减半、12h 剩四分之一、负时长按 0', () => {
  assert.equal(decayScore(80, 0, 6), 80)
  assert.equal(decayScore(80, 6, 6), 40)
  assert.equal(decayScore(80, 12, 6), 20)
  assert.equal(decayScore(80, -3, 6), 80)
  assert.equal(decayScore(60, 3, 6), 60 * Math.pow(2, -0.5))
})

test('新 store 初始：0 分、未触发、不 hot', () => {
  const t = tmpFile()
  try {
    const s = makeMoodStore({ file: t.file, now: () => new Date(1000) })
    const cur = s.current()
    assert.equal(cur.score, 0)
    assert.equal(cur.hot, false)
    assert.equal(cur.fired, false)
    assert.equal(cur.halfLifeHours, 6)
  } finally { t.clean() }
})

test('set(70) 到 trigger：hot=true，fired 仍 false；fire() 后 hot=false', () => {
  const t = tmpFile()
  try {
    let nowMs = 0
    const s = makeMoodStore({ file: t.file, now: () => new Date(nowMs) })
    assert.equal(s.set(70).hot, true)
    assert.equal(s.current().fired, false)
    const f = s.fire()
    assert.equal(f.fired, true)
    assert.equal(f.hot, false)
  } finally { t.clean() }
})

test('fired 后半衰到 rearm 以下自动重新上膛', () => {
  const t = tmpFile()
  try {
    let nowMs = 0
    const s = makeMoodStore({ file: t.file, now: () => new Date(nowMs) })
    s.set(70)
    s.fire()
    nowMs = 3 * H // 有效值 70*2^-0.5 ≈ 49.5，仍 >= 40，保持已触发
    let cur = s.current()
    assert.equal(cur.fired, true)
    assert.equal(cur.hot, false)
    nowMs = 6 * H // 35 < 40 → 重新上膛
    cur = s.current()
    assert.equal(cur.fired, false)
    assert.equal(cur.score, 35)
    assert.equal(cur.hot, false)
  } finally { t.clean() }
})

test('未触发状态下，3h 后仍在 trigger 以上保持 hot', () => {
  const t = tmpFile()
  try {
    let nowMs = 0
    const s = makeMoodStore({ file: t.file, now: () => new Date(nowMs) })
    s.set(100)
    nowMs = 3 * H
    const cur = s.current()
    assert.equal(cur.hot, true)
    assert.equal(Math.round(cur.score), 71)
  } finally { t.clean() }
})

test('add(delta)：先按半衰折算再叠加，重置计时基准', () => {
  const t = tmpFile()
  try {
    let nowMs = 0
    const s = makeMoodStore({ file: t.file, now: () => new Date(nowMs) })
    s.set(80)
    nowMs = 6 * H
    const cur = s.add(10)
    assert.equal(cur.score, 50)
    assert.equal(cur.raw, 50)
    assert.equal(cur.elapsedHours, 0)
    s.set(100); nowMs = 0
    const neg = s.add(-30)
    assert.equal(neg.score, 70)
  } finally { t.clean() }
})

test('set 越界钳到 0..100', () => {
  const t = tmpFile()
  try {
    const s = makeMoodStore({ file: t.file, now: () => new Date(0) })
    assert.equal(s.set(500).score, 100)
    assert.equal(s.set(-20).score, 0)
  } finally { t.clean() }
})

test('落盘后新 store 读到同一份状态', () => {
  const t = tmpFile()
  try {
    const now = () => new Date(5000)
    const s1 = makeMoodStore({ file: t.file, now })
    s1.set(90)
    const s2 = makeMoodStore({ file: t.file, now })
    assert.equal(s2.current().score, 90)
    assert.equal(s2.current().raw, 90)
  } finally { t.clean() }
})

test('reset 清零', () => {
  const t = tmpFile()
  try {
    const s = makeMoodStore({ file: t.file, now: () => new Date(0) })
    s.set(90); s.fire()
    const r = s.reset()
    assert.equal(r.score, 0)
    assert.equal(r.fired, false)
  } finally { t.clean() }
})

test('配置改阈值即时生效：trigger 90 / rearm 20', () => {
  const t = tmpFile()
  try {
    const s = makeMoodStore({ file: t.file, now: () => new Date(0), config: () => ({ moodTrigger: 90, moodRearm: 20 }) })
    assert.equal(s.set(85).hot, false)
    assert.equal(s.set(90).hot, true)
    const cur = s.current()
    assert.equal(cur.trigger, 90)
    assert.equal(cur.rearm, 20)
  } finally { t.clean() }
})

test('接线断言：index.js 引 makeMoodStore / mood.json / GET+POST /mood；config.mjs 有默认三键', () => {
  const idx = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(idx, /import \{ makeMoodStore \} from '\.\/lib\/mood-decay\.mjs'/)
  assert.match(idx, /makeMoodStore\(\{ file: join\(paths\.dir, 'mood\.json'\)/)
  assert.match(idx, /'GET \/mood': route\('GET', '\/mood'/)
  assert.match(idx, /'POST \/mood': route\('POST', '\/mood'/)
  const cfg = readFileSync(join(ROOT, 'lib', 'config.mjs'), 'utf8')
  assert.match(cfg, /moodHalfLifeHours: 6/)
  assert.match(cfg, /moodTrigger: 70/)
  assert.match(cfg, /moodRearm: 40/)
})
