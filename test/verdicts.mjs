/**
 * test/verdicts.mjs —— 三档打分落盘（矩阵 :99）
 * node --test test/verdicts.mjs
 * 临时文件 + 注入 now；最后两条读 index.js 源码钉「产品真的接了」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  VERDICTS, normVerdict, parseVerdicts, loadVerdicts, saveVerdicts, makeVerdictStore,
} from '../lib/verdicts.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const tmpFile = () => {
  const dir = mkdtempSync(join(tmpdir(), 'verdicts-'))
  return { dir, file: join(dir, 'verdicts.json'), clean: () => rmSync(dir, { recursive: true, force: true }) }
}
const at = (iso) => () => new Date(iso)

const REPORT = [
  '# 2026-12-20 刷站报告',
  '',
  '## BV1xx411c7mD 一个标题',
  '**档位：值得看**',
  '讲了什么……',
  '',
  '## BV1yy411c7mE 另一个标题',
  '**档位：可以看**',
  '',
  '## BV1zz411c7mF 第三个标题',
  '**档位：不值当**',
].join('\n')

test('VERDICTS 三档齐全', () => {
  assert.deepEqual(VERDICTS, ['值得看', '可以看', '不值当'])
})

test('normVerdict：去星号/空白，只认三档', () => {
  assert.equal(normVerdict('**值得看**'), '值得看')
  assert.equal(normVerdict(' 可以看 '), '可以看')
  assert.equal(normVerdict('不值当'), '不值当')
  assert.equal(normVerdict('还行'), null)
  assert.equal(normVerdict(''), null)
  assert.equal(normVerdict(undefined), null)
})

test('parseVerdicts：按 BV 分段取档位', () => {
  const out = parseVerdicts(REPORT)
  assert.equal(out.length, 3)
  assert.deepEqual(out.map((x) => x.verdict), ['值得看', '可以看', '不值当'])
  assert.deepEqual(out.map((x) => x.bvid), ['BV1xx411c7mD', 'BV1yy411c7mE', 'BV1zz411c7mF'])
})

test('parseVerdicts：同一 bvid 只取第一次', () => {
  const txt = '## BV1xx411c7mD x\n档位：值得看\n\n## BV1xx411c7mD y\n档位：不值当\n'
  const out = parseVerdicts(txt)
  assert.equal(out.length, 1)
  assert.equal(out[0].verdict, '值得看')
})

test('parseVerdicts：无分段标题时按行兜底', () => {
  const txt = 'BV1xx411c7mD\n档位：可以看\n理由……\n'
  const out = parseVerdicts(txt)
  assert.deepEqual(out, [{ bvid: 'BV1xx411c7mD', verdict: '可以看' }])
})

test('parseVerdicts：越界档位跳过', () => {
  const out = parseVerdicts('## BV1xx411c7mD x\n档位：还行\n')
  assert.equal(out.length, 0)
})

test('loadVerdicts：文件不存在 / 坏 JSON → 空表', () => {
  const t = tmpFile()
  try {
    assert.deepEqual(loadVerdicts(t.file), { items: {} })
    writeFileSync(t.file, '{bad', 'utf8')
    assert.deepEqual(loadVerdicts(t.file), { items: {} })
  } finally { t.clean() }
})

test('makeVerdictStore.record：写入并读回；挡非法档位', () => {
  const t = tmpFile()
  try {
    const s = makeVerdictStore({ file: t.file, now: at('2026-12-20T04:00:00Z') })
    const r = s.record('BV1xx411c7mD', '值得看')
    assert.equal(r.ok, true)
    assert.equal(r.item.at, '2026-12-20T04:00:00.000Z')
    assert.equal(s.get('BV1xx411c7mD').verdict, '值得看')
    assert.equal(s.record('', '值得看').ok, false)
    assert.equal(s.record('BV1xx411c7mD', '还行').ok, false)
    assert.equal(s.get('BV1nope4141c7m'), null)
  } finally { t.clean() }
})

test('makeVerdictStore.ingest：报告批量落盘并统计', () => {
  const t = tmpFile()
  try {
    const s = makeVerdictStore({ file: t.file, now: at('2026-12-20T04:00:00Z') })
    const r = s.ingest(REPORT)
    assert.equal(r.ok, true)
    assert.equal(r.stored, 3)
    assert.equal(s.stats().total, 3)
    assert.deepEqual(s.stats().counts, { 值得看: 1, 可以看: 1, 不值当: 1 })
    assert.equal(s.ingest('没有档位').stored, 0)
  } finally { t.clean() }
})

test('makeVerdictStore.list：按时间倒序；再记同 bvid 覆盖档位', () => {
  const t = tmpFile()
  try {
    let clock = '2026-12-20T04:00:00Z'
    const s = makeVerdictStore({ file: t.file, now: () => new Date(clock) })
    s.record('BV1xx411c7mD', '可以看')
    clock = '2026-12-20T05:00:00Z'
    s.record('BV1yy411c7mE', '值得看')
    assert.equal(s.list()[0].bvid, 'BV1yy411c7mE')
    s.record('BV1xx411c7mD', '值不值当'.includes('值') ? '不值当' : '不值当')
    assert.equal(s.get('BV1xx411c7mD').verdict, '不值当')
    assert.equal(s.stats().total, 2)
  } finally { t.clean() }
})

test('makeVerdictStore：超上限按 at 淘汰最老的', () => {
  const t = tmpFile()
  try {
    let n = 0
    const s = makeVerdictStore({ file: t.file, now: () => new Date(1766200000000 + (n++) * 1000), max: 2 })
    s.record('BV1aa411c7mA', '值得看')
    s.record('BV1bb411c7mB', '值得看')
    s.record('BV1cc411c7mC', '值得看')
    assert.equal(s.stats().total, 2)
    assert.equal(s.get('BV1aa411c7mA'), null)
    assert.equal(s.get('BV1cc411c7mC').verdict, '值得看')
  } finally { t.clean() }
})

test('产品接线：index.js import / 单例 / afterScan 落盘 / 两条路由', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(src, /import \{ makeVerdictStore, VERDICTS \} from '\.\/lib\/verdicts\.mjs'/)
  assert.match(src, /const verdictStore = makeVerdictStore\(\{ file: join\(paths\.dir, 'verdicts\.json'\) \}\)/)
  assert.match(src, /verdictStore\.ingest\(text\)/)
  assert.match(src, /'GET \/verdicts': route\('GET', '\/verdicts'/)
  assert.match(src, /'POST \/verdict': route\('POST', '\/verdict'/)
})
