// K2 判重表注入提示词（矩阵 :384）：renderSeenPrompt + 产品接线
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { renderSeenPrompt, loadSeen, markSeen, saveSeen, EMPTY_SEEN } from '../lib/state.mjs'

const SRC = readFileSync(new URL('../index.js', import.meta.url), 'utf8')

test('空 seen → 空串（不往提示词里塞废话）', () => {
  assert.equal(renderSeenPrompt(EMPTY_SEEN), '')
  assert.equal(renderSeenPrompt(null), '')
  assert.equal(renderSeenPrompt({ bvs: {} }), '')
})

test('非 BV 键被过滤，不污染提示词', () => {
  const s = renderSeenPrompt({ bvs: { 'not-a-bv': '2026-12-01', 'BV1Eqnb6AEsM': '2026-12-18' } })
  assert.match(s, /BV1Eqnb6AEsM/)
  assert.equal(s.includes('not-a-bv'), false)
})

test('按日期倒序（最近看的排前面），并带「别重复推荐」话术', () => {
  const s = renderSeenPrompt({ bvs: { BVaaaaaaaaaa: '2026-01-01', BVbbbbbbbbbb: '2026-12-18', BVcccccccccc: '2026-06-01' } })
  assert.match(s, /别重复推荐/)
  const a = s.indexOf('BVbbbbbbbbbb'), b = s.indexOf('BVcccccccccc'), c = s.indexOf('BVaaaaaaaaaa')
  assert.ok(a < b && b < c, '日期倒序')
})

test('超过 limit 只列前 limit 条 + 总数', () => {
  const bvs = {}
  for (let i = 0; i < 35; i++) bvs[`BV${String(i).padStart(10, '0')}`] = `2026-12-${String((i % 28) + 1).padStart(2, '0')}`
  const s = renderSeenPrompt({ bvs })
  assert.match(s, /等共 35 条/)
  assert.equal((s.match(/BV/g) || []).length, 30)
})

test('markSeen + renderSeenPrompt 闭环：看完一条就进判重表', () => {
  const seen = { bvs: {}, comments: [] }
  markSeen(seen, 'BV1Eqnb6AEsM', '2026-12-18')
  assert.match(renderSeenPrompt(seen), /BV1Eqnb6AEsM/)
})

test('saveSeen/loadSeen 落盘后读回一致（json + md）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'seen-'))
  try {
    const seen = markSeen({ bvs: {}, comments: [] }, 'BV1Eqnb6AEsM', '2026-12-18')
    saveSeen(seen, join(dir, 'seen.json'), join(dir, 'seen.md'))
    const back = loadSeen(join(dir, 'seen.json'))
    assert.equal(back.bvs.BV1Eqnb6AEsM, '2026-12-18')
    assert.match(readFileSync(join(dir, 'seen.md'), 'utf8'), /BV1Eqnb6AEsM/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('接线：buildScanPrompt 用 renderSeenPrompt(loadSeen(paths.seenJson))', () => {
  assert.match(SRC, /renderSeenPrompt\(loadSeen\(paths\.seenJson\), \{ limit: 40 \}\)/)
  assert.match(SRC, /return pickTemplate\('scan', SCAN_PROMPT\(direction, n, cfg\.reportLevel\), cfg\.promptOverrides, \{ direction: direction \|\| '[^']*', n \}\) \+ seenLine/)
})

test('接线：bili_watch 成功（普通 + spriteOnly）都调 markWatched', () => {
  assert.match(SRC, /function markWatched\(bvid\)/)
  assert.match(SRC, /markWatched\(bvid\)\s*\n\s*return \{\s*\n\s*ok: true,\s*\n\s*bvid,\s*\n\s*spriteOnly: true,/)
  assert.match(SRC, /if \(!r\.ok\) return r\s*\n\s*markWatched\(bvid\)/)
})

test('接线：markWatched 走 markSeen + saveSeen(paths.seenJson, paths.seen)', () => {
  assert.match(SRC, /saveSeen\(markSeen\(s, bvid\), paths\.seenJson, paths\.seen\)/)
})
