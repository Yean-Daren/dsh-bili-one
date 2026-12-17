/**
 * test/later.mjs —— 待看清单 later.json（矩阵 §5.2「待看 `later.json`」）
 * node --test test/later.mjs
 * 临时文件 + 注入 now，不碰真实时间；最后一条读 index.js 源码钉「产品真的接了几条路由」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { loadLater, saveLater, addLater, doneLater, removeLater, listLater, makeLater } from '../lib/later.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const tmpFile = () => {
  const dir = mkdtempSync(join(tmpdir(), 'later-'))
  return { dir, file: join(dir, 'later.json'), clean: () => rmSync(dir, { recursive: true, force: true }) }
}
const at = (iso) => () => new Date(iso)

test('loadLater：文件不存在 / 坏 JSON / 结构不对 都当空清单', () => {
  const t = tmpFile()
  try {
    assert.deepEqual(loadLater(t.file), { items: [] })
    writeFileSync(t.file, '{not json', 'utf8')
    assert.deepEqual(loadLater(t.file), { items: [] })
    writeFileSync(t.file, JSON.stringify({ items: [{ bvid: 'BV1xx411c7mD' }, { nope: 1 }] }), 'utf8')
    assert.equal(loadLater(t.file).items.length, 1)
  } finally { t.clean() }
})

test('loadLater：兼容裸数组格式', () => {
  const t = tmpFile()
  try {
    writeFileSync(t.file, JSON.stringify([{ bvid: 'BV1xx411c7mD', title: 'x' }]), 'utf8')
    assert.equal(loadLater(t.file).items[0].title, 'x')
  } finally { t.clean() }
})

test('addLater：新条目成功，记 addedAt，count=1', () => {
  const t = tmpFile()
  try {
    const r = addLater(t.file, { bvid: ' BV1xx411c7mD ', title: '标题', note: '备注' }, at('2026-12-17T14:00:00Z'))
    assert.equal(r.ok, true)
    assert.equal(r.added, true)
    assert.equal(r.count, 1)
    assert.deepEqual(r.item, { bvid: 'BV1xx411c7mD', title: '标题', note: '备注', addedAt: '2026-12-17T14:00:00.000Z' })
  } finally { t.clean() }
})

test('addLater：同 bvid 再次加入 → 更新 title/note，不重复、added=false', () => {
  const t = tmpFile()
  try {
    addLater(t.file, { bvid: 'BV1xx411c7mD', title: '旧' }, at('2026-12-17T14:00:00Z'))
    const r = addLater(t.file, { bvid: 'BV1xx411c7mD', title: '新', note: 'n' }, at('2026-12-17T14:01:00Z'))
    assert.equal(r.ok, true)
    assert.equal(r.added, false)
    assert.equal(r.count, 1)
    assert.equal(r.item.title, '新')
    assert.equal(r.item.addedAt, '2026-12-17T14:00:00.000Z')
    assert.equal(r.item.updatedAt, '2026-12-17T14:01:00.000Z')
  } finally { t.clean() }
})

test('addLater：缺 bvid → ok:false 不写文件', () => {
  const t = tmpFile()
  try {
    const r = addLater(t.file, { title: 'x' })
    assert.equal(r.ok, false)
    assert.equal(loadLater(t.file).items.length, 0)
  } finally { t.clean() }
})

test('doneLater：打 doneAt，listLater 分 pending / done', () => {
  const t = tmpFile()
  try {
    addLater(t.file, { bvid: 'BV1aa411c7mD' }, at('2026-12-17T14:00:00Z'))
    addLater(t.file, { bvid: 'BV1bb411c7mD' }, at('2026-12-17T14:00:00Z'))
    const d = doneLater(t.file, 'BV1aa411c7mD', at('2026-12-17T15:00:00Z'))
    assert.equal(d.ok, true)
    assert.equal(d.item.doneAt, '2026-12-17T15:00:00.000Z')
    const l = listLater(t.file)
    assert.equal(l.total, 2)
    assert.equal(l.pending, 1)
    assert.equal(l.done, 1)
  } finally { t.clean() }
})

test('doneLater：没这一条 → ok:false', () => {
  const t = tmpFile()
  try {
    assert.equal(doneLater(t.file, 'BV1zz411c7mD').ok, false)
  } finally { t.clean() }
})

test('removeLater：删掉一条；再删同一条 ok:false', () => {
  const t = tmpFile()
  try {
    addLater(t.file, { bvid: 'BV1aa411c7mD' }, at('2026-12-17T14:00:00Z'))
    const r = removeLater(t.file, 'BV1aa411c7mD')
    assert.equal(r.ok, true)
    assert.equal(r.count, 0)
    assert.equal(removeLater(t.file, 'BV1aa411c7mD').ok, false)
  } finally { t.clean() }
})

test('addLater：对已 done 的条目再次加入会清掉 doneAt（重新待看）', () => {
  const t = tmpFile()
  try {
    addLater(t.file, { bvid: 'BV1aa411c7mD' }, at('2026-12-17T14:00:00Z'))
    doneLater(t.file, 'BV1aa411c7mD', at('2026-12-17T15:00:00Z'))
    addLater(t.file, { bvid: 'BV1aa411c7mD', note: '再看一遍' }, at('2026-12-17T16:00:00Z'))
    const l = listLater(t.file)
    assert.equal(l.pending, 1)
    assert.equal(l.done, 0)
  } finally { t.clean() }
})

test('makeLater：未配置路径时四个方法都 ok:false', () => {
  const m = makeLater({})
  assert.equal(m.add({ bvid: 'BV1aa411c7mD' }).ok, false)
  assert.equal(m.done('BV1aa411c7mD').ok, false)
  assert.equal(m.remove('BV1aa411c7mD').ok, false)
  assert.equal(m.list().ok, false)
  assert.equal(m.exists(), false)
})

test('saveLater：写不进去（路径是目录）返回 false 不抛', () => {
  const t = tmpFile()
  try {
    assert.equal(saveLater(t.dir, { items: [] }), false)
  } finally { t.clean() }
})

test('产品接线：index.js import makeLater、建 laterStore 单例、四条路由都挂上', () => {
  const src = readFileSync(join(ROOT, 'index.js'), 'utf8')
  assert.match(src, /import\s*\{\s*makeLater\s*\}\s*from\s*'\.\/lib\/later\.mjs'/)
  assert.match(src, /const laterStore = makeLater\(\{\s*file: join\(paths\.dir, 'later\.json'\)\s*\}\)/)
  assert.match(src, /'GET \/later': route\('GET', '\/later',/)
  assert.match(src, /'POST \/later\/add': route\('POST', '\/later\/add',/)
  assert.match(src, /'POST \/later\/done': route\('POST', '\/later\/done',/)
  assert.match(src, /'POST \/later\/remove': route\('POST', '\/later\/remove',/)
})
